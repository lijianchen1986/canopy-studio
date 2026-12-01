import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  encodeDoubaoAudioRequest,
  encodeDoubaoFullRequest,
  parseDoubaoResponse,
} from "../src/services/speech";

describe("Doubao speech protocol", () => {
  it("encodes a compressed full client request", () => {
    const frame = encodeDoubaoFullRequest(1, {
      audio: { format: "pcm", rate: 16_000, bits: 16, channel: 1 },
      request: { model_name: "bigmodel" },
    });
    expect([...frame.subarray(0, 4)]).toEqual([0x11, 0x11, 0x11, 0x00]);
    expect(frame.readInt32BE(4)).toBe(1);
    const size = frame.readUInt32BE(8);
    const payload = JSON.parse(
      gunzipSync(frame.subarray(12, 12 + size)).toString("utf8"),
    ) as { audio: { rate: number } };
    expect(payload.audio.rate).toBe(16_000);
  });

  it("marks the last audio packet with a negative sequence", () => {
    const frame = encodeDoubaoAudioRequest(
      7,
      Buffer.from([0x01, 0x02]),
      true,
    );
    expect([...frame.subarray(0, 4)]).toEqual([0x11, 0x23, 0x11, 0x00]);
    expect(frame.readInt32BE(4)).toBe(-7);
  });

  it("parses a final compressed server response", () => {
    const payload = Buffer.from(
      JSON.stringify({
        result: { text: "测试语音转写" },
        audio_info: { duration: 1_200 },
      }),
      "utf8",
    );
    const header = Buffer.from([0x11, 0x93, 0x10, 0x00]);
    const sequence = Buffer.alloc(4);
    sequence.writeInt32BE(2);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(payload.length);
    const response = parseDoubaoResponse(
      Buffer.concat([header, sequence, size, payload]),
    );
    expect(response.isLastPackage).toBe(true);
    expect(response.payloadSequence).toBe(2);
    expect(response.payloadMessage).toEqual({
      result: { text: "测试语音转写" },
      audio_info: { duration: 1_200 },
    });
  });
});
