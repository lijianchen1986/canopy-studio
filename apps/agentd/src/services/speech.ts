import crypto from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import WebSocket, { type RawData } from "ws";
import type { SpeechSession } from "@canopy-studio/contracts";
import type { CanopyStudioConfig } from "@canopy-studio/config";

const PROTOCOL_VERSION = 0b0001;
const CLIENT_FULL_REQUEST = 0b0001;
const CLIENT_AUDIO_ONLY_REQUEST = 0b0010;
const SERVER_FULL_RESPONSE = 0b1001;
const SERVER_ERROR_RESPONSE = 0b1111;
const POS_SEQUENCE = 0b0001;
const NEG_WITH_SEQUENCE = 0b0011;
const JSON_SERIALIZATION = 0b0001;
const GZIP_COMPRESSION = 0b0001;
const CONNECT_TIMEOUT_MS = 15_000;
const STOP_TIMEOUT_MS = 30_000;

interface DoubaoResponse {
  code: number;
  event: number;
  isLastPackage: boolean;
  payloadSequence: number;
  payloadMessage: unknown;
}

interface DoubaoResultPayload {
  result?:
    | {
        text?: string;
      }
    | Array<{
        text?: string;
      }>;
}

function protocolHeader(
  messageType: number,
  messageFlags: number,
): Buffer {
  return Buffer.from([
    (PROTOCOL_VERSION << 4) | 1,
    (messageType << 4) | messageFlags,
    (JSON_SERIALIZATION << 4) | GZIP_COMPRESSION,
    0,
  ]);
}

export function encodeDoubaoFullRequest(
  sequence: number,
  payload: unknown,
): Buffer {
  const compressed = gzipSync(Buffer.from(JSON.stringify(payload), "utf8"));
  const header = protocolHeader(CLIENT_FULL_REQUEST, POS_SEQUENCE);
  const sequenceBytes = Buffer.alloc(4);
  sequenceBytes.writeInt32BE(sequence);
  const sizeBytes = Buffer.alloc(4);
  sizeBytes.writeUInt32BE(compressed.length);
  return Buffer.concat([header, sequenceBytes, sizeBytes, compressed]);
}

export function encodeDoubaoAudioRequest(
  sequence: number,
  audio: Buffer,
  isLast: boolean,
): Buffer {
  const compressed = gzipSync(audio);
  const header = protocolHeader(
    CLIENT_AUDIO_ONLY_REQUEST,
    isLast ? NEG_WITH_SEQUENCE : POS_SEQUENCE,
  );
  const sequenceBytes = Buffer.alloc(4);
  sequenceBytes.writeInt32BE(isLast ? -sequence : sequence);
  const sizeBytes = Buffer.alloc(4);
  sizeBytes.writeUInt32BE(compressed.length);
  return Buffer.concat([header, sequenceBytes, sizeBytes, compressed]);
}

export function parseDoubaoResponse(message: Buffer): DoubaoResponse {
  if (message.length < 4) {
    throw new Error("Doubao returned a truncated response.");
  }
  const headerSize = (message[0]! & 0x0f) * 4;
  const messageType = message[1]! >> 4;
  const flags = message[1]! & 0x0f;
  const serialization = message[2]! >> 4;
  const compression = message[2]! & 0x0f;
  let offset = headerSize;
  const response: DoubaoResponse = {
    code: 0,
    event: 0,
    isLastPackage: Boolean(flags & 0b0010),
    payloadSequence: 0,
    payloadMessage: null,
  };
  if (flags & 0b0001) {
    response.payloadSequence = message.readInt32BE(offset);
    offset += 4;
  }
  if (flags & 0b0100) {
    response.event = message.readInt32BE(offset);
    offset += 4;
  }
  if (messageType === SERVER_ERROR_RESPONSE) {
    response.code = message.readInt32BE(offset);
    offset += 4;
  }
  if (messageType === SERVER_FULL_RESPONSE || messageType === SERVER_ERROR_RESPONSE) {
    const payloadSize = message.readUInt32BE(offset);
    offset += 4;
    const payload = message.subarray(offset, offset + payloadSize);
    if (payload.length !== payloadSize) {
      throw new Error("Doubao returned an incomplete response payload.");
    }
    if (payload.length > 0) {
      const decoded =
        compression === GZIP_COMPRESSION ? gunzipSync(payload) : payload;
      if (serialization === JSON_SERIALIZATION) {
        response.payloadMessage = JSON.parse(decoded.toString("utf8"));
      }
    }
  }
  return response;
}

function responseText(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const result = (payload as DoubaoResultPayload).result;
  if (Array.isArray(result)) {
    return result
      .map((item) => item.text?.trim() ?? "")
      .filter(Boolean)
      .join("");
  }
  return result?.text?.trim() ?? "";
}

function rawDataBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

