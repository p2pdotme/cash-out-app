// cash-out.js: turns a user's USDC on Base into money in their local bank or wallet app.
// npm install viem @noble/curves @noble/ciphers @noble/hashes
// MIT licence, by P2P.me. Copy it into your app: https://docs.p2p.foundation/for-builders/cash-out-quickstart
import { concat, createPublicClient, erc20Abi, hexToBytes, http, isAddressEqual, keccak256, parseAbi, parseEventLogs, stringToBytes, stringToHex, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount, sign } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";
import { cbc } from "@noble/ciphers/aes.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";

const TEST_NETWORK = true; // false when you go live

export const network = TEST_NETWORK
  ? {
      chain: baseSepolia,
      rpc: "https://sepolia.base.org",
      diamond: "0xd1a6F249440E6159f108EdE4Eeb0128b3539676F",
      usdc: "0xd7F62Cf49239E099C73F4e8C60845A04158e36c6",
      subgraph: "https://api.studio.thegraph.com/query/1745491/event-indexer/v0.0.7",
    }
  : {
      chain: base,
      rpc: "https://mainnet.base.org",
      diamond: "0x4cad6eC90e65baBec9335cAd728DDC610c316368",
      usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      subgraph: "https://api.goldsky.com/api/public/project_cmq7kbyqt81p501xi7h0wdeuh/subgraphs/p2pme-subgraph/prod/gn",
    };

const abi = parseAbi([
  "struct Dispute { uint8 raisedBy; uint8 status; uint256 redactTransId; uint256 accountNumber; }",
  "struct Order { uint256 amount; uint256 fiatAmount; uint256 placedTimestamp; uint256 completedTimestamp; uint256 userCompletedTimestamp; address acceptedMerchant; address user; address recipientAddr; string pubkey; string encUpi; bool userCompleted; uint8 status; uint8 orderType; Dispute disputeInfo; uint256 id; string userPubKey; string encMerchantUpi; uint256 acceptedAccountNo; uint256[] assignedAccountNos; bytes32 currency; uint256 preferredPaymentChannelConfigId; uint256 circleId; }",
  "struct Details { uint64 fixedFeePaid; uint64 tipsPaid; uint128 acceptedTimestamp; uint128 paidTimestamp; uint128 reserved; uint256 actualUsdtAmount; uint256 actualFiatAmount; }",
  "struct Price { uint256 buyPrice; uint256 sellPrice; int256 buyPriceOffset; uint256 baseSpread; }",
  "function userTxLimit(address user, bytes32 currency) view returns (uint256 buyLimit, uint256 sellLimit)",
  "function getPriceConfig(bytes32 currency) view returns (Price)",
  "function getSmallOrderThreshold(bytes32 currency) view returns (uint256)",
  "function getSmallOrderFixedFeeSell(bytes32 currency) view returns (uint256)",
  "function getOrdersById(uint256 orderId) view returns (Order)",
  "function getAdditionalOrderDetails(uint256 orderId) view returns (Details)",
  "function isOrderExpired(uint256 orderId) view returns (bool)",
  "function placeOrder(string pubKey, uint256 amount, address recipient, uint8 orderType, string userUpi, string userPubKey, bytes32 currency, uint256 preferredPaymentChannelConfigId, uint256 circleId, uint256 fiatAmountLimit)",
  "function setSellOrderUpiWithFiat(uint256 orderId, string encryptedDetails, uint256 updatedFiatAmount)",
  "function autoCancelExpiredOrders(uint256[] orderIds)",
  "function raiseDispute(uint256 orderId, uint256 last4Digits)",
  "function appealDispute(uint256 orderId)",
  "function getDisputeTier(uint256 orderId) view returns (uint8 level, uint64 since, uint64 appealFrom)",
  "function getDisputeDecision(uint256 orderId) view returns (uint8 decision, uint8 level, address decidedBy, uint64 decidedAt, uint64 appealUntil)",
  "function getCurrentBlockTimestamp() view returns (uint256)",
  "event OrderPlaced(uint256 indexed orderId, address indexed user, address indexed merchant, uint256 amount, uint8 orderType, uint256 placedTimestamp, Order order)",
  "error NotEnoughEligibleMerchants()",
  "error CircleNotActive()",
  "error SellOrderAmountExceedsLimit()",
  "error SellOrderAmountLimitExceeded()",
  "error DailySellOrderPlacementLimitExceeded()",
  "error UserYearlyVolumeLimitExceeded()",
  "error FiatAmountBelowMinimum(uint256 minimum, uint256 actual)",
  "error SlippageExceeded(uint256 expected, uint256 actual)",
  "error CurrencyNotSupported()",
  "error InvalidOrderAmount()",
  "error InvalidInput()",
  "error CurrencyMismatch()",
  "error NotAuthorized()",
  "error ExchangeNotOperational()",
  "error OrderExpired()",
  "error OrderAlreadyPaid()",
  "error OrderStatusInvalid()",
  "error DisputeTimeNotReached()",
  "error DisputeTimeExpired()",
  "error CannotRaiseDisputeTwice()",
  "error DisputeAlreadySettled()",
  "error InvalidOrderStatusToRaiseDispute()",
  "error NotDisputeUser()",
  "error DisputeNotRaised()",
  "error DisputeAppealNotDue()",
  "error DisputeAppealWindowClosed()",
  "error DisputeAtFinalTier()",
  "error OrderInsuranceClaimSettled()",
]);

