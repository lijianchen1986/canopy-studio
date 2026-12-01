import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { loadConfig } from "@canopy-studio/config";
import { buildServer } from "./app";

const sourceDirectory = path.dirname(fileURLToPath(import.meta.url));
const envPath = [
  process.env.CANOPY_STUDIO_CONFIG_FILE?.trim(),
  path.resolve(process.cwd(), ".env"),
  path.resolve(sourceDirectory, "../../../.env"),
].find((candidate) => candidate && fs.existsSync(candidate));
if (envPath) process.loadEnvFile(envPath);

const config = loadConfig();
const defaultWebRoot = path.resolve(sourceDirectory, "../../web/dist");
const webRoot = config.webRoot ?? defaultWebRoot;
const version = process.env.CANOPY_STUDIO_APP_VERSION?.trim() || "0.1.0";

const app = await buildServer({
  config,
  webRoot,
  version,
  configFilePath: envPath ?? path.resolve(process.cwd(), ".env"),
});

function listeningUrls(host: string, port: number): string[] {
  if (host !== "0.0.0.0" && host !== "::") {
    return [`http://${host}:${port}`];
  }

  const addresses = Object.values(os.networkInterfaces())
    .flat()
    .filter(
      (address): address is os.NetworkInterfaceInfo =>
        address !== undefined &&
        address.family === "IPv4" &&
        !address.internal,
    )
    .map((address) => `http://${address.address}:${port}`);

  return [`http://127.0.0.1:${port}`, ...addresses];
}

try {
  await app.listen({ host: config.host, port: config.port });
  for (const url of listeningUrls(config.host, config.port)) {
    app.log.info(`Canopy Studio agentd listening at ${url}`);
  }
  if (config.host === "0.0.0.0" || config.host === "::") {
    app.log.warn(
      "Canopy Studio is reachable from the local network. Only use LAN mode on a trusted network.",
    );
  }
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
}

const shutdown = async () => {
  await app.close();
  process.exit(0);
};

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
