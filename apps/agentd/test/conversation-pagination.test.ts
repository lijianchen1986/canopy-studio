import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import type { CodexManager } from "../src/services/codex-manager";
import type { CanopyStudioStore } from "@canopy-studio/storage";
import { registerConversationRoutes } from "../src/routes/conversations";

function routeApp(
  getConversationDetail = vi.fn(),
  getConversationItem = vi.fn(),
  getConversationTurnProcess = vi.fn(),
) {
  const app = Fastify();
  registerConversationRoutes(app, {
    store: {} as CanopyStudioStore,
    codex: {
      getConversationDetail,
      getConversationItem,
      getConversationTurnProcess,
    } as unknown as CodexManager,
    recordEvent: vi.fn() as never,
    broadcastEvent: vi.fn(),
  });
  return {
    app,
    getConversationDetail,
    getConversationItem,
    getConversationTurnProcess,
  };
}

describe("conversation history pagination", () => {
  it("passes opaque cursors and page size to the Codex manager", async () => {
    const getConversationDetail = vi.fn().mockResolvedValue({
      conversation: { id: "thread-1" },
      timeline: [],
      olderCursor: "older-page",
      hasMore: true,
    });
    const { app } = routeApp(getConversationDetail);

    const response = await app.inject({
      method: "GET",
      url: "/api/conversations/thread-1?repositoryId=repo-1&cursor=page%2B1&limit=5",
    });

    expect(response.statusCode).toBe(200);
    expect(getConversationDetail).toHaveBeenCalledWith("thread-1", "repo-1", {
      cursor: "page+1",
      limit: 5,
    });
    expect(response.json()).toMatchObject({
      olderCursor: "older-page",
      hasMore: true,
    });
  });

  it("rejects invalid page sizes before calling Codex", async () => {
    const getConversationDetail = vi.fn();
    const { app } = routeApp(getConversationDetail);

    const response = await app.inject({
      method: "GET",
      url: "/api/conversations/thread-1?repositoryId=repo-1&limit=500",
    });

    expect(response.statusCode).toBe(400);
    expect(getConversationDetail).not.toHaveBeenCalled();
  });

  it("loads one full item on demand", async () => {
    const getConversationItem = vi.fn().mockResolvedValue({
      id: "item-1",
      turnId: "turn-1",
      type: "commandExecution",
      command: "npm test",
      cwd: "C:\\repo",
      output: "full output",
      exitCode: 0,
      durationMs: 100,
      detailLoaded: true,
      startedAt: new Date().toISOString(),
      status: "completed",
    });
    const { app } = routeApp(vi.fn(), getConversationItem);

    const response = await app.inject({
      method: "GET",
      url: "/api/conversations/thread-1/items/item-1?turnId=turn-1",
    });

    expect(response.statusCode).toBe(200);
    expect(getConversationItem).toHaveBeenCalledWith(
      "thread-1",
      "turn-1",
      "item-1",
    );
    expect(response.json()).toMatchObject({
      output: "full output",
      detailLoaded: true,
    });
  });

  it("loads one paginated turn process on demand", async () => {
    const getConversationTurnProcess = vi.fn().mockResolvedValue({
      timeline: [],
      nextCursor: "turn-page-2",
      hasMore: true,
    });
    const { app } = routeApp(
      vi.fn(),
      vi.fn(),
      getConversationTurnProcess,
    );

    const response = await app.inject({
      method: "GET",
      url: "/api/conversations/thread-1/turns/turn-1/items?cursor=page%2B1&limit=100",
    });

    expect(response.statusCode).toBe(200);
    expect(getConversationTurnProcess).toHaveBeenCalledWith(
      "thread-1",
      "turn-1",
      {
        cursor: "page+1",
        limit: 100,
      },
    );
    expect(response.json()).toMatchObject({
      nextCursor: "turn-page-2",
      hasMore: true,
    });
  });
});
