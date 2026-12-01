// Build and verify signed Canopy Studio update manifests.
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";

const require = createRequire(import.meta.url);
const { validateManifest } = require("../apps/desktop/update-utils.cjs");

function parseArguments(values) {
  const result = new Map();
  for (let index = 0; index < values.length; index += 1) {
    const argument = values[index];
    if (!argument.startsWith("--")) continue;
    const key = argument.slice(2);
    const next = values[index + 1];
    if (!next || next.startsWith("--")) {
      result.set(key, true);
    } else {
      result.set(key, next);
      index += 1;
    }
  }
  return result;
}

function required(argumentsMap, name) {
  const value = argumentsMap.get(name);
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`Missing required argument --${name}.`);
  }
  return value;
}

function sha256(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function signBytes(bytes, privateKeyPath) {
  const privateKey = crypto.createPrivateKey(
    fs.readFileSync(path.resolve(privateKeyPath)),
  );
  return crypto.sign(null, bytes, privateKey).toString("base64");
}

function verifyBytes(bytes, signature, publicKeyPath) {
  const publicKey = crypto.createPublicKey(
    fs.readFileSync(path.resolve(publicKeyPath)),
  );
  return crypto.verify(
    null,
    bytes,
    publicKey,
    Buffer.from(signature.trim(), "base64"),
  );
}

function keygen(argumentsMap) {
  const privatePath = path.resolve(required(argumentsMap, "private-key"));
  const publicPath = path.resolve(required(argumentsMap, "public-key"));
  if (
    (fs.existsSync(privatePath) || fs.existsSync(publicPath)) &&
    !argumentsMap.has("force")
  ) {
    throw new Error("A key file already exists. Pass --force to replace it.");
  }
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  fs.mkdirSync(path.dirname(privatePath), { recursive: true });
  fs.mkdirSync(path.dirname(publicPath), { recursive: true });
  fs.writeFileSync(
    privatePath,
    privateKey.export({ type: "pkcs8", format: "pem" }),
    { mode: 0o600 },
  );
  fs.writeFileSync(
    publicPath,
    publicKey.export({ type: "spki", format: "pem" }),
  );
  console.log(`Private key: ${privatePath}`);
  console.log(`Public key: ${publicPath}`);
}

function sign(argumentsMap) {
  const installerPath = path.resolve(required(argumentsMap, "installer"));
  const privateKeyPath = required(argumentsMap, "private-key");
  const version = required(argumentsMap, "version");
  const channel = argumentsMap.get("channel") ?? "stable";
  const minimumVersion =
    typeof argumentsMap.get("minimum-version") === "string"
      ? argumentsMap.get("minimum-version")
      : undefined;
  const notes =
    typeof argumentsMap.get("notes") === "string"
      ? argumentsMap.get("notes")
      : "";
  const outputDirectory = path.resolve(
    typeof argumentsMap.get("output") === "string"
      ? argumentsMap.get("output")
      : path.dirname(installerPath),
  );
  const manifest = validateManifest({
    schemaVersion: 1,
    version,
    channel,
    ...(minimumVersion ? { minimumVersion } : {}),
    installerUrl: path.basename(installerPath),
    sha256: sha256(installerPath),
    releasedAt: new Date().toISOString(),
    notes,
  });
  const manifestBytes = Buffer.from(
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  const signature = signBytes(manifestBytes, privateKeyPath);
  fs.mkdirSync(outputDirectory, { recursive: true });
  fs.writeFileSync(path.join(outputDirectory, "latest.json"), manifestBytes);
  fs.writeFileSync(
    path.join(outputDirectory, "latest.json.sig"),
    `${signature}\n`,
  );
  console.log(`Manifest: ${path.join(outputDirectory, "latest.json")}`);
  console.log(`Signature: ${path.join(outputDirectory, "latest.json.sig")}`);
  console.log(`SHA-256: ${manifest.sha256}`);
}

function verify(argumentsMap) {
  const manifestPath = path.resolve(required(argumentsMap, "manifest"));
  const signaturePath = path.resolve(required(argumentsMap, "signature"));
  const publicKeyPath = path.resolve(required(argumentsMap, "public-key"));
  const manifestBytes = fs.readFileSync(manifestPath);
  const signature = fs.readFileSync(signaturePath, "utf8");
  if (!verifyBytes(manifestBytes, signature, publicKeyPath)) {
    throw new Error("Manifest signature verification failed.");
  }
  const manifest = JSON.parse(manifestBytes.toString("utf8"));
  const installerPath = path.resolve(
    typeof argumentsMap.get("installer-dir") === "string"
      ? argumentsMap.get("installer-dir")
      : path.dirname(manifestPath),
    manifest.installerUrl,
  );
  if (sha256(installerPath) !== manifest.sha256) {
    throw new Error("Installer SHA-256 verification failed.");
  }
  console.log(`Verified Canopy Studio ${manifest.version}.`);
}

try {
  const [command, ...values] = process.argv.slice(2);
  const argumentsMap = parseArguments(values);
  if (command === "keygen") keygen(argumentsMap);
  else if (command === "sign") sign(argumentsMap);
  else if (command === "verify") verify(argumentsMap);
  else {
    console.error(
      "Usage: node scripts/canopy-studio-update.mjs <keygen|sign|verify> [options]",
    );
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
