import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readEnvFile, updateEnvFile } from "../src";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("environment file helpers", () => {
  it("reads quoted values and preserves comments and unknown keys", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "canopy-studio-env-"));
    directories.push(directory);
    const envPath = path.join(directory, "canopy-studio.env");
    fs.writeFileSync(
      envPath,
      [
        "# Canopy Studio configuration",
        "CANOPY_STUDIO_HOST=127.0.0.1",
        'CANOPY_STUDIO_CODEX_BIN="C:\\Program Files\\Codex\\codex.exe"',
        "CUSTOM_VALUE=keep-me",
        "",
      ].join("\n"),
    );

    expect(readEnvFile(envPath)).toEqual({
      CANOPY_STUDIO_HOST: "127.0.0.1",
      CANOPY_STUDIO_CODEX_BIN: "C:\\Program Files\\Codex\\codex.exe",
      CUSTOM_VALUE: "keep-me",
    });

    updateEnvFile(envPath, {
      CANOPY_STUDIO_HOST: "0.0.0.0",
      CANOPY_STUDIO_ALIYUN_APP_KEY: "key with spaces",
    });
    expect(readEnvFile(envPath)).toEqual({
      CANOPY_STUDIO_HOST: "0.0.0.0",
      CANOPY_STUDIO_CODEX_BIN: "C:\\Program Files\\Codex\\codex.exe",
      CUSTOM_VALUE: "keep-me",
      CANOPY_STUDIO_ALIYUN_APP_KEY: "key with spaces",
    });
    expect(fs.readFileSync(envPath, "utf8")).toContain(
      "# Canopy Studio configuration",
    );
  });

  it("clears a value without removing its key", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "canopy-studio-env-"));
    directories.push(directory);
    const envPath = path.join(directory, "canopy-studio.env");
    fs.writeFileSync(envPath, "CANOPY_STUDIO_ALIYUN_APP_KEY=secret\n");

    updateEnvFile(envPath, { CANOPY_STUDIO_ALIYUN_APP_KEY: "" });
    expect(readEnvFile(envPath).CANOPY_STUDIO_ALIYUN_APP_KEY).toBe("");
  });
});
