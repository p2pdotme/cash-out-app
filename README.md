# Cash-out app

A small, complete app that turns a user's USDC on Base into money in their local bank or wallet app, through the [P2P Protocol](https://docs.p2p.foundation/for-builders/cash-out-quickstart). Copy it, change how it looks, and make it yours.

It calls the protocol's contract directly. There's no key to request, no contract to deploy and no package of ours to install.

## Try it

```bash
npm install
npm run dev
```

It starts on the test network, so no real money moves. You need a browser wallet with:

- [test USDC](https://p2pkit.com/test-usdc)
- [test ETH](https://docs.base.org/get-started/get-funds) on Base Sepolia, for gas

Test merchants take your order by themselves, and a cash-out finishes in under a minute. No bank account is paid, so type any details that fit the form.

## What's inside

| File | What it does | Change it? |
|---|---|---|
| `src/cash-out.js` | The whole cash-out: limit, price, order, payout details, status, reports and appeals | Only `TEST_NETWORK` and the network values |
| `src/countries.js` | The payout details each country needs, tidied and checked | Remove countries you don't need |
| `src/messages.js` | What the user reads when something goes wrong | Yes: your words, your language |
| `src/wallet.js` | Connects a browser wallet | Yes, if you use Privy, thirdweb or another wallet service |
| `src/App.jsx`, `src/style.css` | The screens | Yes, all of it |

Already have an app? Copy `cash-out.js` and `countries.js` into it. They need `viem`, `@noble/curves`, `@noble/ciphers` and `@noble/hashes`.

## Good to know

- The user gets exactly the amount on the screen. If the price drops before they sign, nothing is placed, and they see the new amount.
- The app remembers the transaction the user signed, so a closed page never loses an order.
- If a merchant takes the USDC and then runs out of time, the order is cancelled and the USDC comes back. After two minutes the app asks the user to confirm that refund.
- Paid cash-outs stay on the screen for 7 days, with a button to report money that didn't arrive.
- After a report, the app shows where it stands. If it's refused, the user can appeal there, usually within 4 hours. Tell your users to come back and look, or send them a message when `getReport` says "refused".

## Before you go live

1. Run one full cash-out on the test network.
2. Set `TEST_NETWORK` to `false` in `src/cash-out.js`, and do one small real cash-out with your own wallet.
3. Use your own RPC and your own [subgraph](https://github.com/p2pdotme/subgraph). The public ones are shared and limited.
4. Keep showing the payout details before the user signs. The money goes exactly there.
5. Read what applies to your business under [Compliance](https://p2pkit.com/compliance).
6. India and Indonesia aren't in the app. Write to info@p2pkit.com before you go live there.

## Help

- [The full guide](https://docs.p2p.foundation/for-builders/cash-out-quickstart)
- Something this app doesn't cover: info@p2pkit.com

MIT licence.
