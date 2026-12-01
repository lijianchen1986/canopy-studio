import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CodexV2 } from "@canopy-studio/codex-protocol";
import { AssetRegistry } from "../src/services/assets";
import { toTimelineItem } from "../src/services/timeline";

const temporaryDirectories: string[] = [];

function workspace(): string {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "canopy-timeline-assets-"),
  );
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function imageGeneration(
  image: { result: string } | { fileId: string },
): CodexV2.ThreadItem {
  return {
    type: "imageGeneration",
    id: "ig-test",
    status: "completed",
    revisedPrompt: "A tiny square",
    failure: null,
    generationId: null,
    ...image,
  };
}

describe("timeline image assets", () => {
  it("maps inline image generation data to a compact image item", () => {
    const cwd = workspace();
    const registry = new AssetRegistry();
    const item = toTimelineItem(
      imageGeneration({
        result: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB",
      }),
      "turn-1",
      {},
      { conversationId: "thread-1", cwd, registry },
    );

    expect(item.type).toBe("imageGeneration");
    if (item.type !== "imageGeneration") throw new Error("Unexpected type");
    expect(item.assets[0]).toMatchObject({
      kind: "image",
      mimeType: "image/png",
      purpose: "output",
    });
    expect(JSON.stringify(item)).not.toContain("iVBORw0KGgo");
  });

  it("uses savedPath when image generation has no inline result", () => {
    const cwd = workspace();
    const imagePath = path.join(cwd, "generated.png");
    fs.writeFileSync(imagePath, Buffer.from("png"));
    const registry = new AssetRegistry();
    const item = toTimelineItem(
      {
        ...imageGeneration({ fileId: "file-1" }),
        savedPath: imagePath,
      },
      "turn-1",
      {},
      { conversationId: "thread-1", cwd, registry },
    );

    expect(item.type).toBe("imageGeneration");
    if (item.type !== "imageGeneration") throw new Error("Unexpected type");
    expect(item.assets[0].name).toBe("generated.png");
  });

  it("does not leak an unreferenced Base64 payload into timeline JSON", () => {
    const registry = new AssetRegistry();
    const result = "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
    const item = toTimelineItem(
      imageGeneration({ result }),
      "turn-1",
      {},
      { conversationId: "thread-1", cwd: workspace(), registry },
    );

    expect(JSON.stringify(item)).not.toContain(result);
    if (item.type !== "imageGeneration") throw new Error("Unexpected type");
    expect(item.assets[0].mimeType).toBe("image/gif");
  });
});
