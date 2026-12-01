import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  normalizeUpdateBaseUrl,
  validateManifest,
} = require("../apps/desktop/update-utils.cjs");

function parseArguments(values) {
  const result = new Map();
  for (let index = 0; index < values.length; index += 1) {
    const argument = values[index];
    if (!argument.startsWith("--")) continue;
    result.set(argument.slice(2), values[index + 1]);
    index += 1;
  }
  return result;
}

function required(argumentsMap, name) {
  const value = argumentsMap.get(name);
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Missing required argument --${name}.`);
  }
  return path.resolve(value);
}

const argumentsMap = parseArguments(process.argv.slice(2));
const installerPath = required(argumentsMap, "installer");
const privateKeyPath = required(argumentsMap, "private-key");
const appPath = required(argumentsMap, "app");
const tempDirectory = fs.mkdtempSync(
  path.join(os.tmpdir(), "canopy-studio-update-smoke-"),
);
const version = "0.1.1";
const installerName = `Canopy-Studio-${version}-win-x64.exe`;
const feedInstallerPath = path.join(tempDirectory, installerName);
fs.copyFileSync(installerPath, feedInstallerPath);

const installerBytes = fs.readFileSync(feedInstallerPath);
const sha256 = crypto.createHash("sha256").update(installerBytes).digest("hex");
const sha512 = crypto
  .createHash("sha512")
  .update(installerBytes)
  .digest("base64");
const manifest = validateManifest({
  schemaVersion: 1,
  version,
  channel: "stable",
  minimumVersion: "0.1.0",
  installerUrl: installerName,
  sha256,
  releasedAt: new Date().toISOString(),
  notes: "Local update smoke test",
});
const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
const privateKey = crypto.createPrivateKey(
  fs.readFileSync(path.resolve(privateKeyPath)),
);
const signature = crypto.sign(null, manifestBytes, privateKey);
fs.writeFileSync(path.join(tempDirectory, "latest.json"), manifestBytes);
fs.writeFileSync(
  path.join(tempDirectory, "latest.json.sig"),
  `${signature.toString("base64")}\n`,
);
fs.writeFileSync(
  path.join(tempDirectory, "latest.yml"),
  [
    `version: ${version}`,
    "files:",
    `  - url: ${installerName}`,
    `    sha512: ${sha512}`,
    `    size: ${installerBytes.length}`,
    `path: ${installerName}`,
    `sha512: ${sha512}`,
    `releaseDate: '${manifest.releasedAt}'`,
    "",
  ].join("\n"),
);

const server = http.createServer((request, response) => {
  const fileName = path.basename(
    new URL(request.url || "/", "http://127.0.0.1").pathname,
  );
  const filePath = path.join(tempDirectory, fileName);
  if (!filePath.startsWith(tempDirectory) || !fs.existsSync(filePath)) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200);
  fs.createReadStream(filePath).pipe(response);
});

await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(0, "127.0.0.1", resolve);
});

const address = server.address();
if (!address || typeof address === "string") {
  throw new Error("Unable to start local update server.");
}
const updateUrl = normalizeUpdateBaseUrl(
  `http://127.0.0.1:${address.port}/stable/`,
);
const logPath = path.join(process.env.LOCALAPPDATA, "Canopy Studio", "logs", "desktop.log");
const initialLogSize = fs.existsSync(logPath) ? fs.statSync(logPath).size : 0;
const child = spawn(appPath, [], {
  env: {
    ...process.env,
    CANOPY_STUDIO_HEADLESS: "1",
    CANOPY_STUDIO_UPDATE_URL: updateUrl,
    CANOPY_STUDIO_UPDATE_INITIAL_DELAY_MS: "500",
  },
  stdio: "ignore",
  windowsHide: true,
});

let succeeded = false;
let combinedLog = "";
try {
  const deadline = Date.now() + 40_000;
  while (Date.now() < deadline) {
    if (fs.existsSync(logPath)) {
      const contents = fs.readFileSync(logPath);
      combinedLog = contents.subarray(initialLogSize).toString("utf8");
      if (
        combinedLog.includes(`update state=downloaded version=${version}`) &&
        combinedLog.includes(`update ready version=${version}`)
      ) {
        succeeded = true;
        break;
      }
      if (combinedLog.includes("update state=error")) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!succeeded) {
    throw new Error(`Update smoke test did not reach ready state.\n${combinedLog}`);
  }
  console.log(`Verified signed update feed for Canopy Studio ${version}.`);
} finally {
  spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
    stdio: "ignore",
    windowsHide: true,
  });
  server.close();
  fs.rmSync(tempDirectory, { recursive: true, force: true });
}
