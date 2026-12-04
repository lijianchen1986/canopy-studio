import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConversationSummary } from "@canopy-studio/contracts";
import { inspectRepository } from "@canopy-studio/git-service";
import { CanopyStudioStore } from "@canopy-studio/storage";
import { registerTaskRoutes } from "../src/routes/tasks";
import type { CodexManager } from "../src/services/codex-manager";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true }),
    ),
  );
});

function conversation(
  id: string,
  overrides: Partial<ConversationSummary> = {},
): ConversationSummary {
  return {
    id,
    repositoryId: "repository-1",
    worktreePath: "",
    codexThreadId: id,
    title: id,
    status: "idle",
    createdAt: "2026-12-04T05:00:00.000Z",
    updatedAt: "2026-12-04T06:00:00.000Z",
    ...overrides,
  };
}

describe("task center routes", () => {
  it("aggregates approvals, running tasks and completed unread work", async () => {
    const dataDirectory = await fs.mkdtemp(
      path.join(os.tmpdir(), "canopy-tasks-data-"),
    );
    const repositoryPath = await fs.mkdtemp(
      path.join(os.tmpdir(), "canopy-tasks-repository-"),
    );
    temporaryDirectories.push(dataDirectory, repositoryPath);
    execFileSync("git", ["-C", repositoryPath, "init", "--quiet"]);
    execFileSync("git", [
      "-C",
      repositoryPath,
      "-c",
      "user.name=Canopy Studio",
      "-c",
      "user.email=canopy-studio@example.invalid",
      "commit",
      "--allow-empty",
      "-m",
      "init",
      "--quiet",
    ]);

    const store = new CanopyStudioStore(dataDirectory);
    const repository = store.saveRepository(
      await inspectRepository(repositoryPath),
    );
    store.markConversationRead("thread-unread", "2026-12-04T05:30:00.000Z");
    const conversations = [
      conversation("thread-approval", {
        status: "running",
        updatedAt: "2026-12-04T06:10:00.000Z",
      }),
      conversation("thread-running", {
        status: "running",
        updatedAt: "2026-12-04T06:09:00.000Z",
      }),
      conversation("thread-unread", {
        updatedAt: "2026-12-04T06:08:00.000Z",
      }),
    ];
    const codex = {
      listConversations: vi.fn(async () => conversations),
      getLatestUserMessage: vi.fn(async (threadId: string) =>
        threadId === "thread-approval" ? "最新用户输入" : null,
      ),
      activeTurnSnapshots: vi.fn(() => [
        {
          conversationId: "thread-running",
          turnId: "turn-running",
          worktreePath: repositoryPath,
        },
      ]),
      pendingApprovalSnapshots: vi.fn(() => [
        {
          requestId: "approval-1",
          conversationId: "thread-approval",
          kind: "command" as const,
          command: "pnpm test",
          cwd: repositoryPath,
          reason: "Run verification",
          requestedAt: "2026-12-04T06:10:00.000Z",
        },
      ]),
    } as unknown as CodexManager;
    const app = Fastify();
    registerTaskRoutes(app, { store, codex });

    const response = await app.inject({ method: "GET", url: "/api/tasks" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      counts: {
        attention: 2,
        approvals: 1,
        errors: 0,
        running: 1,
        unread: 1,
      },
    });
    expect(response.json().items).toEqual([
      expect.objectContaining({
        conversationId: "thread-approval",
        repositoryName: repository.name,
        worktreePath: path.resolve(repositoryPath),
        title: "最新用户输入",
        status: "approval",
        unread: true,
        approval: expect.objectContaining({
          requestId: "approval-1",
          command: "pnpm test",
        }),
        worktreeStats: {
          conversations: 3,
          approvals: 1,
          errors: 0,
          running: 1,
          unread: 1,
        },
      }),
    ]);

    const read = await app.inject({
      method: "POST",
      url: "/api/tasks/thread-unread/read",
    });
    expect(read.statusCode).toBe(200);
    expect(store.getConversationReadState("thread-unread")).not.toBeNull();

    await app.close();
    store.close();
  });
});
