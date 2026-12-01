import type { FastifyInstance } from "fastify";
import type { EventHub } from "./event-hub";

export function registerWebSocketRoutes(
  app: FastifyInstance,
  hub: EventHub,
): void {
  app.get("/ws", { websocket: true }, (socket) => {
    const remove = hub.addClient(socket);
    socket.on("close", remove);
    socket.on("error", remove);
  });
}
