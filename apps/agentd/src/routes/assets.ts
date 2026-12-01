import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import type { AssetRegistry } from "../services/assets";

function contentDisposition(name: string, download: boolean): string {
  const disposition = download ? "attachment" : "inline";
  const ascii = name
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(name).replace(/'/g, "%27");
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

function byteRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | "invalid" | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return "invalid";
  if (!match[1] && !match[2]) return "invalid";
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return "invalid";
    }
    return {
      start: Math.max(0, size - suffixLength),
      end: size - 1,
    };
  }
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : size - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    start >= size
  ) {
    return "invalid";
  }
  return { start, end: Math.min(end, size - 1) };
}

export function registerAssetRoutes(
  app: FastifyInstance,
  options: { registry: AssetRegistry },
): void {
  app.get<{ Params: { assetId: string }; Querystring: { download?: string } }>(
    "/api/assets/:assetId",
    async (request, reply) => {
      const record = options.registry.get(request.params.assetId);
      if (!record) {
        return reply.code(404).send({ message: "Asset not found." });
      }

      const { asset } = record;
      const forceDownload = request.query.download === "1";
      const inlineKinds = new Set([
        "image",
        "audio",
        "video",
        "html",
        "pdf",
        "text",
      ]);
      const download =
        forceDownload ||
        !inlineKinds.has(asset.kind) ||
        asset.mimeType === "image/svg+xml";
      let size = record.data?.length ?? asset.size;
      if (record.filePath) {
        try {
          size = fs.statSync(record.filePath).size;
        } catch {
          return reply.code(404).send({ message: "Asset not found." });
        }
      }
      const range = byteRange(request.headers.range, size);
      if (range === "invalid") {
        return reply
          .code(416)
          .header("Content-Range", `bytes */${size}`)
          .send();
      }

      reply
        .type(asset.mimeType)
        .header("Cache-Control", "private, max-age=60")
        .header("Content-Disposition", contentDisposition(asset.name, download))
        .header("X-Content-Type-Options", "nosniff")
        .header("Cross-Origin-Resource-Policy", "same-origin");
      if (asset.kind === "html") {
        reply.header(
          "Content-Security-Policy",
          "sandbox allow-scripts allow-popups; default-src 'self' https: data: blob:; style-src 'self' 'unsafe-inline' https:; script-src 'self' 'unsafe-inline' https:; img-src 'self' https: data: blob:;",
        );
      }

      if (!range) reply.header("Content-Length", String(size));
      if (range) {
        reply
          .code(206)
          .header("Accept-Ranges", "bytes")
          .header(
            "Content-Range",
            `bytes ${range.start}-${range.end}/${size}`,
          )
          .header("Content-Length", String(range.end - range.start + 1));
      } else {
        reply.header("Accept-Ranges", "bytes");
      }

      if (record.data) {
        return reply.send(
          range
            ? record.data.subarray(range.start, range.end + 1)
            : record.data,
        );
      }
      if (!record.filePath) {
        return reply.code(404).send({ message: "Asset not found." });
      }
      return reply.send(
        fs.createReadStream(
          record.filePath,
          range ? { start: range.start, end: range.end } : undefined,
        ),
      );
    },
  );
}
