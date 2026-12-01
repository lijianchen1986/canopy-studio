import type { FastifyInstance } from "fastify";
import type { DoubaoSpeechService } from "../services/speech";

export function registerSpeechRoutes(
  app: FastifyInstance,
  speech: DoubaoSpeechService,
): void {
  app.get("/api/speech/status", async (_request, reply) => {
    if (!speech.isConfigured()) {
      return reply.code(503).send({
        message:
          "Speech recognition is not configured. Configure a Doubao API Key on the Canopy Studio host.",
      });
    }
    return speech.session();
  });

  app.get("/api/speech/ws", { websocket: true }, (socket) => {
    speech.openSession(socket);
  });
}
