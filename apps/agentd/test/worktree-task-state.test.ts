import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CodexManager } from "../src/services/codex-manager";

describe("worktree task state", () => {
  it("counts active turns by worktree and forgets removed worktrees", () => {
    const manager = new CodexManager(vi.fn() as never);
    const worktreePath = path.resolve("test-worktree");
    const internals = manager as unknown as {
      activeTurnThreads: Map<string, string>;
      threadCwd: Map<string, string>;
      loadedThreads: Set<string>;
      conversationIdByThread: Map<string, string>;
    };
    internals.threadCwd.set("thread-1", worktreePath);
    internals.activeTurnThreads.set("turn-1", "thread-1");
    internals.loadedThreads.add("thread-1");
    internals.conversationIdByThread.set("thread-1", "thread-1");

    expect(manager.activeTurnCountForWorktree(worktreePath)).toBe(1);

    manager.forgetWorktree(worktreePath);

    expect(manager.activeTurnCountForWorktree(worktreePath)).toBe(0);
    expect(internals.threadCwd.has("thread-1")).toBe(false);
    expect(internals.loadedThreads.has("thread-1")).toBe(false);
    expect(internals.conversationIdByThread.has("thread-1")).toBe(false);
  });
});
