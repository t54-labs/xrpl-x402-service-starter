// Vercel entry point. Vercel runs this file as a function only if it imports express itself;
// without the next line the build succeeds, but every URL answers 404.
import "express";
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
