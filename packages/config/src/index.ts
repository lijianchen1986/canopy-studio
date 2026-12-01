import os from "node:os";
import path from "node:path";

export { readEnvFile, updateEnvFile } from "./env-file";

export const DEFAULT_UPDATE_URL =
  "https://github.com/lijianchen1986/canopy-studio/releases/latest/download/";

export interface CanopyStudioConfig {
  host: string;
  port: number;
  dataDirectory: string;
  webRoot: string | null;
  codexBin: string | null;
  codexYolo: boolean;
  publicUrl: string | null;
  updateUrl: string;
  logLevel: string;
  doubaoSpeech: {
    apiKey: string | null;
    resourceId: string;
    websocketUrl: string;
  };
}

function optionalPath(value: string | undefined): string | null {
  return value?.trim() ? path.resolve(value.trim()) : null;
}

function parsePort(value: string | undefined): number {
  const port = Number(value ?? "4310");
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("CANOPY_STUDIO_PORT must be an integer between 1 and 65535.");
  }
  return port;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || !value.trim()) return fallback;
  if (["1", "true", "yes", "on"].includes(value.trim().toLowerCase())) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(value.trim().toLowerCase())) {
    return false;
  }
  throw new Error("CANOPY_STUDIO_CODEX_YOLO must be true or false.");
}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
): CanopyStudioConfig {
  const dataDirectory = path.resolve(
    env.CANOPY_STUDIO_DATA_DIR?.trim() || path.join(os.homedir(), ".canopy-studio"),
  );
  const publicUrl = env.CANOPY_STUDIO_PUBLIC_URL?.trim() || null;
  if (publicUrl) {
    const parsed = new URL(publicUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("CANOPY_STUDIO_PUBLIC_URL must use http:// or https://.");
    }
  }

  return {
    host: env.CANOPY_STUDIO_HOST?.trim() || "127.0.0.1",
    port: parsePort(env.CANOPY_STUDIO_PORT),
    dataDirectory,
    webRoot: optionalPath(env.CANOPY_STUDIO_WEB_ROOT),
    codexBin: optionalPath(env.CANOPY_STUDIO_CODEX_BIN),
    codexYolo: parseBoolean(env.CANOPY_STUDIO_CODEX_YOLO, true),
    publicUrl,
    updateUrl:
      env.CANOPY_STUDIO_UPDATE_URL?.trim() || DEFAULT_UPDATE_URL,
    logLevel: env.LOG_LEVEL?.trim() || "info",
    doubaoSpeech: {
      apiKey: env.CANOPY_STUDIO_DOUBAO_API_KEY?.trim() || null,
      resourceId:
        env.CANOPY_STUDIO_DOUBAO_RESOURCE_ID?.trim() ||
        "volc.seedasr.sauc.duration",
      websocketUrl:
        env.CANOPY_STUDIO_DOUBAO_ASR_WS_URL?.trim() ||
        "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_nostream",
    },
  };
}
