# For AI coding tools

This app turns USDC into local money through the P2P Protocol. Read README.md first, then https://docs.p2p.foundation/for-builders.md for the details.

- Use `src/cash-out.js` and `src/countries.js` as they are. Don't rewrite the contract calls, the encryption or the circle selection: a mistake there can cost a user money.
- Keep `TEST_NETWORK` set to `true` until the person says they want to go live.
- Never put a private key or seed phrase in the code. The user's own wallet signs.
- Read limits and prices live, with `getQuote`. Never type them into the code.
- Save the order ID in `onPlaced`. If the app closes, call `finishCashOut` with it. Never place a second order for the same cash-out.
- A timeout isn't a failure. Call `finishCashOut` again.
- Before you say it works, run one full cash-out on the test network, and check that a closed page can be picked up again.
