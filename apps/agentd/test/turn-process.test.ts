import { describe, expect, it, vi } from "vitest";
import type { CodexV2 } from "@canopy-studio/codex-protocol";
import { CodexManager } from "../src/services/codex-manager";

describe("conversation turn process", () => {
  it("loads only one turn and keeps verbose output deferred", async () => {
    const command: CodexV2.ThreadItemEntry = {
      turnId: "turn-1",
      startedAtMs: 100,
      completedAtMs: 200,
      outputDeferred: true,
      item: {
        type: "commandExecution",
        id: "command-1",
        command: "pnpm test",
        cwd: "C:\\repo",
        status: "completed",
        commandActions: [],
        aggregatedOutput: "",
        exitCode: 0,
        durationMs: 100,
      },
    };
    const listThreadItems = vi.fn().mockResolvedValue({
      data: [command],
      nextCursor: "next-page",
      backwardsCursor: null,
    });
    const manager = new CodexManager(vi.fn() as never);
    const internals = manager as unknown as {
      client: {
        ensureStarted: ReturnType<typeof vi.fn>;
        readThread: ReturnType<typeof vi.fn>;
        listThreadItems: typeof listThreadItems;
      };
    };
    internals.client = {
      ensureStarted: vi.fn().mockResolvedValue(undefined),
      readThread: vi.fn().mockResolvedValue({
        thread: {
          id: "thread-1",
          cwd: "C:\\repo",
        },
      }),
      listThreadItems,
    };

    const page = await manager.getConversationTurnProcess(
      "thread-1",
      "turn-1",
      { cursor: "page-1", limit: 100 },
    );

    expect(listThreadItems).toHaveBeenCalledWith({
      threadId: "thread-1",
      turnId: "turn-1",
      cursor: "page-1",
      limit: 100,
      sortDirection: "asc",
      deferOutput: {
        commandExecution: true,
        mcpToolCall: true,
      },
    });
    expect(page).toMatchObject({
      nextCursor: "next-page",
      hasMore: true,
      timeline: [
        {
          id: "command-1",
          turnId: "turn-1",
          type: "commandExecution",
          output: "",
          detailLoaded: false,
        },
      ],
    });
  });

  it("falls back when the runtime rejects deferred outputs", async () => {
    const listThreadItems = vi
      .fn()
      .mockRejectedValueOnce(
        new Error(
          "thread/items/list.deferOutput.commandExecution requires experimentalApi capability",
        ),
      )
      .mockResolvedValueOnce({
        data: [],
        nextCursor: null,
        backwardsCursor: null,
      });
    const manager = new CodexManager(vi.fn() as never);
    const internals = manager as unknown as {
      client: {
        ensureStarted: ReturnType<typeof vi.fn>;
        readThread: ReturnType<typeof vi.fn>;
        listThreadItems: typeof listThreadItems;
      };
    };
    internals.client = {
      ensureStarted: vi.fn().mockResolvedValue(undefined),
      readThread: vi.fn().mockResolvedValue({
        thread: {
          id: "thread-1",
          cwd: "C:\\repo",
        },
      }),
      listThreadItems,
    };

    await expect(
      manager.getConversationTurnProcess("thread-1", "turn-1"),
    ).resolves.toMatchObject({
      timeline: [],
      nextCursor: null,
      hasMore: false,
    });
    expect(listThreadItems).toHaveBeenCalledTimes(2);
    expect(listThreadItems.mock.calls[1][0]).not.toHaveProperty(
      "deferOutput",
    );
  });
});
