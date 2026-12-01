import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const entryPoint = path.join(rootDirectory, "apps", "agentd", "dist", "index.js");

const child = spawn(process.execPath, [entryPoint], {
  cwd: rootDirectory,
  env: {
    ...process.env,
    CANOPY_STUDIO_HOST: process.env.CANOPY_STUDIO_HOST?.trim() || "0.0.0.0",
  },
  stdio: "inherit",
});

child.once("error", (error) => {
  console.error("Unable to start Canopy Studio:", error);
  process.exitCode = 1;
});

child.once("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exitCode = code ?? 0;
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    if (!child.killed) child.kill(signal);
  });
}
