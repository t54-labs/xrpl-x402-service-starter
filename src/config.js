import { isValidClassicAddress } from "ripple-address-codec";

/** t54's registered XRPL SourceTag. The hosted t54 facilitators require a quoted tag. */
export const T54_SOURCE_TAG = 804681468;

/** RLUSD price range the XRPL AI Hub accepts for a listing, in USD. */
export const HUB_MIN_PRICE_USD = "0.01";
export const HUB_MAX_PRICE_USD = "1";

const RLUSD_CURRENCY_HEX = "524C555344000000000000000000000000000000";

export const NETWORKS = {
  mainnet: {
    caip2: "xrpl:0",
    facilitatorUrl: "https://xrpl-facilitator-mainnet.t54.ai",
    rlusdIssuer: "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De",
  },
  testnet: {
    caip2: "xrpl:1",
    facilitatorUrl: "https://xrpl-facilitator-testnet.t54.ai",
    rlusdIssuer: "rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV",
  },
};

export class ConfigError extends Error {
  constructor(problems) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

const MICRO = 1_000_000n;
const MIN_RLUSD_MICRO = 10_000n; // 0.01
const MAX_RLUSD_MICRO = 1_000_000n; // 1

/**
 * Parses a decimal price such as "0.05" into integer millionths, so the range
 * checks never depend on floating point. Returns null when the string is not a
 * plain decimal with at most 6 fraction digits.
 */
export function parsePriceMicro(value) {
  const match = /^(\d{1,9})(?:\.(\d{1,6}))?$/.exec(value);
  if (!match) return null;
  return BigInt(match[1]) * MICRO + BigInt((match[2] ?? "").padEnd(6, "0"));
}

function formatMicro(micro) {
  const whole = micro / MICRO;
  const fraction = (micro % MICRO).toString().padStart(6, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

/**
 * Checks a price against the Hub's rules. RLUSD must be between $0.01 and $1.
 * XRP has no USD rate here (the Hub does not check it either), so it only has
 * to be at least one drop.
 */
export function checkPrice(price, asset) {
  const micro = parsePriceMicro(price);
  if (micro === null) {
    return { error: `PRICE must be a plain decimal with at most 6 decimals, like "0.05" (got "${price}")` };
  }
  if (asset === "RLUSD" && (micro < MIN_RLUSD_MICRO || micro > MAX_RLUSD_MICRO)) {
    return {
      error: `PRICE must be between ${HUB_MIN_PRICE_USD} and ${HUB_MAX_PRICE_USD} RLUSD to pass the XRPL AI Hub price check (got "${price}")`,
    };
  }
  if (micro <= 0n) {
    return { error: `PRICE must be greater than 0 (got "${price}")` };
  }
  return { micro, display: formatMicro(micro) };
}

function readUrl(raw, name, problems) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    problems.push(`${name} is not a valid URL (got "${raw}")`);
    return null;
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    problems.push(`${name} must use https:// (http:// is allowed only for localhost)`);
    return null;
  }
  return url.toString().replace(/\/+$/, "");
}

function readInvoiceStore(env, problems) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (!url && !token) return { kind: "memory" };
  if (!url || !token) {
    problems.push("Set both KV_REST_API_URL and KV_REST_API_TOKEN (or both UPSTASH_REDIS_REST_*), or neither");
    return null;
  }
  const restUrl = readUrl(url, "KV_REST_API_URL", problems);
  return restUrl ? { kind: "redis", url: restUrl, token } : null;
}

/**
 * Reads and validates the service configuration from environment variables.
 * Throws a ConfigError that lists every problem at once.
 */
export function loadConfig(env = process.env) {
  const problems = [];
  const value = (name) => (typeof env[name] === "string" ? env[name].trim() : "");

  const payTo = value("PAY_TO");
  if (!payTo) {
    problems.push("PAY_TO is required: the XRPL classic address (r...) that receives payments");
  } else if (/^s[1-9A-HJ-NP-Za-km-z]{20,}$/.test(payTo)) {
    problems.push("PAY_TO looks like a secret seed. Use the wallet's public address (r...) and never put a seed in this service");
  } else if (!isValidClassicAddress(payTo)) {
    problems.push(`PAY_TO is not a valid XRPL classic address (got "${payTo}")`);
  }

  const networkName = value("NETWORK").toLowerCase();
  const network = NETWORKS[networkName];
  if (!networkName) {
    problems.push('NETWORK is required: "mainnet" (needed for the XRPL AI Hub) or "testnet"');
  } else if (!network) {
    problems.push(`NETWORK must be "mainnet" or "testnet" (got "${value("NETWORK")}")`);
  }

  const asset = (value("ASSET") || "RLUSD").toUpperCase();
  if (asset !== "RLUSD" && asset !== "XRP") {
    problems.push(`ASSET must be "RLUSD" or "XRP" (got "${value("ASSET")}")`);
  }

  const rawPrice = value("PRICE");
  let price = null;
  if (!rawPrice) {
    problems.push(`PRICE is required: the price per request in ${asset}, like "0.05"`);
  } else if (asset === "RLUSD" || asset === "XRP") {
    const checked = checkPrice(rawPrice, asset);
    if (checked.error) problems.push(checked.error);
    else price = checked;
  }

  let facilitatorUrl = network?.facilitatorUrl ?? null;
  if (value("FACILITATOR_URL")) {
    facilitatorUrl = readUrl(value("FACILITATOR_URL"), "FACILITATOR_URL", problems);
  }

  const invoiceStore = readInvoiceStore(env, problems);

  if (problems.length > 0) throw new ConfigError(problems);

  const isXrp = asset === "XRP";
  return Object.freeze({
    payTo,
    network: networkName,
    caip2: network.caip2,
    asset,
    price: price.display,
    // What the SDK quotes: XRP in drops, RLUSD as the XRPL value string.
    amount: isXrp ? price.micro.toString() : price.display,
    assetCode: isXrp ? "XRP" : RLUSD_CURRENCY_HEX,
    issuer: isXrp ? undefined : network.rlusdIssuer,
    facilitatorUrl,
    sourceTag: T54_SOURCE_TAG,
    invoiceStore,
  });
}