class DoubaoSocketSession {
  private upstream: WebSocket | null = null;
  private sequence = 1;
  private ready = false;
  private stopping = false;
  private completed = false;
  private pendingAudio: Buffer[] = [];
  private latestText = "";
  private timeout: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: CanopyStudioConfig["doubaoSpeech"],
    private readonly client: WebSocket,
  ) {}

  start(): void {
    const requestId = crypto.randomUUID();
    const upstream = new WebSocket(this.config.websocketUrl, {
      headers: {
        "X-Api-Key": this.config.apiKey!,
        "X-Api-Resource-Id": this.config.resourceId,
        "X-Api-Request-Id": requestId,
      },
      handshakeTimeout: CONNECT_TIMEOUT_MS,
      perMessageDeflate: false,
    });
    this.upstream = upstream;
    this.armTimeout(CONNECT_TIMEOUT_MS, "Doubao speech connection timed out.");

    upstream.on("open", () => {
      upstream.send(
        encodeDoubaoFullRequest(this.sequence, {
          audio: {
            format: "pcm",
            codec: "raw",
            rate: 16_000,
            bits: 16,
            channel: 1,
          },
          request: {
            model_name: "bigmodel",
            enable_itn: true,
            enable_punc: true,
            enable_ddc: true,
            show_utterances: false,
          },
        }),
      );
      this.sequence += 1;
    });
    upstream.on("message", (data) => {
      try {
        this.handleResponse(parseDoubaoResponse(rawDataBuffer(data)));
      } catch (error) {
        this.fail(
          error instanceof Error ? error.message : String(error),
        );
      }
    });
    upstream.on("error", () => {
      this.fail("Unable to connect to Doubao speech recognition.");
    });
    upstream.on("close", () => {
      if (!this.completed) {
        this.fail("Doubao speech recognition closed unexpectedly.");
      }
    });

    this.client.on("message", (data, isBinary) => {
      if (isBinary) {
        this.queueAudio(rawDataBuffer(data));
        return;
      }
      try {
        const message = JSON.parse(rawDataBuffer(data).toString("utf8")) as {
          type?: string;
        };
        if (message.type === "stop") this.stop();
        else if (message.type === "cancel") this.close();
      } catch {
        this.fail("Invalid speech recognition control message.");
      }
    });
    this.client.on("close", () => this.close());
    this.client.on("error", () => this.close());
  }

  private queueAudio(audio: Buffer): void {
    if (this.stopping || this.completed || audio.length === 0) return;
    this.pendingAudio.push(Buffer.from(audio));
    if (this.ready) this.flushAudio(false);
  }

  private stop(): void {
    if (this.stopping || this.completed) return;
    this.stopping = true;
    this.armTimeout(STOP_TIMEOUT_MS, "Doubao speech recognition timed out.");
    if (this.ready) this.flushAudio(true);
  }

  private flushAudio(finalize: boolean): void {
    const upstream = this.upstream;
    if (
      !upstream ||
      upstream.readyState !== WebSocket.OPEN ||
      this.completed
    ) {
      return;
    }
    if (finalize) {
      const remaining = this.pendingAudio.splice(0);
      if (remaining.length === 0) {
        upstream.send(
          encodeDoubaoAudioRequest(
            this.sequence,
            Buffer.alloc(0),
            true,
          ),
        );
        return;
      }
      for (let index = 0; index < remaining.length; index += 1) {
        const isLast = index === remaining.length - 1;
        upstream.send(
          encodeDoubaoAudioRequest(
            this.sequence,
            remaining[index]!,
            isLast,
          ),
        );
        if (!isLast) this.sequence += 1;
      }
      return;
    }
    while (this.pendingAudio.length > 1) {
      upstream.send(
        encodeDoubaoAudioRequest(
          this.sequence,
          this.pendingAudio.shift()!,
          false,
        ),
      );
      this.sequence += 1;
    }
  }

  private handleResponse(response: DoubaoResponse): void {
    if (response.code !== 0) {
      this.fail(
        responseText(response.payloadMessage) ||
          `Doubao speech recognition failed with code ${response.code}.`,
      );
      return;
    }
    const text = responseText(response.payloadMessage);
    if (text) this.latestText = text;
    if (!this.ready) {
      this.ready = true;
      this.clearTimeout();
      this.sendClient({ type: "ready" });
      this.flushAudio(this.stopping);
    }
    if (response.isLastPackage) {
      const finalText = (text || this.latestText).trim();
      if (!finalText) {
        this.fail("Doubao returned an empty transcription.");
        return;
      }
      this.completed = true;
      this.clearTimeout();
      this.sendClient({ type: "final", text: finalText });
      this.upstream?.close();
      this.client.close(1000, "Transcription complete.");
    }
  }

  private sendClient(message: unknown): void {
    if (this.client.readyState === WebSocket.OPEN) {
      this.client.send(JSON.stringify(message));
    }
  }

  private fail(message: string): void {
    if (this.completed) return;
    this.completed = true;
    this.clearTimeout();
    this.sendClient({ type: "error", message });
    this.upstream?.close();
    this.client.close(1011, "Speech recognition failed.");
  }

  private close(): void {
    if (this.completed) {
      this.clearTimeout();
      return;
    }
    this.completed = true;
    this.clearTimeout();
    this.upstream?.close();
  }

  private armTimeout(delay: number, message: string): void {
    this.clearTimeout();
    this.timeout = setTimeout(() => this.fail(message), delay);
    this.timeout.unref?.();
  }

  private clearTimeout(): void {
    if (this.timeout) clearTimeout(this.timeout);
    this.timeout = null;
  }
}

export class DoubaoSpeechService {
  constructor(
    private readonly config: CanopyStudioConfig["doubaoSpeech"],
  ) {}

  isConfigured(): boolean {
    return Boolean(this.config.apiKey);
  }

  session(): SpeechSession {
    if (!this.isConfigured()) {
      throw new Error("Doubao speech recognition is not configured.");
    }
    return {
      provider: "doubao",
      websocketUrl: "/api/speech/ws",
      format: "pcm",
      sampleRate: 16_000,
    };
  }

  openSession(client: WebSocket): void {
    if (!this.isConfigured()) {
      client.close(1008, "Speech recognition is not configured.");
      return;
    }
    new DoubaoSocketSession(this.config, client).start();
  }
}
