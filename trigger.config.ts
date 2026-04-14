import { defineConfig } from "@trigger.dev/sdk";
import { ffmpeg } from "@trigger.dev/build/extensions/core";
import { pythonExtension } from "@trigger.dev/python/extension";

export default defineConfig({
  project: "proj_jpkqvjiwjdqcxuclruzn",
  dirs: ["./trigger"],
  runtime: "node",
  maxDuration: 300,
  build: {
    extensions: [
      ffmpeg(),
      pythonExtension({
        requirementsFile: "./requirements.txt",
        scripts: ["./src/python/**/*.py"],
      }),
    ],
  },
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
