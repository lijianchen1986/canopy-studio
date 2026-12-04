import path from "node:path";
import type {
  TimelineAsset,
  TimelineItem,
} from "@canopy-studio/contracts";
import type { CodexV2 } from "@canopy-studio/codex-protocol";
import {
  normalizeAgentMessage,
  normalizeDynamicToolOutput,
  normalizeFunctionOutput,
  normalizeUserMessage,
  type AgentAssetContext,
} from "./agent-assets";

function isoFromMs(value: number | null | undefined): string | undefined {
  return typeof value === "number" ? new Date(value).toISOString() : undefined;
}

function stringify(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function statusOf(
  item: CodexV2.ThreadItem,
  completedAtMs?: number,
): string {
  if ("status" in item && typeof item.status === "string") return item.status;
  return completedAtMs || item.completedAtMs ? "completed" : "inProgress";
}

export function toTimelineItem(
  item: CodexV2.ThreadItem,
  turnId: string,
  lifecycle: { startedAtMs?: number; completedAtMs?: number } = {},
  assetContext?: Omit<AgentAssetContext, "itemId">,
  detail: {
    full?: boolean;
    summary?: boolean;
    turnStatus?: string;
    turnError?: CodexV2.TurnError | null;
  } = {},
): TimelineItem {
  const base = {
    id: item.id,
    turnId,
    startedAt: isoFromMs(
      lifecycle.startedAtMs ?? item.startedAtMs,
    ) ?? new Date().toISOString(),
    completedAt: isoFromMs(
      lifecycle.completedAtMs ?? item.completedAtMs,
    ),
    status: statusOf(item, lifecycle.completedAtMs),
    ...(detail.summary ? { summaryOnly: true } : {}),
    ...(detail.turnStatus ? { turnStatus: detail.turnStatus } : {}),
    ...(detail.turnError
      ? {
          turnError: {
            message: detail.turnError.message,
            codexErrorInfo: detail.turnError.codexErrorInfo,
            additionalDetails: detail.turnError.additionalDetails,
          },
        }
      : {}),
  };
  const detailLoaded = detail.full === true;
  const context = assetContext
    ? { ...assetContext, itemId: item.id }
    : undefined;

  switch (item.type) {
    case "userMessage": {
      const normalized = context
        ? normalizeUserMessage(item.content, context)
        : {
            text: item.content
              .flatMap((content) =>
                content.type === "text" ? [content.text] : [],
              )
              .join("\n"),
            assets: [],
          };
      return {
        ...base,
        type: "userMessage",
        text: normalized.text,
        ...(normalized.assets.length ? { assets: normalized.assets } : {}),
      };
    }
    case "agentMessage": {
      const normalized = context
        ? normalizeAgentMessage(item.text, context)
        : { text: item.text, assets: [] };
      return {
        ...base,
        type: "agentMessage",
        text: normalized.text,
        phase: item.phase,
        ...(normalized.assets.length ? { assets: normalized.assets } : {}),
      };
    }
    case "reasoning":
      return {
        ...base,
        type: "reasoning",
        summary: item.summary.join("\n"),
        content: item.content.join("\n"),
      };
    case "plan":
      return { ...base, type: "plan", text: item.text };
    case "commandExecution":
      return {
        ...base,
        type: "commandExecution",
        command: item.command,
        cwd: item.cwd,
        output: detailLoaded ? item.aggregatedOutput ?? "" : "",
        exitCode: item.exitCode,
        durationMs: item.durationMs,
        detailLoaded,
      };
    case "fileChange":
      return {
        ...base,
        type: "fileChange",
        changes: item.changes.map((change) => ({
          path: change.path,
          kind:
            change.kind.type === "update" && change.kind.move_path
              ? `update → ${change.kind.move_path}`
              : change.kind.type,
          diff: detailLoaded ? change.diff : "",
        })),
        detailLoaded,
      };
    case "mcpToolCall":
      return {
        ...base,
        type: "toolCall",
        name: `${item.server}.${item.tool}`,
        detail: item.error?.message ?? "MCP tool call",
        arguments: detailLoaded ? stringify(item.arguments) : "",
        result: detailLoaded ? stringify(item.result ?? item.error) : "",
        detailLoaded,
      };
    case "dynamicToolCall": {
      const output = context
        ? normalizeDynamicToolOutput(item.contentItems, context)
        : { text: stringify(item.contentItems), assets: [] };
      return {
        ...base,
        type: "toolCall",
        name: item.namespace ? `${item.namespace}.${item.tool}` : item.tool,
        detail: "Dynamic tool call",
        arguments: detailLoaded ? stringify(item.arguments) : "",
        result: detailLoaded ? output.text : "",
        detailLoaded,
        ...(output.assets.length ? { assets: output.assets } : {}),
      };
    }
    case "functionCallOutput": {
      const output = context
        ? normalizeFunctionOutput(item.output, context)
        : { text: stringify(item.output), assets: [] };
      return {
        ...base,
        type: "toolCall",
        name: item.namespace ? `${item.namespace}.${item.name}` : item.name,
        detail: "Tool output",
        result: detailLoaded ? output.text : "",
        detailLoaded,
        ...(output.assets.length ? { assets: output.assets } : {}),
      };
    }
    case "webSearch":
      return {
        ...base,
        type: "webSearch",
        detail: stringify(item),
      };
    case "collabAgentToolCall":
      return {
        ...base,
        type: "activity",
        label: item.tool,
        detail: item.prompt ?? stringify(item.agentsStates),
      };
    case "subAgentActivity":
      return {
        ...base,
        type: "activity",
        label: `Sub-agent: ${item.kind}`,
        detail: item.agentPath,
      };
    case "enteredReviewMode":
      return {
        ...base,
        type: "activity",
        label: "Review started",
        detail: item.review,
      };
    case "exitedReviewMode":
      return {
        ...base,
        type: "activity",
        label: "Review completed",
        detail: item.review,
      };
    case "contextCompaction":
      return {
        ...base,
        type: "activity",
        label: "Context compacted",
      };
    case "imageView":
      {
        const asset = context
          ? context.registry.registerFile({
              conversationId: context.conversationId,
              itemId: context.itemId,
              sourceKey: "image-view",
              filePath: item.path,
              allowedRoots: [context.cwd],
            })
          : null;
      return {
        ...base,
        type: "activity",
        label: "Viewed image",
        detail: item.path,
        ...(asset ? { assets: [asset] } : {}),
      };
      }
    case "imageGeneration": {
      const assets: TimelineAsset[] = [];
      if (context) {
        let asset = null;
        if (item.savedPath) {
          asset = context.registry.registerFile({
            conversationId: context.conversationId,
            itemId: context.itemId,
            sourceKey: "generated-image",
            filePath: item.savedPath,
            allowedRoots: [context.cwd, path.dirname(item.savedPath)],
            purpose: "output",
          });
        }
        if (!asset && "result" in item && item.result?.trim()) {
          try {
            asset = context.registry.registerInline({
              conversationId: context.conversationId,
              itemId: context.itemId,
              sourceKey: "generated-image",
              data: Buffer.from(item.result, "base64"),
              purpose: "output",
            });
          } catch {
            asset = null;
          }
        }
        if (asset) assets.push(asset);
      }
      return {
        ...base,
        type: "imageGeneration",
        prompt: item.revisedPrompt ?? null,
        failure: item.failure?.type ?? null,
        assets,
      };
    }
    default:
      return {
        ...base,
        type: "activity",
        label: item.type,
        detail: stringify(item),
      };
  }
}
