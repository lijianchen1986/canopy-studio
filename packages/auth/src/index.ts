import {
  createHash,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";

const pairingAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export type CanopyStudioScope =
  | "workspace:read"
  | "conversation:write"
  | "approval:respond"
  | "settings:write";

export interface DevicePrincipal {
  deviceId: string;
  scopes: CanopyStudioScope[];
}

export function generatePairingCode(length = 8): string {
  if (!Number.isInteger(length) || length < 6 || length > 32) {
    throw new Error("Pairing code length must be between 6 and 32.");
  }
  let code = "";
  for (let index = 0; index < length; index += 1) {
    code += pairingAlphabet[randomInt(pairingAlphabet.length)];
  }
  return code;
}

export function normalizePairingCode(value: string): string {
  return value.toUpperCase().replace(/[\s-]/g, "");
}

export function createDeviceToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashDeviceToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function deviceTokenMatches(token: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashDeviceToken(token), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function hasScope(
  principal: DevicePrincipal,
  scope: CanopyStudioScope,
): boolean {
  return principal.scopes.includes(scope);
}

export const defaultDeviceScopes: CanopyStudioScope[] = [
  "workspace:read",
  "conversation:write",
  "approval:respond",
];
