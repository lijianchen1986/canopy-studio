import path from "node:path";
import { fileURLToPath } from "node:url";
import type { TimelineAsset } from "@canopy-studio/contracts";
import type {
  CodexV2,
  FunctionCallOutputBody,
} from "@canopy-studio/codex-protocol";
import { AssetRegistry } from "./assets";

export interface AgentAssetContext {
  conversationId: string;
  itemId: string;
  cwd: string;
  registry: AssetRegistry;
}

interface NormalizedAgentMessage {
  text: string;
  assets: TimelineAsset[];
}

const CITATION_PATTERN = /:codex-file-citation\{([^}\n]*)\}/g;
const ATTRIBUTE_PATTERN =
  /([A-Za-z][\w-]*)\s*=\s*(?:"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)'|([^\s}]+))/g;
const VISUALIZE_PATTERN =
  /\uE200visualize\uE202(\{[^\uE201\n]*\})\uE201/g;
const INLINE_VIS_PATTERN = /::codex-inline-vis\{file="([^"]+)"\}/g;
const MARKDOWN_LINK_PATTERN = /(!?)\[([^\]]*)\]\((<[^>]+>|[^)\n]+)\)/g;
const FILE_CARD_KINDS = new Set([
  "archive",
  "document",
  "image",
  "pdf",
  "presentation",
  "spreadsheet",
]);

