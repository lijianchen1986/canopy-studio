import path from "node:path";
import type { FastifyInstance } from "fastify";
import {
  mergeWorktreeInputSchema,
  removeWorktreeInputSchema,
  switchWorktreeBranchInputSchema,
  type GitDiffScope,
  type RepositoryWorktreesChangedEvent,
  type SwitchWorktreeBranchResult,
  type WorktreeConversationEvent,
  type WorktreeConversationState,
} from "@canopy-studio/contracts";
import {
  getGitChanges,
  getGitDiff,
  listWorktrees,
  mergeWorktree,
  pullWorktree,
  removeWorktree,
  switchWorktreeBranch,
} from "@canopy-studio/git-service";
import type { CanopyStudioStore } from "@canopy-studio/storage";
import type { CodexManager } from "../services/codex-manager";
import { withRepositoryOperation } from "../services/worktree-operations";

async function resolveWorktree(
  store: CanopyStudioStore,
  repositoryId: string,
  worktreePath: string,
) {
  const repository = store.getRepository(repositoryId);
  if (!repository) return { repository: null, worktree: null };
  const worktrees = await listWorktrees(repository.rootPath);
  return {
    repository,
    worktree:
      worktrees.find(
        (candidate) =>
          path.resolve(candidate.path) === path.resolve(worktreePath),
      ) ?? null,
  };
}

