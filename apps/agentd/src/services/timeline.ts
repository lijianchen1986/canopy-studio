import type { TimelineItem } from "@canopy-studio/contracts";
import type { CodexV2 } from "@canopy-studio/codex-protocol";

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
  };

  switch (item.type) {
    case "userMessage": {
      const text = item.content
        .flatMap((content) => {
          if (content.type === "text") return [content.text];
          if (content.type === "localImage") return [`[Image: ${content.path}]`];
          if (content.type === "image" && "url" in content) {
            return [`[Image: ${content.url}]`];
          }
          return [];
        })
        .join("\n");
      return { ...base, type: "userMessage", text };
    }
    case "agentMessage":
      return { ...base, type: "agentMessage", text: item.text };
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
        output: item.aggregatedOutput ?? "",
        exitCode: item.exitCode,
        durationMs: item.durationMs,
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
          diff: change.diff,
        })),
      };
    case "mcpToolCall":
      return {
        ...base,
        type: "toolCall",
        name: `${item.server}.${item.tool}`,
        detail: item.error?.message ?? "MCP tool call",
        arguments: stringify(item.arguments),
        result: stringify(item.result ?? item.error),
      };
    case "dynamicToolCall":
      return {
        ...base,
        type: "toolCall",
        name: item.namespace ? `${item.namespace}.${item.tool}` : item.tool,
        detail: "Dynamic tool call",
        arguments: stringify(item.arguments),
        result: stringify(item.contentItems),
      };
    case "functionCallOutput":
      return {
        ...base,
        type: "toolCall",
        name: item.namespace ? `${item.namespace}.${item.name}` : item.name,
        detail: "Tool output",
        result: stringify(item.output),
      };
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
      return {
        ...base,
        type: "activity",
        label: "Viewed image",
        detail: item.path,
      };
    case "imageGeneration":
      return {
        ...base,
        type: "activity",
        label: "Generated image",
        detail: stringify(item),
      };
    default:
      return {
        ...base,
        type: "activity",
        label: item.type,
        detail: stringify(item),
      };
  }
}
