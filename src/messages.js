// messages.js: what the user reads when something goes wrong.
import { contractError, network } from "./cash-out.js";

// The contract's own reasons
const reasons = {
  InvalidOrderAmount: "Type an amount above zero.",
  SellOrderAmountExceedsLimit: "That's more than you can cash out in one order.",
  SellOrderAmountLimitExceeded: "You've reached today's cash-out amount. Try a smaller amount, or try again tomorrow.",
  DailySellOrderPlacementLimitExceeded: "You've reached today's number of orders. Try again tomorrow.",
  UserYearlyVolumeLimitExceeded: "You've reached this year's amount for this currency.",
  FiatAmountBelowMinimum: "That amount is too small for this country.",
  SlippageExceeded: "The price just changed. Check the new amount and try again.",
  ExchangeNotOperational: "Cash-outs are paused right now. Try again later.",
  DisputeTimeNotReached: "You can report this from 30 minutes after placing the order.",
  DisputeTimeExpired: "Orders can be reported for 7 days, and this one is older.",
  CannotRaiseDisputeTwice: "You've already reported this order.",
  DisputeAlreadySettled: "This report has already been decided.",
  DisputeNotRaised: "This report has already been decided.",
  DisputeAppealNotDue: "You can't appeal yet. People are still looking at your report.",
  DisputeAppealWindowClosed: "The time to appeal is over.",
  DisputeAtFinalTier: "This is the last level, so its decision is final.",
  OrderInsuranceClaimSettled: "You've already been paid back for this order.",
  NotDisputeUser: "Only the wallet that placed this order can appeal.",
};

// The reasons in cash-out.js
const notFinished = "This cash-out wasn't finished, and your USDC is in your wallet. You can try again.";
const errors = {
  "Order cancelled": notFinished,
  "Order expired": notFinished,
  "No order was placed": "The order wasn't placed, and your USDC is in your wallet. You can try again.",
  "The order isn't confirmed yet": "The network hasn't confirmed your order yet. Wait a moment, then press Continue.",
  "No merchant is free right now": "No merchant is free right now. Try again in a few minutes.",
  "The subgraph didn't answer": "We can't look for merchants right now. Try again in a minute.",
  "The approved amount is too low": "Your wallet approved less than this order needs. Press Continue and approve the full amount.",
  "Not enough USDC": "There isn't enough USDC in your wallet for this order.",
  "The payout details are missing": "Your payout details are missing. Start a new cash-out and type them again.",
  "A cash-out is already running": "You have a cash-out running in another tab. Finish it there first.",
  "The transaction failed": "The transaction didn't go through. Try again.",
};

export function explain(error) {
  const is = (name) => error.name === name || Boolean(error.walk?.((e) => e.name === name));
  if (reasons[contractError(error)]) return reasons[contractError(error)];
  if (errors[error.message]) return errors[error.message];
  if (is("UserRejectedRequestError") || error.code === 4001) return "You cancelled it in your wallet.";
  if (is("ChainMismatchError")) return `Switch your wallet to ${network.chain.name} and try again.`;
  if (is("HttpRequestError") || is("TimeoutError")) return "The network isn't answering. Try again in a moment.";
  if (/insufficient funds/i.test(error.message)) return `Your wallet needs a little ETH on ${network.chain.name} to pay for gas.`;
  return error.shortMessage ?? error.message;
}
