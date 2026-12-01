import path from "node:path";
import type { FastifyInstance } from "fastify";
import {
  mergeWorktreeInputSchema,
  type GitDiffScope,
} from "@canopy-studio/contracts";
import {
  getGitChanges,
  getGitDiff,
  listWorktrees,
  mergeWorktree,
} from "@canopy-studio/git-service";
import type { CanopyStudioStore } from "@canopy-studio/storage";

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
  deps: { store: CanopyStudioStore },
): void {
  const { store } = deps;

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
    try {
      return await mergeWorktree({
        repositoryPath: resolved.repository.rootPath,
        sourceWorktreePath: resolved.worktree.path,
        targetBranch: input.targetBranch,
      });
    } catch (error) {
      return reply.code(409).send({
        message:
          error instanceof Error ? error.message : "Unable to merge worktree.",
      });
    }
  });
}
