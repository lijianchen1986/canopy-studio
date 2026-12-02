import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import type { CodexManager } from "../src/services/codex-manager";
import type { CanopyStudioStore } from "@canopy-studio/storage";
import { registerConversationRoutes } from "../src/routes/conversations";

function routeApp(getConversationDetail = vi.fn()) {
  const app = Fastify();
  registerConversationRoutes(app, {
    store: {} as CanopyStudioStore,
    codex: { getConversationDetail } as unknown as CodexManager,
    recordEvent: vi.fn() as never,
    broadcastEvent: vi.fn(),
  });
  return { app, getConversationDetail };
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
      url: "/api/conversations/thread-1?repositoryId=repo-1&cursor=page%2B1&limit=15",
    });

    expect(response.statusCode).toBe(200);
    expect(getConversationDetail).toHaveBeenCalledWith("thread-1", "repo-1", {
      cursor: "page+1",
      limit: 15,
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
});