function unescapeQuoted(value: string): string {
  return value.replace(/\\(["\\])/g, "$1");
}

function parseAttributes(source: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const match of source.matchAll(ATTRIBUTE_PATTERN)) {
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    attributes[match[1]] = unescapeQuoted(value);
  }
  return attributes;
}

function markdownLabel(value: string): string {
  return value.replace(/([\\[\]])/g, "\\$1");
}

function assetHref(id: string): string {
  return `/api/assets/${encodeURIComponent(id)}`;
}

function protectLiterals(text: string): {
  text: string;
  restore: (value: string) => string;
} {
  const literals: string[] = [];
  const protectedText = text.replace(
    /```[\s\S]*?```|`[^`\n]*`|<!--[\s\S]*?-->|<[^>]+>/g,
    (literal) => {
      const index = literals.push(literal) - 1;
      return `\u0000LITERAL${index}\u0000`;
    },
  );
  return {
    text: protectedText,
    restore: (value) =>
      value.replace(/\u0000LITERAL(\d+)\u0000/g, (_match, index: string) =>
        literals[Number(index)] ?? "",
      ),
  };
}

function stripSourceLocation(value: string): string {
  return value.replace(/:\d+(?::\d+)?(?:[-–]\d+(?::\d+)?)?$/, "");
}

function candidateLocalPaths(rawPath: string, cwd: string): string[] {
  const trimmed = rawPath.trim().replace(/^<|>$/g, "");
  if (!trimmed) return [];
  let decoded = trimmed;
  if (trimmed.startsWith("file://")) {
    try {
      decoded = fileURLToPath(trimmed);
    } catch {
      return [];
    }
  }
  if (decoded.startsWith("~/")) {
    decoded = path.join(process.env.USERPROFILE ?? process.env.HOME ?? "", decoded.slice(2));
  }
  const withoutLocation = stripSourceLocation(decoded);
  const candidates = [decoded, withoutLocation];
  try {
    candidates.push(decodeURIComponent(decoded), decodeURIComponent(withoutLocation));
  } catch {
    // Preserve literal percent signs when the path is not URI encoded.
  }
  return [...new Set(candidates.map((candidate) => path.resolve(cwd, candidate)))];
}

function registerLocalPath(
  context: AgentAssetContext,
  rawPath: string,
  sourceKey: string,
  purpose?: "source" | "output",
): TimelineAsset | null {
  for (const candidate of candidateLocalPaths(rawPath, context.cwd)) {
    const asset = context.registry.registerFile({
      conversationId: context.conversationId,
      itemId: context.itemId,
      sourceKey,
      filePath: candidate,
      allowedRoots: [context.cwd],
      purpose,
    });
    if (asset) return asset;
  }
  return null;
}

function isExternalDestination(destination: string): boolean {
  return (
    /^(?:https?:|mailto:|data:|tel:|#)/i.test(destination) ||
    destination.startsWith("/api/")
  );
}

export function normalizeAgentMessage(
  text: string,
  context: AgentAssetContext,
): NormalizedAgentMessage {
  const protectedText = protectLiterals(text);
  let markdown = protectedText.text;
  const assets = new Map<string, TimelineAsset>();

  markdown = markdown.replace(
    CITATION_PATTERN,
    (directive, attributeSource: string) => {
      const attributes = parseAttributes(attributeSource);
      const rawPath = attributes.path;
      if (!rawPath) return directive;
      const purpose =
        attributes.purpose === "output"
          ? "output"
          : attributes.purpose === "source"
            ? "source"
            : undefined;
      const asset = registerLocalPath(
        context,
        rawPath,
        `citation:${attributes.path}:${assets.size}`,
        purpose,
      );
      if (!asset) return directive;
      if (purpose === "output") assets.set(asset.id, asset);
      const label = attributes.label || asset.name;
      return `[${markdownLabel(label)}](${assetHref(asset.id)})`;
    },
  );

  markdown = markdown.replace(VISUALIZE_PATTERN, (_directive, json: string) => {
    let payload: { path?: unknown; title?: unknown };
    try {
      payload = JSON.parse(json) as { path?: unknown; title?: unknown };
    } catch {
      return "";
    }
    if (typeof payload.path !== "string") return "";
    const asset = registerLocalPath(
      context,
      payload.path,
      `visualize:${payload.path}:${assets.size}`,
      "output",
    );
    if (!asset) return "";
    assets.set(asset.id, {
      ...asset,
      name:
        typeof payload.title === "string" && payload.title.trim()
          ? payload.title.trim()
          : asset.name,
      presentation: "interactive",
    });
    return "";
  });

  markdown = markdown.replace(INLINE_VIS_PATTERN, (_directive, rawPath: string) => {
    const asset = registerLocalPath(
      context,
      rawPath,
      `visualize-inline:${rawPath}:${assets.size}`,
      "output",
    );
    if (!asset) return "";
    assets.set(asset.id, { ...asset, presentation: "interactive" });
    return "";
  });

  markdown = markdown.replace(
    MARKDOWN_LINK_PATTERN,
    (link, imageMarker: string, label: string, rawDestination: string) => {
      const destination = rawDestination.trim();
      if (isExternalDestination(destination)) return link;
      const asset = registerLocalPath(
        context,
        destination,
        `markdown:${destination}:${assets.size}`,
      );
      if (!asset) return link;
      if (!imageMarker && FILE_CARD_KINDS.has(asset.kind)) {
        assets.set(asset.id, asset);
      }
      return `${imageMarker}[${label}](${assetHref(asset.id)})`;
    },
  );

  return {
    text: protectedText.restore(markdown),
    assets: [...assets.values()],
  };
}

export function normalizeUserMessage(
  input: CodexV2.UserInput[],
  context: AgentAssetContext,
): NormalizedAgentMessage {
  const text: string[] = [];
  const assets: TimelineAsset[] = [];
  for (let index = 0; index < input.length; index += 1) {
    const content = input[index];
    if (content.type === "text") {
      text.push(content.text);
      continue;
    }
    if (content.type === "localImage" || content.type === "localAudio") {
      const asset = registerLocalPath(
        context,
        content.path,
        `${content.type}:${index}`,
      );
      if (asset) assets.push(asset);
      continue;
    }
    if (content.type === "image" || content.type === "audio") {
      if ("url" in content) {
        const asset = content.url.startsWith("data:")
          ? context.registry.registerDataUrl({
              conversationId: context.conversationId,
              itemId: context.itemId,
              sourceKey: `${content.type}:${index}`,
              dataUrl: content.url,
            })
          : null;
        if (asset) assets.push(asset);
      }
    }
  }
  return { text: text.join("\n"), assets };
}

export interface NormalizedFunctionOutput {
  text: string;
  assets: TimelineAsset[];
}

export function normalizeFunctionOutput(
  output: FunctionCallOutputBody | null | undefined,
  context: AgentAssetContext,
): NormalizedFunctionOutput {
  if (typeof output === "string") return { text: output, assets: [] };
  if (!Array.isArray(output)) return { text: "", assets: [] };
  const text: string[] = [];
  const assets: TimelineAsset[] = [];
  for (let index = 0; index < output.length; index += 1) {
    const content = output[index];
    if (content.type === "input_text") {
      text.push(content.text);
    } else if (content.type === "input_image") {
      if ("image_url" in content && content.image_url.startsWith("data:")) {
        const asset = context.registry.registerDataUrl({
          conversationId: context.conversationId,
          itemId: context.itemId,
          sourceKey: `function-image:${index}`,
          dataUrl: content.image_url,
        });
        if (asset) assets.push(asset);
      }
    } else if (content.type === "input_audio" && "audio_url" in content) {
      if (content.audio_url.startsWith("data:")) {
        const asset = context.registry.registerDataUrl({
          conversationId: context.conversationId,
          itemId: context.itemId,
          sourceKey: `function-audio:${index}`,
          dataUrl: content.audio_url,
        });
        if (asset) assets.push(asset);
      }
    }
  }
  return { text: text.join("\n"), assets };
}

export function normalizeDynamicToolOutput(
  contentItems: CodexV2.DynamicToolCallOutputContentItem[] | null | undefined,
  context: AgentAssetContext,
): NormalizedFunctionOutput {
  if (!contentItems) return { text: "", assets: [] };
  const text: string[] = [];
  const assets: TimelineAsset[] = [];
  for (let index = 0; index < contentItems.length; index += 1) {
    const content = contentItems[index];
    if (content.type === "inputText") {
      text.push(content.text);
    } else if (content.type === "inputImage" || content.type === "inputAudio") {
      const url =
        content.type === "inputImage" ? content.imageUrl : content.audioUrl;
      if (url.startsWith("data:")) {
        const asset = context.registry.registerDataUrl({
          conversationId: context.conversationId,
          itemId: context.itemId,
          sourceKey: `dynamic-${content.type}:${index}`,
          dataUrl: url,
        });
        if (asset) assets.push(asset);
      }
    }
  }
  return { text: text.join("\n"), assets };
}
