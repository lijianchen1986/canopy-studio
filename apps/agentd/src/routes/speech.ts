import type { FastifyInstance } from "fastify";
import type { AliyunSpeechService } from "../services/speech";

export function registerSpeechRoutes(
  app: FastifyInstance,
  speech: AliyunSpeechService,
): void {
  app.get("/api/speech/credentials", async (_request, reply) => {
    if (!speech.isConfigured()) {
      return reply.code(503).send({
        message:
          "Speech recognition is not configured. Configure Aliyun NLS credentials on the Canopy Studio host.",
      });
    }
    try {
      return await speech.credentials();
    } catch (error) {
      app.log.error(error);
      return reply.code(502).send({
        message: "Unable to obtain Aliyun speech credentials.",
      });
    }
  });
}
