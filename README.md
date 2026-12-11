# XRPL x402 Service Starter

A minimal paid API on the XRP Ledger, ready to list on the [XRPL AI Hub](https://xrpl-ai.org).

Requests without payment get an HTTP `402 Payment Required` with x402 v2 payment
requirements for XRPL. The buyer pays in RLUSD or XRP, whichever they prefer, and the hosted
t54 facilitator settles it. Then the service returns its JSON result. The example endpoint returns text
statistics; replace it with whatever you want to sell.

Built with Express and [`x402-xrpl`](https://www.npmjs.com/package/x402-xrpl), t54's XRPL x402 SDK.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Ft54-labs%2Fxrpl-x402-service-starter&env=PAY_TO,NETWORK,PRICE,PRICE_XRP&envDescription=PAY_TO%3A%20your%20XRPL%20address%20%28r...%29.%20NETWORK%3A%20mainnet%20or%20testnet.%20PRICE%3A%20RLUSD%20per%20request%2C%200.01%20to%201.%20PRICE_XRP%3A%20XRP%20per%20request.&envLink=https%3A%2F%2Fgithub.com%2Ft54-labs%2Fxrpl-x402-service-starter%23environment-variables&project-name=xrpl-x402-service&repository-name=xrpl-x402-service)

## From zero to "in review"

1. **Deploy.** Click the button above. Vercel copies this repository to your GitHub account
   and deploys it.
2. **Set the environment.** The button asks for four values:
   - `PAY_TO`: the XRPL address (`r...`) that receives payments. Use a wallet you can sign
     with on the Hub. Never enter a seed.
   - `NETWORK`: `mainnet`. The Hub only lists mainnet services.
   - `PRICE`: RLUSD per request, between `0.01` and `1`, for example `0.05`.
   - `PRICE_XRP`: XRP per request, for example `0.05`. It does not follow the exchange
     rate, so update it when XRP moves.

   The buyer pays one of the two prices. To accept only one currency, delete the other
   variable in the Vercel project settings after the first deployment.

   Changed a value later? Redeploy so the change takes effect.
3. **Fund the pay-to wallet.** The address must exist on XRPL mainnet, so send it at least
   the base reserve (currently 1 XRP). To receive RLUSD it also needs an RLUSD trust line to
   the issuer `rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De` (this adds 0.2 XRP to the reserve). Most
   wallets add the trust line in a couple of taps. Without it, RLUSD payments fail and only
   XRP payments work.
4. **Check the endpoint.** Open `https://<your-project>.vercel.app/api/text-stats`. You
   should get a `402` JSON response that names your address and both prices. If you get a
   `500` with `invalid_configuration`, the response lists what to fix.
5. **List it on the Hub.** Go to [xrpl-ai.org/join/service](https://xrpl-ai.org/join/service),
   enter the URL from step 4, connect and sign with the **same wallet as `PAY_TO`**, then
   request review.

## Hub checks

The Hub probes your URL with an unpaid `GET` and checks the following.

| Check | How to pass |
| --- | --- |
| HTTPS, public host, reachable | Use the Vercel production URL (`https://<project>.vercel.app/...`) or your own domain. Preview URLs behind Vercel Authentication are not public. |
| Answers `402` | Built in. The `GET` probe needs no input. |
| Valid `PAYMENT-REQUIRED` header | Built in (x402 v2, base64 JSON, one XRPL option per currency). |
| Network is mainnet (`xrpl:0`) | `NETWORK=mainnet`. |
| Pay-to address | `PAY_TO` must be a valid classic address; otherwise every route answers `500 invalid_configuration`. |
| Pay-to equals the connected wallet | Connect and sign on the Hub with the wallet whose address is `PAY_TO`. |
| Price between $0.01 and $1 | `PRICE` is checked at startup. The Hub lists and checks the first option, which is RLUSD when `PRICE` is set. It does not check `PRICE_XRP`. |
| Account funded | Fund `PAY_TO` on mainnet (step 3). |

## Local development

Requires Node.js 22 or newer.

```bash
npm install
cp .env.example .env      # then set PAY_TO (the example uses testnet)
npm run dev               # http://localhost:3000
curl -i "http://localhost:3000/api/text-stats?text=Hello%20world"
```

To try a real payment on testnet, pay in XRP: the [XRP testnet faucet](https://xrpl.org/resources/dev-tools/xrp-faucets)
funds both wallets. Testnet resets can leave RLUSD without any supply there, and then an RLUSD
payment fails with `tecPATH_DRY`.

`npm test` runs the tests and `npm run lint` runs ESLint. CI runs both on every push.

| File | Purpose |
| --- | --- |
| `src/index.js` | Vercel entry point (exports the Express app) |
| `src/dev-server.js` | Local server (`npm run dev`, `npm start`) |
| `src/service.js` | Routes and the x402 payment gate |
| `src/config.js` | Environment variable validation and the price guard |
| `src/textStats.js` | The paid work; replace it with yours |
| `src/invoices.js` | Stateless invoices, so any instance can take the paid retry |
| `src/replayGuard.js` | One payment, one delivery, checked against the XRP Ledger |

## Change the price and the response

- **Price:** set `PRICE` (RLUSD) and `PRICE_XRP` (XRP). No code change needed. Each `402`
  lists RLUSD first, then XRP; a buyer using `x402-xrpl` pays the first option unless its
  `paymentRequirementsSelector` picks another.
- **Response:** edit `src/textStats.js`, or replace the handler in `src/service.js`. Input
  checks (`readTextInput`) run *before* the payment gate, so buyers are never charged for
  a request you will refuse. Keep the route answering an unpaid `GET` with `402`; that is
  what the Hub probes.
- **Path:** change `PAID_PATH` in `src/service.js` and list the new URL on the Hub.

## Environment variables

| Name | Required | Description |
| --- | --- | --- |
| `PAY_TO` | yes | XRPL classic address that receives payments. |
| `NETWORK` | yes | `mainnet` or `testnet`. |
| `PRICE` | one of the two | RLUSD per request, plain decimal, `0.01` to `1`. Leave out to accept XRP only. |
| `PRICE_XRP` | one of the two | XRP per request, plain decimal, up to 6 decimals. Leave out to accept RLUSD only. |
| `FACILITATOR_URL` | no | Defaults to the hosted t54 facilitator for `NETWORK`. |
| `XRPL_RPC_URL` | no | rippled JSON-RPC server for the replay check. Defaults to `https://xrplcluster.com/` (mainnet) or `https://s.altnet.rippletest.net:51234/` (testnet). |
| `PORT` | no | Local port, default `3000`. |

Payments carry XRPL SourceTag `804681468` (t54's registered tag), which the hosted t54
facilitators require. It is set in `src/config.js`.

## How payments stay single-use

The service keeps no database, so it runs on any number of serverless instances.

- **Stateless invoices.** The invoice id in each `402` carries its expiry (10 minutes).
  Whichever instance gets the paid retry rebuilds the quote from its own settings, so the
  buyer pays exactly that quote. The id grants nothing by itself, so it needs no secret.
- **Replay guard.** The hosted facilitator answers a resent payment with the same success,
  so that buyers can recover from a lost response. The service therefore checks the XRP
  Ledger before settling: a signed payment can be applied only once, and if a ledger
  server already knows the transaction, the request is refused before anything is settled
  or delivered. If the ledger cannot be read, the request is refused and nothing is charged.
- **Lost responses.** If an instance never hears back from the facilitator, a retry of the
  same payment on that instance settles again and is delivered once. A retry that reaches
  another instance cannot be told apart from a replay and is refused.
- **Limit.** Two copies of one payment sent at the same moment to two instances are
  serialized by the facilitator (one settles, the other is refused while it runs). A copy
  whose ledger check runs in the instant before the payment reaches the ledger, and whose
  settle call arrives just after, could still be delivered twice.

## License

MIT