export function registerWorktreeRoutes(
  app: FastifyInstance,
  deps: {
    store: CanopyStudioStore;
    codex: CodexManager;
    broadcastEvent: (
      event: RepositoryWorktreesChangedEvent | WorktreeConversationEvent,
    ) => void;
  },
): void {
  const { store, codex, broadcastEvent } = deps;

  app.get("/api/repositories/:id/worktrees/changes", async (request, reply) => {
    const { id } = request.params as { id: string };
    const { worktreePath } = request.query as { worktreePath?: string };
    if (!worktreePath) {
      return reply.code(400).send({ message: "worktreePath is required." });
    }
    const resolved = await resolveWorktree(store, id, worktreePath);
    if (!resolved.repository || !resolved.worktree) {
      return reply.code(404).send({ message: "Worktree not found." });
    }
    return getGitChanges(resolved.worktree.path);
  });

  app.get("/api/repositories/:id/worktrees/diff", async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = request.query as {
      worktreePath?: string;
      filePath?: string;
      scope?: string;
    };
    if (!query.worktreePath || !query.filePath) {
      return reply.code(400).send({
        message: "worktreePath and filePath are required.",
      });
    }
    const scope = query.scope;
    if (
      scope !== "staged" &&
      scope !== "unstaged" &&
      scope !== "untracked"
    ) {
      return reply.code(400).send({ message: "Invalid diff scope." });
    }
    const resolved = await resolveWorktree(store, id, query.worktreePath);
    if (!resolved.repository || !resolved.worktree) {
      return reply.code(404).send({ message: "Worktree not found." });
    }
    return {
      diff: await getGitDiff({
        worktreePath: resolved.worktree.path,
        filePath: query.filePath,
        scope: scope satisfies GitDiffScope,
      }),
    };
  });

  app.post("/api/repositories/:id/worktrees/pull", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { worktreePath?: unknown };
    if (typeof body.worktreePath !== "string" || !body.worktreePath.trim()) {
      return reply.code(400).send({ message: "worktreePath is required." });
    }
    const resolved = await resolveWorktree(store, id, body.worktreePath);
    if (!resolved.repository || !resolved.worktree) {
      return reply.code(404).send({ message: "Worktree not found." });
    }
    const repository = resolved.repository;
    const worktree = resolved.worktree;
    try {
      return await withRepositoryOperation(
        repository.rootPath,
        async () => {
          if (codex.activeTurnCountForWorktree(worktree.path) > 0) {
            throw new Error(
              "该工作区仍有运行中的任务，请停止或等待任务结束后再拉取。",
            );
          }
          return pullWorktree(worktree.path);
        },
      );
    } catch (error) {
      return reply.code(409).send({
        message:
          error instanceof Error ? error.message : "Unable to pull worktree.",
      });
    }
  });

  app.post("/api/repositories/:id/worktrees/merge", async (request, reply) => {
    const { id } = request.params as { id: string };
    const input = mergeWorktreeInputSchema.parse({
      ...(request.body as object),
      repositoryId: id,
    });
    const resolved = await resolveWorktree(
      store,
      input.repositoryId,
      input.sourceWorktreePath,
    );
    if (!resolved.repository || !resolved.worktree) {
      return reply.code(404).send({ message: "Source worktree not found." });
    }
    const repository = resolved.repository;
    const worktree = resolved.worktree;
    try {
      return await withRepositoryOperation(
        repository.rootPath,
        () =>
          mergeWorktree({
            repositoryPath: repository.rootPath,
            sourceWorktreePath: worktree.path,
            targetBranch: input.targetBranch,
          }),
      );
    } catch (error) {
      return reply.code(409).send({
        message:
          error instanceof Error ? error.message : "Unable to merge worktree.",
      });
    }
  });

  app.post(
    "/api/repositories/:id/worktrees/remove",
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const input = removeWorktreeInputSchema.parse({
        ...(request.body as object),
        repositoryId: id,
      });
      const resolved = await resolveWorktree(
        store,
        input.repositoryId,
        input.worktreePath,
      );
      if (!resolved.repository || !resolved.worktree) {
        return reply.code(404).send({ message: "Worktree not found." });
      }
      const repository = resolved.repository;
      const worktree = resolved.worktree;

      try {
        const result = await withRepositoryOperation(
          repository.rootPath,
          async () => {
            const activeTurnCount = codex.activeTurnCountForWorktree(
              worktree.path,
            );
            if (activeTurnCount > 0) {
              throw new Error(
                "该工作区仍有运行中的任务，请停止或等待任务结束后再删除。",
              );
            }
            return removeWorktree({
              repositoryPath: repository.rootPath,
              worktreePath: worktree.path,
              deleteBranch: input.deleteBranch,
              force: input.force,
            });
          },
        );
        store.deleteWorktreePreference(result.worktreePath);
        codex.forgetWorktree(result.worktreePath);
        broadcastEvent({
          type: "repository.worktrees.changed",
          repositoryId: repository.id,
          worktreePath: result.worktreePath,
          action: "removed",
        });
        return result;
      } catch (error) {
        return reply.code(409).send({
          message:
            error instanceof Error
              ? error.message
              : "Unable to remove worktree.",
        });
      }
    },
  );

  app.post(
    "/api/repositories/:id/worktrees/switch-branch",
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const input = switchWorktreeBranchInputSchema.parse({
        ...(request.body as object),
        repositoryId: id,
      });
      const resolved = await resolveWorktree(
        store,
        input.repositoryId,
        input.worktreePath,
      );
      if (!resolved.repository || !resolved.worktree) {
        return reply.code(404).send({ message: "Worktree not found." });
      }
      const repository = resolved.repository;
      const worktree = resolved.worktree;

      try {
        const result = await withRepositoryOperation(
          repository.rootPath,
          async () => {
            if (codex.activeTurnCountForWorktree(worktree.path) > 0) {
              throw new Error(
                "该工作区仍有运行中的任务，请停止或等待任务结束后再切换分支。",
              );
            }
            const switched = await switchWorktreeBranch({
              repositoryPath: repository.rootPath,
              worktreePath: worktree.path,
              branch: input.branch,
            });
            const preference = store.getWorktreePreference(worktree.path);
            const saved = store.saveWorktreePreference({
              worktreePath: worktree.path,
              displayName: preference?.displayName ?? null,
              lastThreadId: null,
              launchProfile: preference?.launchProfile ?? null,
              model: preference?.model ?? null,
              sandbox: preference?.sandbox ?? null,
              approvalPolicy: preference?.approvalPolicy ?? null,
            });
            const conversationState: WorktreeConversationState = {
              conversation: null,
              revision: saved.updatedAt,
            };
            broadcastEvent({
              type: "worktree.conversation",
              repositoryId: repository.id,
              worktreePath: worktree.path,
              ...conversationState,
            });
            broadcastEvent({
              type: "repository.worktrees.changed",
              repositoryId: repository.id,
              worktreePath: worktree.path,
              action: "switched",
            });
            return {
              worktree: switched,
              conversationState,
            } satisfies SwitchWorktreeBranchResult;
          },
        );
        return result;
      } catch (error) {
        return reply.code(409).send({
          message:
            error instanceof Error
              ? error.message
              : "Unable to switch worktree branch.",
        });
      }
    },
  );
}
