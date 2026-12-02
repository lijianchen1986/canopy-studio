import { describe, expect, it, vi } from "vitest";
import { CodexManager } from "../src/services/codex-manager";

describe("conversation turn status", () => {
  it("keeps interrupted turn status in summarized history", async () => {
    const listThreadTurns = vi.fn().mockResolvedValue({
      data: [
        {
          id: "turn-1",
          rootTurnId: null,
          itemsView: "summary",
          status: "interrupted",
          error: {
            message: "Response stream disconnected.",
            codexErrorInfo: {
              responseStreamDisconnected: { httpStatusCode: null },
            },
            additionalDetails: "Reconnect and continue the task.",
            misalignment: null,
          },
          items: [
            {
              type: "userMessage",
              id: "user-1",
              clientId: null,
              content: [
                {
                  type: "text",
                  text: "Continue the implementation.",
                  text_elements: [],
                },
              ],
            },
          ],
          startedAt: 100,
          completedAt: 200,
          durationMs: 100_000,
        },
      ],
      nextCursor: null,
      backwardsCursor: null,
    });
    const manager = new CodexManager(vi.fn() as never);
    const internals = manager as unknown as {
      client: {
        ensureStarted: ReturnType<typeof vi.fn>;
        readThread: ReturnType<typeof vi.fn>;
        listThreadTurns: typeof listThreadTurns;
      };
    };
    internals.client = {
      ensureStarted: vi.fn().mockResolvedValue(undefined),
      readThread: vi.fn().mockResolvedValue({
        thread: {
          id: "thread-1",
          name: "Interrupted conversation",
          preview: "Continue",
          cwd: "C:\\repo",
          status: { type: "idle" },
          createdAt: 100,
          updatedAt: 200,
        },
      }),
      listThreadTurns,
    };

    const detail = await manager.getConversationDetail(
      "thread-1",
      "repo-1",
      { limit: 5 },
    );

    expect(detail.timeline).toHaveLength(1);
    expect(detail.timeline[0]).toMatchObject({
      id: "user-1",
      type: "userMessage",
      summaryOnly: true,
      turnStatus: "interrupted",
      turnError: {
        message: "Response stream disconnected.",
        codexErrorInfo: {
          responseStreamDisconnected: { httpStatusCode: null },
        },
        additionalDetails: "Reconnect and continue the task.",
      },
    });
  });
});
