import path from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  updateSettingsInputSchema,
  type SettingsSnapshot,
  type SettingsUpdateResult,
} from "@canopy-studio/contracts";
import {
  readEnvFile,
  updateEnvFile,
  type CanopyStudioConfig,
} from "@canopy-studio/config";
import { resolveCodexLaunch } from "@canopy-studio/codex-client";

function isLoopback(request: FastifyRequest): boolean {
  const address = request.ip.replace(/^::ffff:/, "");
  return address === "127.0.0.1" || address === "::1";
}

function validateUrl(
  value: string | undefined,
  label: string,
  protocols: string[],
): void {
  if (!value?.trim()) return;
  const parsed = new URL(value.trim());
  if (!protocols.includes(parsed.protocol)) {
    throw new Error(`${label} must use ${protocols.join(" or ")}.`);
  }
}

export function registerSettingsRoutes(
  app: FastifyInstance,
  deps: {
    config: CanopyStudioConfig;
    configFilePath: string;
  },
): void {
  const { config } = deps;
  const configFilePath = path.resolve(deps.configFilePath);
  const managedByDesktop = process.env.CANOPY_STUDIO_MANAGED === "true";

  const snapshot = (): SettingsSnapshot => {
    const values = readEnvFile(configFilePath);
    const codexBin = values.CANOPY_STUDIO_CODEX_BIN ?? config.codexBin ?? "";
    return {
      configFilePath,
      managedByDesktop,
      runtime: {
        host: values.CANOPY_STUDIO_HOST ?? config.host,
        port: Number(values.CANOPY_STUDIO_PORT ?? config.port),
        dataDirectory: values.CANOPY_STUDIO_DATA_DIR ?? config.dataDirectory,
        webRoot: values.CANOPY_STUDIO_WEB_ROOT ?? config.webRoot ?? "",
        codexBin,
        codexPath: resolveCodexLaunch(codexBin || undefined).executablePath,
        codexYolo:
          values.CANOPY_STUDIO_CODEX_YOLO === undefined
            ? config.codexYolo
            : ["1", "true", "yes", "on"].includes(
                values.CANOPY_STUDIO_CODEX_YOLO.toLowerCase(),
              ),
        publicUrl: values.CANOPY_STUDIO_PUBLIC_URL ?? config.publicUrl ?? "",
        updateUrl:
          process.env.CANOPY_STUDIO_UPDATE_URL?.trim() ||
          values.CANOPY_STUDIO_UPDATE_URL ||
          config.updateUrl,
        logLevel: values.LOG_LEVEL ?? config.logLevel,
      },
      doubao: {
        configured: Boolean(
          values.CANOPY_STUDIO_DOUBAO_API_KEY ?? config.doubaoSpeech.apiKey,
        ),
      },
    };
  };

  app.get("/api/settings", async (request, reply) => {
    if (!isLoopback(request)) {
      return reply.code(403).send({
        message: "Configuration can only be changed from the Canopy Studio host.",
      });
    }
    return snapshot();
  });

  app.put<{ Body: unknown }>("/api/settings", async (request, reply) => {
    if (!isLoopback(request)) {
      return reply.code(403).send({
        message: "Configuration can only be changed from the Canopy Studio host.",
      });
    }
    try {
      const input = updateSettingsInputSchema.parse(request.body);
      validateUrl(input.runtime?.publicUrl, "CANOPY_STUDIO_PUBLIC_URL", [
        "http:",
        "https:",
      ]);
      validateUrl(input.runtime?.updateUrl, "CANOPY_STUDIO_UPDATE_URL", ["https:"]);
      const updates: Record<string, string | undefined> = {
        CANOPY_STUDIO_HOST: input.runtime?.host,
        CANOPY_STUDIO_PORT:
          input.runtime?.port === undefined
            ? undefined
            : String(input.runtime.port),
        CANOPY_STUDIO_DATA_DIR: input.runtime?.dataDirectory,
        CANOPY_STUDIO_WEB_ROOT: input.runtime?.webRoot,
        CANOPY_STUDIO_CODEX_BIN: input.runtime?.codexBin,
        CANOPY_STUDIO_CODEX_YOLO:
          input.runtime?.codexYolo === undefined
            ? undefined
            : String(input.runtime.codexYolo),
        CANOPY_STUDIO_PUBLIC_URL: input.runtime?.publicUrl,
        CANOPY_STUDIO_UPDATE_URL: input.runtime?.updateUrl,
        LOG_LEVEL: input.runtime?.logLevel,
        CANOPY_STUDIO_DOUBAO_API_KEY: input.secrets?.doubaoApiKey,
      };
      for (const secret of input.clearSecrets ?? []) {
        const key = {
          doubaoApiKey: "CANOPY_STUDIO_DOUBAO_API_KEY",
        }[secret];
        updates[key] = "";
      }
      updateEnvFile(configFilePath, updates);
      return {
        saved: true,
        restartRequired: true,
        configFilePath,
      } satisfies SettingsUpdateResult;
    } catch (error) {
      return reply.code(400).send({
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });
}