const STATUS = ["placed", "accepted", "paid", "completed", "cancelled"];
const publicClient = createPublicClient({ chain: network.chain, transport: http(network.rpc), batch: { multicall: true } });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bytes32 = (currency) => stringToHex(currency, { size: 32 });
const read = (functionName, args) => publicClient.readContract({ address: network.diamond, abi, functionName, args });

// What the user can cash out, what it costs and what they get. Amounts have 6 decimals.
export async function getQuote({ user, currency, usdc }) {
  const code = bytes32(currency);
  const [[, limit], price, smallOrder, smallOrderFee, balance] = await Promise.all([
    read("userTxLimit", [user, code]),
    read("getPriceConfig", [code]),
    read("getSmallOrderThreshold", [code]),
    read("getSmallOrderFixedFeeSell", [code]),
    publicClient.readContract({ address: network.usdc, abi: erc20Abi, functionName: "balanceOf", args: [user] }),
  ]);
  const fee = usdc <= smallOrder ? smallOrderFee : 0n;
  return { limit, balance, fee, userPays: usdc + fee, userGets: (usdc * price.sellPrice) / 1_000_000n };
}

const hasText = (value) => typeof value === "string" && value.trim() !== "";

// Places the order and sees it through until the user is paid. Returns the finished order.
// userGets: the amount from the quote you showed. The user gets exactly that, or nothing is placed.
// onSent(hash): save the hash, so you can finish the order if the app closes.
// onStatus(status): "placed", "accepted", "paid", then "completed". "expired" means a refund is on its way.
export async function cashOut({ walletClient, currency, usdc, userGets = 0n, payoutDetails, onSent = (hash) => {}, onStatus = (status) => {} }) {
  if (!hasText(payoutDetails)) throw new Error("The payout details are missing"); // before anything is placed
  const user = walletClient.account.address;
  const { balance, userPays } = await getQuote({ user, currency, usdc });
  if (balance < userPays) throw new Error("Not enough USDC");

  const userPublicKey = privateKeyToAccount(messageKey()).publicKey.slice(4);
  let hash;
  for (const circleId of await pickCircles(currency)) {
    try {
      // 1 = cash-out
      const args = ["", usdc, user, 1, "", userPublicKey, bytes32(currency), 0n, circleId, userGets];
      hash = await write(walletClient, { address: network.diamond, abi, functionName: "placeOrder", args });
      break;
    } catch (error) {
      if (!["NotEnoughEligibleMerchants", "CircleNotActive"].includes(contractError(error))) throw error;
    }
  }
  if (!hash) throw new Error("No merchant is free right now");
  onSent(hash);
  return finishCashOut({ walletClient, hash, payoutDetails, onSent, onStatus });
}

// Takes an order from wherever it stands to paid. Also use it when the user comes back to an unfinished one.
export async function finishCashOut({ walletClient, hash, payoutDetails, onSent = (hash) => {}, onStatus = (status) => {} }) {
  const orderId = await findOrder(walletClient.account.address, hash, onSent);
  let status, approved, detailsSent, cancelled, expiredAt;
  for (let misses = 0; ; await sleep(2000)) {
    let order;
    try {
      order = await getOrder(orderId);
      misses = 0;
    } catch (error) {
      if (++misses > 15) throw error; // a node can miss a request, so ask again
      continue;
    }
    const now = order.expired && order.status === "paid" ? "expired" : order.status;
    if (now !== status) onStatus((status = now));

    if (status === "completed") return order;
    if (status === "cancelled") throw new Error("Order cancelled");
    if (status === "expired") {
      // The merchant ran out of time, so the USDC comes back as soon as someone cancels the order.
      // P2P often does that within a minute. Anyone can, so after two minutes the user does.
      expiredAt ??= Date.now();
      if (!cancelled && Date.now() - expiredAt > 120_000) {
        await send(walletClient, { address: network.diamond, abi, functionName: "autoCancelExpiredOrders", args: [[orderId]] });
        cancelled = true;
      }
    } else if (order.expired && !detailsSent) {
      throw new Error("Order expired"); // the USDC never left the wallet
    } else if (!hasText(payoutDetails) && status !== "paid") {
      throw new Error("The payout details are missing"); // before the user signs anything more
    } else if (status === "placed" && !approved && order.usdcToPay > 0n) {
      await approve(walletClient, order.usdcToPay); // while a merchant is found, which takes up to 3 minutes
      approved = true;
    } else if (status === "accepted" && !detailsSent) {
      await approve(walletClient, order.usdcToPay); // asks nothing if it's already approved
      const encrypted = await encryptFor(order.merchantPublicKey, payoutDetails);
      try {
        // The USDC leaves the wallet here. The user has 5 minutes for this step, then the merchant has 10 to pay.
        await send(walletClient, { address: network.diamond, abi, functionName: "setSellOrderUpiWithFiat", args: [orderId, encrypted, 0n] });
        detailsSent = true;
      } catch (error) {
        // The order moved on meanwhile, so read it again
        if (!["OrderExpired", "OrderAlreadyPaid", "OrderStatusInvalid"].includes(contractError(error))) throw error;
      }
    }
  }
}

