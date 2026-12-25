# For AI coding tools

This app turns USDC into local money through the P2P Protocol. Read README.md first, then https://docs.p2p.foundation/for-builders.md for the details.

- Use `src/cash-out.js` and `src/countries.js` as they are. Don't rewrite the contract calls, the encryption or the circle selection: a mistake there can cost a user money.
- Keep `TEST_NETWORK` set to `true` until the person says they want to go live.
- Never put a private key or seed phrase in the code. The user's own wallet signs.
- Read limits and prices live, with `getQuote`. Never type them into the code. Pass the `userGets` you showed to `cashOut`.
- Save the transaction hash in `onSent`, before anything else happens. If the app closes, call `finishCashOut` with it. Never place a second order for the same cash-out.
- An error isn't always the end: unless it says "Order cancelled", "Order expired" or "No order was placed", call `finishCashOut` again with the same hash.
- Keep the paid order's `orderId` for 7 days, with a way to report that the money didn't arrive (`raiseDispute`).
- After a report, keep the `orderId` until `getReport` says "won" or "lost". Show the user where it stands and, when `canAppeal` is true, a button that calls `appealDispute`. The time to appeal is short, usually 4 hours, so show `appealUntil`.
- Show the user what `payoutDetails` returned, not only what they typed.
- Before you say it works, run one full cash-out on the test network, and check that a closed page can be picked up again.
