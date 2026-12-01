import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  TimelineAsset,
  TimelineAssetKind,
  TimelineAssetPresentation,
} from "@canopy-studio/contracts";

export interface StoredAsset {
  asset: TimelineAsset;
  filePath?: string;
  data?: Buffer;
}

interface RegisterFileInput {
  conversationId: string;
  itemId: string;
  sourceKey: string;
  filePath: string;
  allowedRoots: string[];
  name?: string;
  purpose?: "source" | "output";
  presentation?: TimelineAssetPresentation;
}

interface RegisterInlineInput {
  conversationId: string;
  itemId: string;
  sourceKey: string;
  data: Buffer;
  name?: string;
  purpose?: "source" | "output";
  presentation?: TimelineAssetPresentation;
}

interface RegisterDataUrlInput
  extends Omit<RegisterInlineInput, "data" | "name"> {
  dataUrl: string;
  name?: string;
}

const MIME_TYPES: Record<string, string> = {
  ".apng": "image/apng",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".csv": "text/csv; charset=utf-8",
  ".doc": "application/msword",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".gif": "image/gif",
  ".htm": "text/html; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".json": "application/json; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".ogg": "audio/ogg",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx":
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".svg": "image/svg+xml",
  ".tar": "application/x-tar",
  ".tgz": "application/gzip",
  ".tsv": "text/tab-separated-values; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".wav": "audio/wav",
  ".webm": "video/webm",
  ".webp": "image/webp",
  ".xls": "application/vnd.ms-excel",
  ".xlsm":
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xlsx":
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".yaml": "text/yaml; charset=utf-8",
  ".yml": "text/yaml; charset=utf-8",
  ".zip": "application/zip",
};

const IMAGE_EXTENSIONS = new Set([
  ".apng",
  ".avif",
  ".bmp",
  ".gif",
  ".jpeg",
  ".jpg",
  ".png",
  ".webp",
]);

const SPREADSHEET_EXTENSIONS = new Set([".csv", ".tsv", ".xls", ".xlsm", ".xlsx"]);
const DOCUMENT_EXTENSIONS = new Set([".doc", ".docx", ".odt", ".rtf"]);
const PRESENTATION_EXTENSIONS = new Set([".ppt", ".pptx"]);
const ARCHIVE_EXTENSIONS = new Set([".7z", ".gz", ".rar", ".tar", ".tgz", ".zip"]);
const AUDIO_EXTENSIONS = new Set([".m4a", ".mp3", ".ogg", ".wav"]);
const VIDEO_EXTENSIONS = new Set([".mp4", ".webm"]);
const TEXT_EXTENSIONS = new Set([
  ".csv",
  ".json",
  ".log",
  ".md",
  ".tsv",
  ".txt",
  ".yaml",
  ".yml",
]);

function assetId(
  conversationId: string,
  itemId: string,
  sourceKey: string,
): string {
  return createHash("sha256")
    .update(`${conversationId}\0${itemId}\0${sourceKey}`)
    .digest("hex")
    .slice(0, 32);
}

function pathInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  );
}

function canonicalFile(filePath: string): string | null {
  try {
    const realPath = fs.realpathSync.native(filePath);
    return fs.statSync(realPath).isFile() ? realPath : null;
  } catch {
    return null;
  }
}

function isAllowedFile(filePath: string, allowedRoots: string[]): boolean {
  return allowedRoots.some((root) => {
    try {
      const realRoot = fs.realpathSync.native(root);
      return pathInside(realRoot, filePath);
    } catch {
      return false;
    }
  });
}

function kindForPath(filePath: string): TimelineAssetKind {
  const extension = path.extname(filePath).toLowerCase();
  if (IMAGE_EXTENSIONS.has(extension)) return "image";
  if (AUDIO_EXTENSIONS.has(extension)) return "audio";
  if (VIDEO_EXTENSIONS.has(extension)) return "video";
  if (extension === ".html" || extension === ".htm") return "html";
  if (extension === ".pdf") return "pdf";
  if (SPREADSHEET_EXTENSIONS.has(extension)) return "spreadsheet";
  if (DOCUMENT_EXTENSIONS.has(extension)) return "document";
  if (PRESENTATION_EXTENSIONS.has(extension)) return "presentation";
  if (ARCHIVE_EXTENSIONS.has(extension)) return "archive";
  if (TEXT_EXTENSIONS.has(extension)) return "text";
  return "other";
}

