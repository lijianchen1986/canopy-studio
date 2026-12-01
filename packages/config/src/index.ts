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
  aliyunSpeech: {
    appKey: string | null;
    accessKeyId: string | null;
    accessKeySecret: string | null;
    region: string;
    gatewayUrl: string;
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
    aliyunSpeech: {
      appKey: env.CANOPY_STUDIO_ALIYUN_APP_KEY?.trim() || null,
      accessKeyId: env.CANOPY_STUDIO_ALIYUN_ACCESS_KEY_ID?.trim() || null,
      accessKeySecret:
        env.CANOPY_STUDIO_ALIYUN_ACCESS_KEY_SECRET?.trim() || null,
      region: env.CANOPY_STUDIO_ALIYUN_NLS_REGION?.trim() || "cn-shanghai",
      gatewayUrl:
        env.CANOPY_STUDIO_ALIYUN_NLS_GATEWAY?.trim() ||
        `wss://nls-gateway-${env.CANOPY_STUDIO_ALIYUN_NLS_REGION?.trim() || "cn-shanghai"}.aliyuncs.com/ws/v1`,
    },
  };
}
