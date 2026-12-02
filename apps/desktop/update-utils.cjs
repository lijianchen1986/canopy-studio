"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { URL } = require("node:url");

const SEMVER_PATTERN =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

function parseVersion(value) {
  const match = SEMVER_PATTERN.exec(String(value).trim());
  if (!match) throw new Error(`Invalid semantic version: ${value}`);
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

function compareVersions(leftValue, rightValue) {
  const left = parseVersion(leftValue);
  const right = parseVersion(rightValue);
  for (const key of ["major", "minor", "patch"]) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1;
  }
  if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0;
  if (left.prerelease.length === 0) return 1;
  if (right.prerelease.length === 0) return -1;
  const length = Math.max(left.prerelease.length, right.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const leftPart = left.prerelease[index];
    const rightPart = right.prerelease[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    if (leftPart === rightPart) continue;
    const leftNumber = /^\d+$/.test(leftPart);
    const rightNumber = /^\d+$/.test(rightPart);
    if (leftNumber && rightNumber) {
      return Number(leftPart) > Number(rightPart) ? 1 : -1;
    }
    if (leftNumber !== rightNumber) return leftNumber ? -1 : 1;
    return leftPart > rightPart ? 1 : -1;
  }
  return 0;
}

function normalizeUpdateBaseUrl(value) {
  const parsed = new URL(String(value).trim());
  const localHttp =
    parsed.protocol === "http:" &&
    (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
  if (parsed.protocol !== "https:" && !localHttp) {
    throw new Error("The update server must use HTTPS.");
  }
  if (!parsed.pathname.endsWith("/")) parsed.pathname += "/";
  return parsed.toString();
}

function isAllowedUpdateUrl(value) {
  try {
    normalizeUpdateBaseUrl(value);
    return true;
  } catch {
    return false;
  }
}

function resolveUpdateUrl(baseUrl, value) {
  return new URL(value, normalizeUpdateBaseUrl(baseUrl)).toString();
}

function validateManifest(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The update manifest must be an object.");
  }
  const manifest = value;
  if (manifest.schemaVersion !== 1) {
    throw new Error("Unsupported update manifest schema.");
  }
  parseVersion(manifest.version);
  if (manifest.minimumVersion) parseVersion(manifest.minimumVersion);
  if (manifest.channel !== "stable" && manifest.channel !== "beta") {
    throw new Error("Unsupported update channel.");
  }
  if (
    typeof manifest.installerUrl !== "string" ||
    manifest.installerUrl.trim().length === 0
  ) {
    throw new Error("The update manifest is missing an installer URL.");
  }
  if (
    typeof manifest.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/i.test(manifest.sha256)
  ) {
    throw new Error("The update manifest has an invalid SHA-256 value.");
  }
  if (
    typeof manifest.releasedAt !== "string" ||
    Number.isNaN(Date.parse(manifest.releasedAt))
  ) {
    throw new Error("The update manifest has an invalid release date.");
  }
  if (manifest.notes != null && typeof manifest.notes !== "string") {
    throw new Error("The update manifest notes must be text.");
  }
  return {
    schemaVersion: 1,
    version: String(manifest.version),
    channel: manifest.channel,
    minimumVersion:
      manifest.minimumVersion == null
        ? null
        : String(manifest.minimumVersion),
    installerUrl: manifest.installerUrl,
    sha256: manifest.sha256.toLowerCase(),
    releasedAt: manifest.releasedAt,
    notes: manifest.notes ?? "",
  };
}

function verifyManifestSignature(manifestBytes, signatureText, publicKey) {
  const signature = Buffer.from(String(signatureText).trim(), "base64");
  if (signature.length === 0) return false;
  return crypto.verify(null, manifestBytes, publicKey, signature);
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function finiteNonNegative(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function normalizeUpdateProgress(value, previousBytesPerSecond) {
  const rawPercent = Number(value?.percent);
  const progress = Number.isFinite(rawPercent)
    ? Math.max(0, Math.min(100, Math.round(rawPercent)))
    : 0;
  const transferredBytes = finiteNonNegative(value?.transferred);
  const totalBytes = finiteNonNegative(value?.total);
  const currentBytesPerSecond = finiteNonNegative(value?.bytesPerSecond);
  const previousSpeed = finiteNonNegative(previousBytesPerSecond);
  const bytesPerSecond =
    currentBytesPerSecond === null
      ? null
      : previousSpeed === null
        ? currentBytesPerSecond
        : previousSpeed * 0.65 + currentBytesPerSecond * 0.35;
  const etaSeconds =
    totalBytes === null ||
    transferredBytes === null ||
    bytesPerSecond === null ||
    bytesPerSecond <= 0
      ? null
      : Math.ceil(Math.max(0, totalBytes - transferredBytes) / bytesPerSecond);
  return {
    progress,
    transferredBytes,
    totalBytes,
    bytesPerSecond,
    etaSeconds,
  };
}

function readPublicKey(filePath) {
  return crypto.createPublicKey(fs.readFileSync(path.resolve(filePath)));
}

module.exports = {
  compareVersions,
  isAllowedUpdateUrl,
  normalizeUpdateProgress,
  normalizeUpdateBaseUrl,
  parseVersion,
  readPublicKey,
  resolveUpdateUrl,
  sha256File,
  validateManifest,
  verifyManifestSignature,
};
