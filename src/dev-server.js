// Local and long-running server entry point: `npm run dev` or `npm start`.
import { createApp, PAID_PATH } from "./service.js";
import { ConfigError, loadConfig } from "./config.js";

let config;
try {
  config = loadConfig(process.env);
} catch (err) {
  if (!(err instanceof ConfigError)) throw err;
  console.error(err.message);
  console.error("\nCopy .env.example to .env and fill it in.");
  process.exit(1);
}

const port = Number(process.env.PORT) || 3000;
createApp({ config }).listen(port, () => {
  console.log(`Listening on http://localhost:${port}`);
  console.log(`Paid endpoint: http://localhost:${port}${PAID_PATH}`);
  const price = config.options.map((o) => `${o.price} ${o.asset}`).join(" or ");
  console.log(`Price: ${price} on ${config.network} (${config.caip2}), pay to ${config.payTo}`);
});