function mimeForPath(filePath: string): string {
  return (
    MIME_TYPES[path.extname(filePath).toLowerCase()] ??
    "application/octet-stream"
  );
}

function presentationFor(
  kind: TimelineAssetKind,
  override?: TimelineAssetPresentation,
): TimelineAssetPresentation {
  if (override) return override;
  if (kind === "image") return "image";
  if (kind === "html") return "interactive";
  return "file";
}

function inlineImageType(data: Buffer): {
  extension: "gif" | "png";
  mimeType: "image/gif" | "image/png";
} {
  const isGif =
    data.length >= 6 &&
    (data.subarray(0, 6).toString("ascii") === "GIF87a" ||
      data.subarray(0, 6).toString("ascii") === "GIF89a");
  return isGif
    ? { extension: "gif", mimeType: "image/gif" }
    : { extension: "png", mimeType: "image/png" };
}

export class AssetRegistry {
  private readonly records = new Map<string, StoredAsset>();

  registerFile(input: RegisterFileInput): TimelineAsset | null {
    const filePath = canonicalFile(input.filePath);
    if (!filePath || !isAllowedFile(filePath, input.allowedRoots)) return null;
    const stat = fs.statSync(filePath);
    const kind = kindForPath(filePath);
    const id = assetId(input.conversationId, input.itemId, input.sourceKey);
    const asset: TimelineAsset = {
      id,
      name: input.name?.trim() || path.basename(filePath),
      kind,
      mimeType: mimeForPath(filePath),
      size: stat.size,
      presentation: presentationFor(kind, input.presentation),
      ...(input.purpose ? { purpose: input.purpose } : {}),
    };
    this.records.set(id, { asset, filePath });
    return asset;
  }

  registerInline(input: RegisterInlineInput): TimelineAsset {
    const detected = inlineImageType(input.data);
    const id = assetId(input.conversationId, input.itemId, input.sourceKey);
    const asset: TimelineAsset = {
      id,
      name: input.name?.trim() || `generated-image.${detected.extension}`,
      kind: "image",
      mimeType: detected.mimeType,
      size: input.data.length,
      presentation: presentationFor("image", input.presentation),
      ...(input.purpose ? { purpose: input.purpose } : {}),
    };
    this.records.set(id, { asset, data: input.data });
    return asset;
  }

  registerDataUrl(input: RegisterDataUrlInput): TimelineAsset | null {
    const match = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(input.dataUrl.trim());
    if (!match) return null;
    const mimeType = match[1].toLowerCase();
    if (!mimeType.startsWith("image/") && !mimeType.startsWith("audio/")) {
      return null;
    }
    let data: Buffer;
    try {
      data = match[2]
        ? Buffer.from(match[3], "base64")
        : Buffer.from(decodeURIComponent(match[3]), "utf8");
    } catch {
      return null;
    }
    const kind: TimelineAssetKind = mimeType.startsWith("audio/")
      ? "audio"
      : "image";
    const extension =
      mimeType === "image/gif"
        ? "gif"
        : mimeType === "image/jpeg"
          ? "jpg"
          : mimeType === "image/webp"
            ? "webp"
            : mimeType === "audio/mpeg"
              ? "mp3"
              : mimeType === "audio/wav"
                ? "wav"
                : kind === "audio"
                  ? "audio"
                  : "png";
    const id = assetId(input.conversationId, input.itemId, input.sourceKey);
    const asset: TimelineAsset = {
      id,
      name: input.name?.trim() || `${kind}.${extension}`,
      kind,
      mimeType,
      size: data.length,
      presentation: presentationFor(kind, input.presentation),
      ...(input.purpose ? { purpose: input.purpose } : {}),
    };
    this.records.set(id, { asset, data });
    return asset;
  }

  get(id: string): StoredAsset | undefined {
    return this.records.get(id);
  }
}
