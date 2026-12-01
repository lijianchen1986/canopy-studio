import { EventEmitter } from "node:events";
import type { WebSocket } from "ws";

export class EventHub {
  private readonly emitter = new EventEmitter();
  private readonly clients = new Set<WebSocket>();

  addClient(client: WebSocket): () => void {
    this.clients.add(client);
    return () => this.clients.delete(client);
  }

  broadcast(event: unknown): void {
    const data = JSON.stringify(event);
    for (const client of this.clients) {
      if (client.readyState === client.OPEN) {
        client.send(data);
      }
    }
    this.emitter.emit("event", event);
  }

  onEvent(listener: (event: unknown) => void): () => void {
    this.emitter.on("event", listener);
    return () => this.emitter.off("event", listener);
  }
}
