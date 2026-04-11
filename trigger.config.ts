import { defineConfig } from "@trigger.dev/sdk";

export default defineConfig({
  project: "postador-automatico-X2gr",
  dirs: ["./trigger"],
  runtime: "node",
  retries: {
    enabledInDev: false,
    default: {
      maxAttempts: 3,
      minTimeoutInMs: 1000,
      maxTimeoutInMs: 10000,
      factor: 2,
      randomize: true,
    },
  },
});
