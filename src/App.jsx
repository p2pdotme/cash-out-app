import { useEffect, useState } from "react";
import { formatUnits, parseUnits } from "viem";
import { cashOut, finishCashOut, getQuote, network, raiseDispute } from "./cash-out.js";
import { countries, payoutDetails } from "./countries.js";
import { explain } from "./messages.js";
import { connectWallet } from "./wallet.js";

const STEPS = [
  ["placed", "Finding a merchant", "Confirm in your wallet to approve the exact amount."],
  ["accepted", "Merchant found", "Confirm once more, to send your payout details. Your USDC leaves your wallet now."],
  ["paid", "Merchant is paying you", "This takes up to 10 minutes. You can close this page and come back."],
  ["completed", "Paid", "Check your bank or wallet app."],
];

// The order stays in this browser until it's finished, so the user can close the page and come back.
const saved = {
  get: () => JSON.parse(localStorage.getItem("cash-out") ?? "null"),
  set: (order) => localStorage.setItem("cash-out", JSON.stringify(order)),
  clear: () => localStorage.removeItem("cash-out"),
};

const show = (amount, digits = 2) => Number(formatUnits(amount, 6)).toLocaleString(undefined, { maximumFractionDigits: digits });

function toUsdc(text) {
  return /^\d+(\.\d{1,6})?$/.test(text) ? parseUnits(text, 6) : 0n;
}

export default function App() {
  const [walletClient, setWalletClient] = useState(null);
  const [currency, setCurrency] = useState("VEN");
  const [amount, setAmount] = useState("20");
  const [values, setValues] = useState([]);
  const [quote, setQuote] = useState(null);
  const [order, setOrder] = useState(saved.get);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const user = walletClient?.account.address;
  const country = countries[currency];
  const usdc = toUsdc(amount);

  // A live quote: the price, the fee, this user's limit and their balance
  useEffect(() => {
    setQuote(null);
    if (!user || !usdc) return;
    let current = true;
    const load = () =>
      getQuote({ user, currency, usdc }).then(
        (q) => current && setQuote(q),
        () => {}, // the next try is 15 seconds away
      );
    const wait = setTimeout(load, 300);
    const repeat = setInterval(load, 15_000);
    return () => {
      current = false;
      clearTimeout(wait);
      clearInterval(repeat);
    };
  }, [user, currency, usdc, status]);

  async function run(action) {
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      setMessage(explain(error));
      if (error.message === "Order cancelled") finished();
    }
    setBusy(false);
  }

  function finished() {
    saved.clear();
    setOrder(null);
    setStatus(null);
  }

  const connect = () => run(async () => setWalletClient(await connectWallet()));

  const start = () =>
    run(async () => {
      const details = payoutDetails(currency, values);
      const onPlaced = (id) => {
        const placed = { id: id.toString(), user, currency, usdc: amount, details };
        saved.set(placed);
        setOrder(placed);
      };
      await cashOut({ walletClient, currency, usdc, payoutDetails: details, onPlaced, onStatus: setStatus });
    });

  const resume = () =>
    run(() => finishCashOut({ walletClient, orderId: BigInt(order.id), payoutDetails: order.details, onStatus: setStatus }));

  const report = () =>
    run(async () => {
      const last4 = prompt("If you have a bank reference for this payment, type its last 4 digits. If not, type 0.");
      if (!last4) return;
      if (!/^\d{1,4}$/.test(last4)) throw new Error("Type up to 4 digits");
      await raiseDispute({ walletClient, orderId: BigInt(order.id), last4Digits: BigInt(last4) });
      setMessage("Reported. People will look at it.");
    });

  if (!walletClient)
    return (
      <Card>
        <p>Turn your USDC into money in your local bank or wallet app.</p>
        {order && <p>You have a cash-out in progress. Connect your wallet to continue it.</p>}
        <button onClick={connect} disabled={busy}>Connect wallet</button>
        <Message text={message} />
      </Card>
    );

  if (order) {
    const now = STEPS.findIndex(([name]) => name === status);
    const done = status === "completed";
    return (
      <Card>
        <p>
          Order {order.id}: {order.usdc} USDC to {countries[order.currency].name}
        </p>
        <ol className="steps">
          {STEPS.map(([name, title, text], i) => (
            <li key={name} className={i < now || done ? "done" : i === now ? "now" : ""}>
              <b>{title}</b>
              {i === now && <span>{text}</span>}
            </li>
          ))}
        </ol>
        {order.user !== user && <p>This order belongs to another wallet: {order.user}. Switch to it, then reload this page.</p>}
        {!done && !busy && order.user === user && <button onClick={resume}>Continue</button>}
        {done && <button onClick={finished}>Start another</button>}
        {done && !busy && <button className="link" onClick={report}>The money didn't arrive</button>}
        <Message text={message} />
      </Card>
    );
  }

  const tooMuch = quote && usdc > quote.limit;
  const tooLittle = quote && quote.balance < quote.userPays;
  return (
    <Card>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          start();
        }}
      >
        <label>
          Country
          <select
            value={currency}
            onChange={(event) => {
              setCurrency(event.target.value);
              setValues([]);
            }}
          >
            {Object.entries(countries).map(([code, { name }]) => (
              <option key={code} value={code}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          Amount in USDC
          <input value={amount} inputMode="decimal" onChange={(event) => setAmount(event.target.value.trim())} />
        </label>
        <p className="quote">
          {quote ? (
            <>
              You get about <b>{country.symbol} {show(quote.userGets)}</b>
              <br />
              {quote.fee > 0n && <>Small-order fee: {show(quote.fee)} USDC. </>}
              You have {show(quote.balance)} USDC. Limit per order: {show(quote.limit)} USDC.
            </>
          ) : usdc ? (
            "Getting the price…"
          ) : (
            "Type an amount."
          )}
        </p>
        {country.fields.map(({ label, example, optional }, i) => (
          <label key={currency + label}>
            {label}
            {optional && " (one of the two)"}
            <input
              value={values[i] ?? ""}
              placeholder={example}
              autoComplete="off"
              onChange={(event) => {
                setMessage("");
                setValues(country.fields.map((_, n) => (n === i ? event.target.value : (values[n] ?? ""))));
              }}
            />
          </label>
        ))}
        <p>Check these details. The money goes exactly there.</p>
        <button disabled={busy || !quote || tooMuch || tooLittle}>
          {busy ? "Confirm in your wallet…" : tooMuch ? "Over your limit" : tooLittle ? "Not enough USDC" : "Cash out"}
        </button>
        <Message text={message} />
      </form>
    </Card>
  );
}

function Card({ children }) {
  return (
    <main>
      <h1>Cash out USDC</h1>
      {network.chain.testnet && (
        <p className="test">
          Test network, no real money. Get <a href="https://p2pkit.com/test-usdc">test USDC</a> and{" "}
          <a href="https://docs.base.org/get-started/get-funds">test ETH for gas</a>.
        </p>
      )}
      {children}
    </main>
  );
}

function Message({ text }) {
  return <p className="message" role="status">{text}</p>;
}
