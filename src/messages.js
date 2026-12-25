// messages.js: what the user reads when something goes wrong.
import { contractError } from "./cash-out.js";

const messages = {
  SellOrderAmountExceedsLimit: "That's more than you can cash out in one order.",
  SellOrderAmountLimitExceeded: "You've reached today's cash-out amount. Try a smaller amount, or try again tomorrow.",
  DailySellOrderPlacementLimitExceeded: "You've reached today's number of orders. Try again tomorrow.",
  UserYearlyVolumeLimitExceeded: "You've reached this year's amount for this currency.",
  FiatAmountBelowMinimum: "That amount is too small for this country.",
  ExchangeNotOperational: "Cash-outs are paused right now. Try again later.",
  OrderExpired: "This order ran out of time, so it was cancelled. Your USDC is still in your wallet.",
  DisputeTimeNotReached: "You can report this from 30 minutes after placing the order.",
  DisputeTimeExpired: "Orders can be reported for 7 days, and this one is older.",
  CannotRaiseDisputeTwice: "You've already reported this order.",
};

export function explain(error) {
  const reason = contractError(error);
  if (messages[reason]) return messages[reason];
  if (error.walk?.((e) => e.name === "UserRejectedRequestError") || error.code === 4001) return "You cancelled it in your wallet.";
  if (error.message === "Order cancelled") return "No merchant finished this order in time, so it was cancelled. Your USDC is in your wallet. You can try again.";
  if (error.message === "No merchant is free right now") return "No merchant is free right now. Try again in a few minutes.";
  if (error.message === "Timed out waiting for the order") return "This is taking longer than usual. Your order is still open: press Continue to keep waiting.";
  if (/insufficient funds/i.test(error.message)) return "Your wallet needs a little ETH on Base to pay for gas.";
  return error.shortMessage ?? error.message;
}
