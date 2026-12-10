// Vercel entry point. Vercel detects this Express app and runs it as a function.
import { createApp, createMisconfiguredApp } from "./service.js";
import { ConfigError, loadConfig } from "./config.js";

function build() {
  try {
    const config = loadConfig(process.env);
    if (config.invoiceStore.kind === "memory") {
      console.warn(
        "Invoice store: in-memory. A paid retry that reaches another serverless instance is refused " +
          "with unknown_invoice_id. Add Redis (KV_REST_API_URL / KV_REST_API_TOKEN) for production traffic.",
      );
    }
    return createApp({ config });
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    console.error(err.message);
    return createMisconfiguredApp(err.problems);
  }
}

export default build();
