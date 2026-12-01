import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src";

describe("Canopy Studio configuration", () => {
  it("uses loopback and a 4310 port by default", () => {
    const config = loadConfig({
      CANOPY_STUDIO_DATA_DIR: path.join("/tmp", "canopy-studio-test"),
    });
    expect(config.host).toBe("127.0.0.1");
    expect(config.port).toBe(4310);
    expect(config.dataDirectory).toContain("canopy-studio-test");
    expect(config.codexYolo).toBe(true);
    expect(config.updateUrl).toBe(
      "https://github.com/lijianchen1986/canopy-studio/releases/latest/download/",
    );
    expect(config.doubaoSpeech.resourceId).toBe(
      "volc.seedasr.sauc.duration",
    );
    expect(config.doubaoSpeech.websocketUrl).toBe(
      "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_nostream",
    );
  });

  it("validates ports and public URLs", () => {
    expect(() => loadConfig({ CANOPY_STUDIO_PORT: "70000" })).toThrow("CANOPY_STUDIO_PORT");
    expect(() =>
      loadConfig({ CANOPY_STUDIO_PUBLIC_URL: "file:///tmp/canopy-studio" }),
    ).toThrow("CANOPY_STUDIO_PUBLIC_URL");
  });

  it("allows Codex yolo mode to be disabled", () => {
    expect(
      loadConfig({ CANOPY_STUDIO_CODEX_YOLO: "false" }).codexYolo,
    ).toBe(false);
  });
});
