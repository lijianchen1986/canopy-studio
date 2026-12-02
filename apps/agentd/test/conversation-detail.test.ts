import { describe, expect, it, vi } from "vitest";
import { CodexManager } from "../src/services/codex-manager";

function managerWithThreadTurns(listThreadTurns: ReturnType<typeof vi.fn>) {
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
        cwd: "C:\\repo",
        name: "New conversation",
        preview: "",
        status: { type: "idle" },
        createdAt: 1_700_000_000,
        updatedAt: 1_700_000_001,
      },
    }),
    listThreadTurns,
  };
  return manager;
}

describe("conversation detail loading", () => {
  it("treats a thread before its first user message as an empty conversation", async () => {
    const manager = managerWithThreadTurns(
      vi.fn().mockRejectedValue(
        new Error(
          "thread thread-1 is not materialized yet; thread/turns/list is unavailable before first user message (-32600)",
        ),
      ),
    );

    await expect(
      manager.getConversationDetail("thread-1", "repo-1", { limit: 5 }),
    ).resolves.toMatchObject({
      conversation: {
        id: "thread-1",
        repositoryId: "repo-1",
        worktreePath: "C:\\repo",
      },
      timeline: [],
      olderCursor: null,
      hasMore: false,
    });
  });

  it("still surfaces unrelated conversation loading failures", async () => {
    const manager = managerWithThreadTurns(
      vi.fn().mockRejectedValue(new Error("unexpected runtime failure")),
    );

    await expect(
      manager.getConversationDetail("thread-1", "repo-1"),
    ).rejects.toThrow("unexpected runtime failure");
  });
});
