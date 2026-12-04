import { describe, expect, it } from "vitest";
import type { CodexV2 } from "@canopy-studio/codex-protocol";
import { toTimelineItem } from "../src/services/timeline";

describe("timeline detail loading", () => {
  it("omits command output from the summary timeline", () => {
    const item: CodexV2.ThreadItem = {
      type: "commandExecution",
      id: "command-1",
      command: "npm test",
      cwd: "C:\\repo",
      status: "completed",
      commandActions: [],
      aggregatedOutput: "x".repeat(100_000),
      exitCode: 0,
      durationMs: 10,
    };

    const summary = toTimelineItem(item, "turn-1");
    const full = toTimelineItem(item, "turn-1", {}, undefined, {
      full: true,
    });

    expect(summary).toMatchObject({
      type: "commandExecution",
      output: "",
      detailLoaded: false,
    });
    expect(full).toMatchObject({
      type: "commandExecution",
      output: "x".repeat(100_000),
      detailLoaded: true,
    });
  });

  it("omits file diffs from the summary timeline", () => {
    const item: CodexV2.ThreadItem = {
      type: "fileChange",
      id: "file-1",
      status: "completed",
      changes: [
        {
          path: "src/app.ts",
          kind: { type: "update", move_path: null },
          diff: "@@ -1 +1 @@\n-old\n+new",
        },
      ],
    };

    const summary = toTimelineItem(item, "turn-1");
    const full = toTimelineItem(item, "turn-1", {}, undefined, {
      full: true,
    });

    expect(summary).toMatchObject({
      type: "fileChange",
      changes: [{ path: "src/app.ts", diff: "" }],
      detailLoaded: false,
    });
    expect(full).toMatchObject({
      type: "fileChange",
      changes: [{ path: "src/app.ts", diff: "@@ -1 +1 @@\n-old\n+new" }],
      detailLoaded: true,
    });
  });

  it("marks items returned from summary turns as summary-only", () => {
    const item: CodexV2.ThreadItem = {
      type: "agentMessage",
      id: "agent-1",
      text: "Summary response",
      phase: null,
      memoryCitation: null,
    };

    expect(
      toTimelineItem(item, "turn-1", {}, undefined, { summary: true }),
    ).toMatchObject({
      type: "agentMessage",
      summaryOnly: true,
      phase: null,
    });
    expect(toTimelineItem(item, "turn-1")).not.toHaveProperty("summaryOnly");
  });

  it("preserves interrupted turn status and error details", () => {
    const item: CodexV2.ThreadItem = {
      type: "userMessage",
      id: "user-1",
      clientId: null,
      content: [{ type: "text", text: "Continue", text_elements: [] }],
    };

    expect(
      toTimelineItem(item, "turn-1", {}, undefined, {
        summary: true,
        turnStatus: "interrupted",
        turnError: {
          message: "Response stream disconnected.",
          codexErrorInfo: {
            responseStreamDisconnected: { httpStatusCode: null },
          },
          additionalDetails: "The upstream stream was interrupted.",
          misalignment: null,
        },
      }),
    ).toMatchObject({
      turnStatus: "interrupted",
      turnError: {
        message: "Response stream disconnected.",
        codexErrorInfo: {
          responseStreamDisconnected: { httpStatusCode: null },
        },
        additionalDetails: "The upstream stream was interrupted.",
      },
    });
  });
});