export async function getOrder(orderId) {
  const [order, details, expired] = await Promise.all([
    read("getOrdersById", [orderId]),
    read("getAdditionalOrderDetails", [orderId]),
    read("isOrderExpired", [orderId]),
  ]);
  return {
    orderId,
    status: STATUS[order.status],
    expired: order.status < 3 && expired,
    usdcToPay: details.actualUsdtAmount,
    userGets: details.actualFiatAmount,
    merchantPublicKey: order.pubkey,
  };
}

// If a completed cash-out never reached the user: from 30 minutes to 7 days after placing it.
// last4Digits comes from the bank reference, as a BigInt. It's public, so never send the whole reference. No reference? Send 0n.
export async function raiseDispute({ walletClient, orderId, last4Digits }) {
  const receipt = await send(walletClient, { address: network.diamond, abi, functionName: "raiseDispute", args: [orderId, last4Digits] });
  await until(() => getReport(orderId).then(({ status }) => status !== "none"));
  return receipt;
}

// Where the user's report stands. People decide it, on up to three levels: 1 is the circle, 2 the country, 3 P2P.
// status: "none", "waiting" for a decision, "refused" (the user can appeal until appealUntil), "won" (the USDC came back) or "lost".
// canAppeal: the user can take it to the next level now, because this one refused it or took too long.
// appealFrom: when that starts, if nobody decides before. Both times are dates.
export async function getReport(orderId) {
  const ask = (functionName) => ({ address: network.diamond, abi, functionName, args: [orderId] });
  const clock = { address: network.chain.contracts.multicall3.address, abi, functionName: "getCurrentBlockTimestamp" };
  // One request, so all four answers are from the same moment
  const [order, [level, , appealFrom], [, , , decidedAt, appealUntil], now] = await publicClient.multicall({
    contracts: [ask("getOrdersById"), ask("getDisputeTier"), ask("getDisputeDecision"), clock],
    allowFailure: false,
  });
  const ended = (status) => ({ status, canAppeal: false });
  const report = ["none", "open", "decided"][order.disputeInfo.status];
  if (report === "none") return ended("none");
  if (report === "decided") return ended(STATUS[order.status] === "cancelled" ? "won" : "lost");
  if (decidedAt && now >= appealUntil) return ended("lost"); // refused, and not appealed in time
  const date = (seconds) => (seconds ? new Date(Number(seconds) * 1000) : null);
  return {
    status: decidedAt ? "refused" : "waiting",
    level,
    canAppeal: Boolean(decidedAt || (appealFrom && now >= appealFrom)),
    appealFrom: date(appealFrom),
    appealUntil: date(appealUntil),
  };
}

// Takes the report to the next level. Only the wallet that placed the order can.
export async function appealDispute({ walletClient, orderId }) {
  const { level } = await getReport(orderId);
  const receipt = await send(walletClient, { address: network.diamond, abi, functionName: "appealDispute", args: [orderId] });
  await until(() => getReport(orderId).then((now) => now.level !== level));
  return receipt;
}

async function findOrder(user, hash, onSent) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash }).catch(() => {
    throw new Error("The order isn't confirmed yet");
  });
  if (receipt.transactionHash !== hash) onSent(receipt.transactionHash); // the user sped it up in their wallet
  const order = parseEventLogs({ abi, eventName: "OrderPlaced", logs: receipt.logs }).find(
    (log) => isAddressEqual(log.address, network.diamond) && isAddressEqual(log.args.user, user),
  );
  if (!order) throw new Error("No order was placed");
  return order.args.orderId;
}

