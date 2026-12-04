import fs from "node:fs";
import path from "node:path";
import Fastify from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import fastifyWebsocket from "@fastify/websocket";
import type { RuntimeStatus } from "@canopy-studio/contracts";
import type { CanopyStudioConfig } from "@canopy-studio/config";
import { CanopyStudioStore } from "@canopy-studio/storage";
import { CodexManager } from "./services/codex-manager";
import { DoubaoSpeechService } from "./services/speech";
import { createEventRecorder } from "./services/event-recorder";
import { registerRepositoryRoutes } from "./routes/repositories";
import { registerConversationRoutes } from "./routes/conversations";
import { registerAssetRoutes } from "./routes/assets";
import { registerWorktreeRoutes } from "./routes/worktrees";
import { registerTaskRoutes } from "./routes/tasks";
import { registerSystemRoutes } from "./routes/system";
import { registerSpeechRoutes } from "./routes/speech";
import { registerSettingsRoutes } from "./routes/settings";
import { EventHub } from "./ws/event-hub";
import { registerWebSocketRoutes } from "./ws";

export async function buildServer(input: {
  config: CanopyStudioConfig;
  webRoot: string;
  version?: string;
  configFilePath: string;
}) {
  const { config, webRoot } = input;
  const store = new CanopyStudioStore(config.dataDirectory);
  const hub = new EventHub();
  const recordEvent = createEventRecorder(hub);
  const codex = new CodexManager(recordEvent, {
    codexBin: config.codexBin ?? undefined,
    codexYolo: config.codexYolo,
  });
  const speech = new DoubaoSpeechService(config.doubaoSpeech);

  const app = Fastify({
    logger: { level: config.logLevel },
  });

  const allowedOrigins = new Set([
    "http://127.0.0.1:5173",
    "http://localhost:5173",
  ]);
  if (config.publicUrl) allowedOrigins.add(new URL(config.publicUrl).origin);
  await app.register(cors, { origin: [...allowedOrigins] });
  await app.register(fastifyWebsocket);

  if (fs.existsSync(webRoot)) {
    await app.register(fastifyStatic, {
      root: webRoot,
      prefix: "/",
    });
  }

  app.get("/api/health", async (): Promise<RuntimeStatus> => ({
    ok: true,
    version: input.version ?? "0.1.0",
    activeTurnCount: codex.activeTurnCount(),
    codex: {
      available: true,
      authenticated: null,
      message: "Agent runtime starts when the first conversation is created.",
    },
  }));

  if (config.codexYolo) {
    app.log.warn(
      "Codex app-server is running in yolo mode. Agent commands run without sandboxing.",
    );
  }

  registerWebSocketRoutes(app, hub);
  registerRepositoryRoutes(app, { store });
  registerAssetRoutes(app, { registry: codex.assets });
  registerConversationRoutes(app, {
    store,
    codex,
    recordEvent,
    broadcastEvent: (event) => hub.broadcast(event),
  });
  registerTaskRoutes(app, { store, codex });
  registerWorktreeRoutes(app, {
    store,
    codex,
    broadcastEvent: (event) => hub.broadcast(event),
  });
  registerSystemRoutes(app);
  registerSpeechRoutes(app, speech);
  registerSettingsRoutes(app, {
    config: input.config,
    configFilePath: input.configFilePath,
  });

  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith("/api/")) {
      return reply.code(404).send({ message: "Not found." });
    }
    if (fs.existsSync(path.join(webRoot, "index.html"))) {
      return reply.sendFile("index.html");
    }
    return reply.code(404).send({ message: "Canopy Studio web UI is not built." });
  });

  app.addHook("onClose", async () => {
    await codex.stop();
    store.close();
  });

  return app;
}
