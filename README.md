# XRPL x402 Service Starter

A minimal paid API on the XRP Ledger, ready to list on the [XRPL AI Hub](https://xrpl-ai.org).

Requests without payment get an HTTP `402 Payment Required` with x402 v2 payment
requirements for XRPL. After the buyer pays (RLUSD or XRP, settled by the hosted t54
facilitator), the service returns its JSON result. The example endpoint returns text
statistics; replace it with whatever you want to sell.

Built with Express and [`x402-xrpl`](https://www.npmjs.com/package/x402-xrpl), t54's XRPL x402 SDK.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Ft54-labs%2Fxrpl-x402-service-starter&env=PAY_TO,NETWORK,PRICE&envDescription=PAY_TO%3A%20your%20XRPL%20address%20%28r...%29.%20NETWORK%3A%20mainnet%20or%20testnet.%20PRICE%3A%20RLUSD%20per%20request%2C%200.01%20to%201.&envLink=https%3A%2F%2Fgithub.com%2Ft54-labs%2Fxrpl-x402-service-starter%23environment-variables&project-name=xrpl-x402-service&repository-name=xrpl-x402-service)

## From zero to "in review"

1. **Deploy.** Click the button above. Vercel copies this repository to your GitHub account
   and deploys it.
2. **Set the environment.** The button asks for three values:
   - `PAY_TO`: the XRPL address (`r...`) that receives payments. Use a wallet you can sign
     with on the Hub. Never enter a seed.
   - `NETWORK`: `mainnet`. The Hub only lists mainnet services.
   - `PRICE`: RLUSD per request, between `0.01` and `1`, for example `0.05`.

   Changed a value later? Redeploy so the change takes effect.
3. **Fund the pay-to wallet.** The address must exist on XRPL mainnet, so send it at least
   the base reserve (currently 1 XRP). To receive RLUSD it also needs an RLUSD trust line to
   the issuer `rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De` (this adds 0.2 XRP to the reserve). Most
   wallets add the trust line in a couple of taps.
4. **Check the endpoint.** Open `https://<your-project>.vercel.app/api/text-stats`. You
   should get a `402` JSON response that names your address and price. If you get a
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
| Valid `PAYMENT-REQUIRED` header | Built in (x402 v2, base64 JSON, one XRPL option). |
| Network is mainnet (`xrpl:0`) | `NETWORK=mainnet`. |
| Pay-to address | `PAY_TO` must be a valid classic address; otherwise every route answers `500 invalid_configuration`. |
| Pay-to equals the connected wallet | Connect and sign on the Hub with the wallet whose address is `PAY_TO`. |
| Price between $0.01 and $1 | Checked for RLUSD at startup. XRP prices are not checked by the Hub. |
| Account funded | Fund `PAY_TO` on mainnet (step 3). |

## Local development

Requires Node.js 22 or newer.

```bash
npm install
cp .env.example .env      # then set PAY_TO (the example uses testnet)
npm run dev               # http://localhost:3000
curl -i "http://localhost:3000/api/text-stats?text=Hello%20world"
```

`npm test` runs the tests and `npm run lint` runs ESLint. CI runs both on every push.

| File | Purpose |
| --- | --- |
| `src/index.js` | Vercel entry point (exports the Express app) |
| `src/dev-server.js` | Local server (`npm run dev`, `npm start`) |
| `src/service.js` | Routes and the x402 payment gate |
| `src/config.js` | Environment variable validation and the price guard |
| `src/textStats.js` | The paid work; replace it with yours |
| `src/invoiceStore.js` | Optional Redis invoice store |

## Change the price and the response

- **Price:** set `PRICE` (and `ASSET` for XRP). No code change needed.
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
| `PRICE` | yes | Price per request in `ASSET` units, plain decimal, up to 6 decimals. RLUSD: `0.01` to `1`. |
| `ASSET` | no | `RLUSD` (default) or `XRP`. |
| `FACILITATOR_URL` | no | Defaults to the hosted t54 facilitator for `NETWORK`. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | no | Redis REST store for invoices (see below). `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` also work. |
| `PORT` | no | Local port, default `3000`. |

Payments carry XRPL SourceTag `804681468` (t54's registered tag), which the hosted t54
facilitators require. It is set in `src/config.js`.

## Production notes

Each `402` issues an invoice that the paid retry must find again. By default invoices live
in memory, which works for a single long-running server. On Vercel a paid retry can reach
a different instance and be refused with `unknown_invoice_id` (the buyer is not charged,
but the call fails). For real traffic, add Redis from the Vercel Marketplace (Upstash);
it sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`, and the service picks them up on the
next deploy.

## License

MIT
