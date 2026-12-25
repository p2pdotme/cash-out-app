// cash-out.js: turns a user's USDC on Base into money in their local bank or wallet app.
// npm install viem @noble/curves @noble/ciphers @noble/hashes
import { concat, createPublicClient, erc20Abi, hexToBytes, http, keccak256, parseAbi, parseEventLogs, stringToBytes, stringToHex, toHex } from "viem";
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
  "function placeOrder(string pubKey, uint256 amount, address recipient, uint8 orderType, string userUpi, string userPubKey, bytes32 currency, uint256 preferredPaymentChannelConfigId, uint256 circleId, uint256 fiatAmountLimit)",
  "function setSellOrderUpiWithFiat(uint256 orderId, string encryptedDetails, uint256 updatedFiatAmount)",
  "function raiseDispute(uint256 orderId, uint256 last4Digits)",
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
  "error InvalidOrderAmountToCoverFee()",
  "error ExchangeNotOperational()",
  "error OrderExpired()",
  "error OrderAlreadyPaid()",
  "error OrderStatusInvalid()",
  "error DisputeTimeNotReached()",
  "error DisputeTimeExpired()",
  "error CannotRaiseDisputeTwice()",
  "error InvalidOrderStatusToRaiseDispute()",
]);

const STATUS = ["placed", "accepted", "paid", "completed", "cancelled"];
const publicClient = createPublicClient({ chain: network.chain, transport: http(network.rpc) });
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

// Places the order and sees it through until the user is paid.
// onPlaced(orderId): save the ID, so you can finish the order if the app closes.
// onStatus(status): "placed", "accepted", "paid", then "completed", to show the user where it stands.
export async function cashOut({ walletClient, currency, usdc, payoutDetails, onPlaced, onStatus }) {
  const user = walletClient.account.address;
  const { balance, userPays } = await getQuote({ user, currency, usdc });
  if (balance < userPays) throw new Error("Not enough USDC");

  const userPublicKey = privateKeyToAccount(messageKey()).publicKey.slice(4);
  let order;
  for (const circleId of await pickCircles(currency)) {
    try {
      // 1 = cash-out, 0n = at the live price
      const args = ["", usdc, user, 1, "", userPublicKey, bytes32(currency), 0n, circleId, 0n];
      order = await publicClient.simulateContract({ account: walletClient.account, address: network.diamond, abi, functionName: "placeOrder", args });
      break;
    } catch (error) {
      if (!["NotEnoughEligibleMerchants", "CircleNotActive"].includes(contractError(error))) throw error;
    }
  }
  if (!order) throw new Error("No merchant is free right now");

  const receipt = await send(walletClient, order.request);
  const [placed] = parseEventLogs({ abi, eventName: "OrderPlaced", logs: receipt.logs });
  onPlaced?.(placed.args.orderId);
  return finishCashOut({ walletClient, orderId: placed.args.orderId, payoutDetails, onStatus });
}

// Takes an order from wherever it stands to paid. Also use it when the user comes back to an unfinished one.
export async function finishCashOut({ walletClient, orderId, payoutDetails, onStatus }) {
  const waitUntil = (isReady, minutes) => waitForOrder(orderId, isReady, minutes, onStatus);
  let order = await waitUntil((o) => o.usdcToPay > 0n);
  if (order.status === "placed" || order.status === "accepted") {
    await send(walletClient, { address: network.usdc, abi: erc20Abi, functionName: "approve", args: [network.diamond, order.usdcToPay] });
    order = await waitUntil((o) => o.status !== "placed"); // a merchant has 3 minutes to accept
  }
  if (order.status === "accepted") {
    const encrypted = await encryptFor(order.merchantPublicKey, payoutDetails);
    // The USDC leaves the wallet here. You have 5 minutes for this step.
    await send(walletClient, { address: network.diamond, abi, functionName: "setSellOrderUpiWithFiat", args: [orderId, encrypted, 0n] });
  }
  return waitUntil((o) => o.status === "completed", 15); // the merchant has 10 minutes to pay
}

export async function getOrder(orderId) {
  const [order, details] = await Promise.all([read("getOrdersById", [orderId]), read("getAdditionalOrderDetails", [orderId])]);
  return { orderId, status: STATUS[order.status], usdcToPay: details.actualUsdtAmount, userGets: details.actualFiatAmount, merchantPublicKey: order.pubkey };
}

async function waitForOrder(orderId, isReady, minutes = 10, onStatus) {
  const deadline = Date.now() + minutes * 60_000;
  while (Date.now() < deadline) {
    const order = await getOrder(orderId).catch(() => null); // a node can miss a request, so ask again
    if (order?.status === "cancelled") throw new Error("Order cancelled");
    if (order) onStatus?.(order.status);
    if (order && isReady(order)) return order;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error("Timed out waiting for the order");
}

// If a completed cash-out never reached the user: from 30 minutes to 7 days after placing it.
// last4Digits comes from the bank reference, as a BigInt. It's public, so never send the whole reference. No reference? Send 0n.
export async function raiseDispute({ walletClient, orderId, last4Digits }) {
  const { request } = await publicClient.simulateContract({
    account: walletClient.account, address: network.diamond, abi, functionName: "raiseDispute", args: [orderId, last4Digits],
  });
  return send(walletClient, request);
}

async function send(walletClient, request) {
  const hash = await walletClient.writeContract({ account: walletClient.account, chain: network.chain, ...request });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("The transaction failed");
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
  const response = await fetch(network.subgraph, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables: { currency: bytes32(currency) } }),
  });
  const { data } = await response.json();
  if (!data) throw new Error("The subgraph didn't answer");

  const circles = data.circles.map(({ circleId, metrics }) => {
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
