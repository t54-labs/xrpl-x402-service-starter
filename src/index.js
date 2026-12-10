// Vercel entry point. Vercel detects this Express app and runs it as a function.
import { createApp, createMisconfiguredApp } from "./service.js";
import { ConfigError, loadConfig } from "./config.js";

function build() {
  try {
    const config = loadConfig(process.env);
    return createApp({ config });
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    console.error(err.message);
    return createMisconfiguredApp(err.problems);
  }
}

export default build();