// Lets the protocol take the exact amount. If it can't take it later, the order is cancelled, so this checks first.
async function approve(walletClient, amount) {
  const user = walletClient.account.address;
  const usdc = { address: network.usdc, abi: erc20Abi };
  if ((await publicClient.readContract({ ...usdc, functionName: "balanceOf", args: [user] })) < amount) throw new Error("Not enough USDC");
  const isApproved = async () => (await publicClient.readContract({ ...usdc, functionName: "allowance", args: [user, network.diamond] })) >= amount;
  if (await isApproved()) return;
  await send(walletClient, { ...usdc, functionName: "approve", args: [network.diamond, amount] });
  if (!(await until(isApproved)) && !(await isApproved())) throw new Error("The approved amount is too low");
}

// After a transaction, a node can be a little behind, so this looks up to ten times, a second apart.
// No answer within 3 seconds counts as "not yet".
async function until(isTrue) {
  for (let i = 0; i < 10; i++, await sleep(1000)) {
    if (await Promise.race([isTrue().catch(() => false), sleep(3000)])) return true;
  }
  return false;
}

// Tries the call first, so a refusal shows up with its name before the user signs anything.
async function write(walletClient, request) {
  await publicClient.simulateContract({ account: walletClient.account, ...request });
  return walletClient.writeContract({ account: walletClient.account, chain: network.chain, ...request });
}

async function send(walletClient, request) {
  const hash = await write(walletClient, request);
  let dropped = false; // the user cancelled it in their wallet while it was waiting
  const onReplaced = ({ reason }) => (dropped = reason !== "repriced");
  const receipt = await publicClient.waitForTransactionReceipt({ hash, onReplaced });
  if (dropped || receipt.status !== "success") throw new Error("The transaction failed");
  return receipt;
}

// The contract's own name for why it said no, such as "SellOrderAmountExceedsLimit"
export function contractError(error) {
  return error.walk?.((e) => e.name === "ContractFunctionRevertedError")?.data?.errorName ?? null;
}

// Merchants work in groups called circles. This puts the ones with free merchants in order, best ones most often first.
async function pickCircles(currency) {
  const query = `query ($currency: Bytes!) {
    circles(first: 1000, where: { currency: $currency, metrics_: { circleStatus_in: ["active", "bootstrap", "paused"] } }) {
      circleId metrics { circleScore circleStatus scoreState { availableMerchantsCount } }
    }
  }`;
  const answer = await fetch(network.subgraph, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables: { currency: bytes32(currency) } }),
  })
    .then((response) => response.json())
    .catch(() => null);
  if (!answer?.data) throw new Error("The subgraph didn't answer");

  const circles = answer.data.circles.map(({ circleId, metrics }) => {
    const score = Number(metrics.circleScore) || 0.01;
    const quality = { active: score, bootstrap: Math.min(score, 25), paused: score * 0.3 }[metrics.circleStatus];
    return { id: BigInt(circleId), status: metrics.circleStatus, weight: quality * Number(metrics.scoreState.availableMerchantsCount) };
  });
  // One order in ten goes to a new circle first, one in four to any circle, and the rest to established ones.
  const dice = Math.random();
  const first = dice < 0.1 ? "bootstrap" : dice < 0.35 ? null : "active";
  return circles
    .filter((c) => c.weight > 0)
    .map((c) => ({ ...c, turn: (first && c.status !== first ? 1e9 : 0) - Math.log(1 - Math.random()) / c.weight }))
    .sort((a, b) => a.turn - b.turn)
    .map((c) => c.id);
}

// The key that signs the user's payout details. It holds no money. Keep it, so an order can be finished later.
function messageKey() {
  let key = localStorage.getItem("p2p-message-key");
  if (!key) localStorage.setItem("p2p-message-key", (key = generatePrivateKey()));
  return key;
}

// Encrypts the payout details, so only the merchant who took the order can read them (ECIES).
async function encryptFor(merchantPublicKey, details) {
  const signature = await sign({ hash: keccak256(stringToHex(details)), privateKey: messageKey(), to: "hex" });
  const oneTimeKey = hexToBytes(generatePrivateKey());
  const shared = sha512(secp256k1.getSharedSecret(oneTimeKey, hexToBytes(`0x04${merchantPublicKey}`)).slice(1));
  const iv = hexToBytes(generatePrivateKey()).slice(0, 16);
  const text = cbc(shared.slice(0, 32), iv).encrypt(stringToBytes(JSON.stringify({ message: details, signature })));
  const mac = hmac(sha256, shared.slice(32), concat([iv, secp256k1.getPublicKey(oneTimeKey, false), text]));
  return toHex(concat([iv, secp256k1.getPublicKey(oneTimeKey, true), mac, text])).slice(2);
}
