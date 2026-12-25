import { useEffect, useState } from "react";
import { formatUnits, isAddressEqual, parseUnits } from "viem";
import { appealDispute, cashOut, finishCashOut, getQuote, getReport, network, raiseDispute } from "./cash-out.js";
import { countries, payoutDetails } from "./countries.js";
import { explain } from "./messages.js";
import { connectWallet } from "./wallet.js";

const STEPS = [
  ["placed", "Finding a merchant", "Confirm in your wallet to approve the exact amount."],
  ["accepted", "Merchant found", "Confirm once more, to send your payout details. Your USDC leaves your wallet now."],
  ["paid", "Merchant is paying you", "This takes up to 10 minutes. You can close this page and come back."],
  ["completed", "Paid", "Check your bank or wallet app."],
];

// The orders this browser remembers, for each network. An open one stays until it's finished, so the user can
// close the page and come back. A paid one stays for 7 days, the time in which the user can report a problem.
// A reported one stays until it's decided, and for 7 days after that.
const KEY = `cash-outs-${network.chain.id}`;
const WEEK = 7 * 24 * 60 * 60 * 1000;
const isOpen = ({ id, reported, decidedAt }) => !id || (reported && !decidedAt);
const saved = {
  all: () => (JSON.parse(localStorage.getItem(KEY)) ?? []).filter((o) => isOpen(o) || Date.now() - (o.decidedAt ?? o.placedAt) < WEEK),
  // Other tabs may have saved orders too, so this changes one order and keeps the rest.
  replace: (hash, order) => {
    const others = saved.all().filter((o) => o.hash !== hash && o.hash !== order?.hash);
    localStorage.setItem(KEY, JSON.stringify(order ? [order, ...others] : others));
  },
};

// Amounts have 6 decimals. Rounded down, so nobody sees more than they have or get.
const show = (amount) => (Number(amount / 10_000n) / 100).toLocaleString(undefined, { maximumFractionDigits: 2 });

// "20.5" and "20,5" both mean twenty and a half
function toUsdc(text) {
  const number = text.replace(/,(\d{1,2})$/, ".$1");
  return /^\d+(\.\d{1,6})?$/.test(number) ? parseUnits(number, 6) : 0n;
}

