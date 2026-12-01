import { gzipSync } from "node:zlib";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import { afterEach, describe, expect, it } from "vitest";
import { DoubaoSpeechService } from "../src/services/speech";

function responseFrame(payload: unknown, isLast: boolean): Buffer {
  const compressed = gzipSync(Buffer.from(JSON.stringify(payload), "utf8"));
  const header = Buffer.from([
    0x11,
    isLast ? 0x93 : 0x91,
    0x11,
    0x00,
  ]);
  const sequence = Buffer.alloc(4);
  sequence.writeInt32BE(1);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(compressed.length);
  return Buffer.concat([header, sequence, size, compressed]);
}

function waitForMessage(
  socket: WebSocket,
): Promise<{ data: RawData; isBinary: boolean }> {
  return new Promise((resolve) => {
    socket.once("message", (data, isBinary) => resolve({ data, isBinary }));
  });
}

const servers: WebSocketServer[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => server.close(() => resolve())),
    ),
  );
});

describe("Doubao speech WebSocket proxy", () => {
  it("authenticates upstream and returns one final transcription", async () => {
    const auth: {
      apiKey?: string;
      resourceId?: string;
      requestId?: string;
    } = {};
    const upstream = new WebSocketServer({ port: 0 });
    servers.push(upstream);
    let requestCount = 0;
    let finalAudioSequence = 0;
    upstream.on("connection", (socket, request) => {
      auth.apiKey = request.headers["x-api-key"] as string | undefined;
      auth.resourceId = request.headers["x-api-resource-id"] as
        | string
        | undefined;
      auth.requestId = request.headers["x-api-request-id"] as
        | string
        | undefined;
      socket.on("message", (data) => {
        const frame = Buffer.from(data as Buffer);
        requestCount += 1;
        if (requestCount === 1) {
          socket.send(responseFrame({}, false));
          return;
        }
        if ((frame[1]! & 0b0010) !== 0) {
          finalAudioSequence = frame.readInt32BE(4);
          socket.send(
            responseFrame(
              { result: { text: "豆包语音转写成功" } },
              true,
            ),
          );
        }
      });
    });
    await new Promise<void>((resolve) => upstream.once("listening", resolve));
    const upstreamAddress = upstream.address();
    if (typeof upstreamAddress === "string") {
      throw new Error("Unexpected upstream address.");
    }

    const speech = new DoubaoSpeechService({
      apiKey: "test-api-key",
      resourceId: "volc.seedasr.sauc.duration",
      websocketUrl: `ws://127.0.0.1:${upstreamAddress.port}`,
    });
    const proxy = new WebSocketServer({ port: 0, path: "/api/speech/ws" });
    servers.push(proxy);
    proxy.on("connection", (socket) => speech.openSession(socket));
    await new Promise<void>((resolve) => proxy.once("listening", resolve));
    const proxyAddress = proxy.address();
    if (typeof proxyAddress === "string") {
      throw new Error("Unexpected proxy address.");
    }

    const browser = new WebSocket(
      `ws://127.0.0.1:${proxyAddress.port}/api/speech/ws`,
    );
    await new Promise<void>((resolve, reject) => {
      browser.once("open", resolve);
      browser.once("error", reject);
    });
    const ready = JSON.parse(
      (await waitForMessage(browser)).data.toString(),
    ) as { type: string };
    expect(ready.type).toBe("ready");

    browser.send(Buffer.alloc(3_200));
    browser.send(JSON.stringify({ type: "stop" }));
    const final = JSON.parse(
      (await waitForMessage(browser)).data.toString(),
    ) as { type: string; text: string };

    expect(auth.apiKey).toBe("test-api-key");
    expect(auth.resourceId).toBe("volc.seedasr.sauc.duration");
    expect(auth.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(final).toEqual({
      type: "final",
      text: "豆包语音转写成功",
    });
    expect(finalAudioSequence).toBeLessThan(0);
    browser.close();
  });
});
