import { describe, expect, it } from "vitest";
import {
  createDeviceToken,
  defaultDeviceScopes,
  deviceTokenMatches,
  generatePairingCode,
  hashDeviceToken,
  hasScope,
  normalizePairingCode,
} from "../src";

describe("Canopy Studio auth primitives", () => {
  it("generates and normalizes pairing codes", () => {
    const code = generatePairingCode();
    expect(code).toHaveLength(8);
    expect(normalizePairingCode(`${code.slice(0, 4)}-${code.slice(4)}`)).toBe(code);
  });

  it("hashes device tokens and checks scopes", () => {
    const token = createDeviceToken();
    const hash = hashDeviceToken(token);
    expect(deviceTokenMatches(token, hash)).toBe(true);
    expect(deviceTokenMatches(`${token}x`, hash)).toBe(false);
    expect(
      hasScope(
        { deviceId: "device-1", scopes: defaultDeviceScopes },
        "conversation:write",
      ),
    ).toBe(true);
    expect(
      hasScope(
        { deviceId: "device-1", scopes: defaultDeviceScopes },
        "settings:write",
      ),
    ).toBe(false);
  });
});