export default function App() {
  const [walletClient, setWalletClient] = useState(null);
  const [currency, setCurrency] = useState("VEN");
  const [amount, setAmount] = useState("20");
  const [values, setValues] = useState([]);
  const [quote, setQuote] = useState(null);
  const [orders, setOrders] = useState(saved.all);
  const [order, setOrder] = useState(null); // the one on the screen
  const [status, setStatus] = useState(null);
  const [round, setRound] = useState(0);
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
  }, [user, currency, usdc, round]);

  // Another tab can place or finish an order
  useEffect(() => {
    const reload = () => setOrders(saved.all());
    addEventListener("storage", reload);
    return () => removeEventListener("storage", reload);
  }, []);

  async function run(action) {
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      setMessage(explain(error));
    }
    setBusy(false);
    setRound((n) => n + 1); // a new quote
  }

  // One tab at a time sees a cash-out through, so the user never signs for the same one twice
  function once(action) {
    if (!navigator.locks) return action(); // browsers have it on https and localhost only
    return navigator.locks.request(`${KEY}-${user}`, { ifAvailable: true }, (lock) => {
      if (!lock) throw new Error("A cash-out is already running");
      return action();
    });
  }

  function save(before, after) {
    saved.replace(before?.hash, after);
    setOrders(saved.all());
    setOrder(after);
  }

  const connect = () =>
    run(async () => {
      const client = await connectWallet();
      setWalletClient(client);
      setOrder(saved.all().find((o) => !o.id && isAddressEqual(o.user, client.account.address)) ?? null);
    });

  // Sees an order through, and saves every step
  async function follow(cashOutOrFinish, placed) {
    const update = (news) => {
      const before = placed;
      placed = { ...placed, ...news };
      save(before, placed);
    };
    const onSent = (hash) => update({ hash });
    const onStatus = (now) => {
      if (!placed.found) update({ found: true }); // from here on, there's an order to look after
      setStatus(now);
    };
    try {
      const { orderId } = await cashOutOrFinish({ walletClient, payoutDetails: placed.details, onSent, onStatus });
      update({ id: orderId.toString(), details: undefined }); // the payout details aren't needed any more
    } catch (error) {
      if (["Order cancelled", "Order expired", "No order was placed"].includes(error.message)) drop(placed);
      throw error;
    }
  }

  function drop(placed) {
    save(placed, null);
    setStatus(null);
  }

  function open(another) {
    setMessage("");
    setStatus(null);
    setOrder(another);
  }

  const start = () =>
    run(() => {
      const { userGets } = quote;
      const details = payoutDetails(currency, values);
      const placed = { user, currency, usdc: formatUnits(usdc, 6), gets: show(userGets), details, placedAt: Date.now() };
      return once(() => follow((rest) => cashOut({ currency, usdc, userGets, ...rest }), placed));
    });

  const resume = () => run(() => once(() => follow((rest) => finishCashOut({ hash: order.hash, ...rest }), order)));

  const startOver = () => run(() => once(() => drop(order)));

  const report = (past) =>
    run(async () => {
      const last4 = prompt("If you have a bank reference for this payment, type its last 4 digits. If not, type 0.");
      if (!last4) return;
      if (!/^\d{1,4}$/.test(last4)) throw new Error("Type up to 4 digits");
      await raiseDispute({ walletClient, orderId: BigInt(past.id), last4Digits: BigInt(last4) });
      remember(past, { status: "waiting" });
      setMessage("Reported. People will look at it. Come back here to see what they decide.");
    });

  // What the contract says about an order's report decides how long the order stays
  function remember({ hash }, { status }) {
    const past = saved.all().find((o) => o.hash === hash);
    if (!past || status === "none") return;
    const decidedAt = ["won", "lost"].includes(status) ? (past.decidedAt ?? Date.now()) : undefined;
    if (past.reported && decidedAt === past.decidedAt) return;
    saved.replace(hash, { ...past, reported: true, decidedAt });
    setOrders(saved.all());
  }

  const appeal = ({ id }) =>
    run(async () => {
      await appealDispute({ walletClient, orderId: BigInt(id) });
      setMessage("Sent to the next level.");
    });

  if (!walletClient)
    return (
      <Card>
        <p>Turn your USDC into money in your local bank or wallet app.</p>
        {orders.some((o) => !o.id) && <p>You have a cash-out in progress. Connect the wallet you used to continue it.</p>}
        <button onClick={connect} disabled={busy}>Connect wallet</button>
        <Message text={message} />
      </Card>
    );

  if (order) {
    const now = STEPS.findIndex(([name]) => name === status);
    const done = status === "completed";
    const { name, symbol } = countries[order.currency];
    return (
      <Card>
        <p>
          {order.usdc} USDC to {name}: {done ? "you got" : "you get"} {symbol} {order.gets}
        </p>
        {order.details && <p className="details">To: {order.details.split("|").filter(Boolean).join(", ")}</p>}
        <ol className="steps">
          {STEPS.map(([name, title, text], i) => (
            <li key={name} className={i < now || done ? "done" : i === now ? "now" : ""}>
              <b>{title}</b>
              {i === now && <span>{text}</span>}
            </li>
          ))}
        </ol>
        {status === "expired" && (
          <p>The merchant ran out of time, so this order gets cancelled and your USDC comes back. If your wallet asks you to confirm, that's the refund.</p>
        )}
        {!done && !busy && <button onClick={resume}>Continue</button>}
        {!order.found && !busy && message && <button className="link" onClick={startOver}>Start over</button>}
        {order.found && !done && !busy && <button className="link" onClick={() => open(null)}>Back</button>}
        {done && !busy && <button onClick={() => open(null)}>Start another</button>}
        {done && order.id && <Report {...{ order, round, busy, remember, report, appeal }} />}
        <Message text={message} />
      </Card>
    );
  }

  const mine = orders.filter((o) => isAddressEqual(o.user, user)).sort((a, b) => b.placedAt - a.placedAt);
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
              You get <b>{country.symbol} {show(quote.userGets)}</b>
              <br />
              {quote.fee > 0n && <>Small-order fee: {formatUnits(quote.fee, 6)} USDC. </>}
              You have {show(quote.balance)} USDC. Limit per order: {show(quote.limit)} USDC.
            </>
          ) : usdc ? (
            "Getting the price…"
          ) : (
            "Type an amount, such as 20 or 20.50."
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
      {mine.length > 0 && (
        <section>
          <h2>Your cash-outs</h2>
          {mine.map((past) => (
            <p key={past.hash}>
              {new Date(past.placedAt).toLocaleString()}: {past.usdc} USDC, {countries[past.currency].symbol} {past.gets}
              {past.id ? (
                <Report order={past} {...{ round, busy, remember, report, appeal }} />
              ) : (
                <button className="link" disabled={busy} onClick={() => open(past)}>Not finished yet. Open it</button>
              )}
            </p>
          ))}
        </section>
      )}
    </Card>
  );
}

// For a paid order: the button to report it, or where the report stands and the button to appeal
function Report({ order, round, busy, remember, report, appeal }) {
  const [state, setState] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    const load = () =>
      getReport(BigInt(order.id)).then(
        (now) => {
          if (!current) return;
          setState(now);
          setFailed(false);
          remember(order, now);
        },
        () => current && setFailed(true), // the next try is a minute away
      );
    load();
    const repeat = setInterval(load, 60_000);
    return () => {
      current = false;
      clearInterval(repeat);
    };
  }, [order.id, round]);

  const { status, level, canAppeal, appealFrom, appealUntil } = state ?? { status: "none" };
  const time = (date) => date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  if (status === "none" && order.reported)
    return <span className="report">{failed ? "We can't read your report right now. We'll try again in a minute." : "Checking your report…"}</span>;
  if (status === "none") return <button className="link" disabled={busy} onClick={() => report(order)}>The money didn't arrive</button>;
  return (
    <span className="report">
      {status === "won" && "Your report was accepted, and your USDC came back."}
      {status === "lost" && "Your report was refused. This is final."}
      {status === "refused" && `Your report was refused. You can appeal until ${time(appealUntil)}.`}
      {status === "waiting" && canAppeal && "Nobody has decided in time, so you can take your report to the next level."}
      {status === "waiting" && !canAppeal && `Reported. Level ${level} of 3 is looking at it.${level === 3 ? " Its decision is final." : ""}`}
      {status === "waiting" && !canAppeal && appealFrom && ` No decision by ${time(appealFrom)}? Then you can take it further here.`}
      {canAppeal && <button className="link" disabled={busy} onClick={() => appeal(order)}>Take it to the next level</button>}
    </span>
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
