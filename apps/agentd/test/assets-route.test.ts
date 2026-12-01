import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { registerAssetRoutes } from "../src/routes/assets";
import { AssetRegistry } from "../src/services/assets";

const temporaryDirectories: string[] = [];

function workspace(): string {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "canopy-assets-route-"),
  );
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("asset routes", () => {
  it("serves inline images and supports byte ranges", async () => {
    const registry = new AssetRegistry();
    const asset = registry.registerInline({
      conversationId: "thread-1",
      itemId: "image-1",
      sourceKey: "image",
      data: Buffer.from("0123456789"),
    });
    const app = Fastify();
    registerAssetRoutes(app, { registry });

    const full = await app.inject({
      method: "GET",
      url: `/api/assets/${asset.id}`,
    });
    const range = await app.inject({
      method: "GET",
      url: `/api/assets/${asset.id}`,
      headers: { range: "bytes=2-5" },
    });

    expect(full.statusCode).toBe(200);
    expect(full.headers["content-type"]).toContain("image/png");
    expect(full.rawPayload.toString()).toBe("0123456789");
    expect(range.statusCode).toBe(206);
    expect(range.headers["content-range"]).toBe("bytes 2-5/10");
    expect(range.rawPayload.toString()).toBe("2345");
  });

  it("downloads documents and sandboxes generated HTML", async () => {
    const cwd = workspace();
    const workbook = path.join(cwd, "report.xlsx");
    const visualization = path.join(cwd, "chart.html");
    fs.writeFileSync(workbook, Buffer.from("workbook"));
    fs.writeFileSync(visualization, "<html></html>");
    const registry = new AssetRegistry();
    const workbookAsset = registry.registerFile({
      conversationId: "thread-1",
      itemId: "file-1",
      sourceKey: "workbook",
      filePath: workbook,
      allowedRoots: [cwd],
      purpose: "output",
    });
    const htmlAsset = registry.registerFile({
      conversationId: "thread-1",
      itemId: "file-2",
      sourceKey: "html",
      filePath: visualization,
      allowedRoots: [cwd],
    });
    const app = Fastify();
    registerAssetRoutes(app, { registry });

    const download = await app.inject({
      method: "GET",
      url: `/api/assets/${workbookAsset!.id}?download=1`,
    });
    const html = await app.inject({
      method: "GET",
      url: `/api/assets/${htmlAsset!.id}`,
    });

    expect(download.statusCode).toBe(200);
    expect(download.headers["content-disposition"]).toContain("attachment");
    expect(html.headers["content-type"]).toContain("text/html");
    expect(html.headers["content-security-policy"]).toContain("sandbox");
  });

  it("returns 404 for unknown assets", async () => {
    const app = Fastify();
    registerAssetRoutes(app, { registry: new AssetRegistry() });
    const response = await app.inject({
      method: "GET",
      url: "/api/assets/missing",
    });
    expect(response.statusCode).toBe(404);
  });
});
