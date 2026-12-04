import type { FastifyInstance } from "fastify";
import {
  createWorktreeInputSchema,
  importRepositoryInputSchema,
  renameRepositoryInputSchema,
  type RepositorySummary,
} from "@canopy-studio/contracts";
import {
  createWorktree,
  inspectRepository,
  listLocalBranches,
  listWorktrees,
} from "@canopy-studio/git-service";
import type { CanopyStudioStore } from "@canopy-studio/storage";
import { withRepositoryOperation } from "../services/worktree-operations";

export function registerRepositoryRoutes(
  app: FastifyInstance,
  deps: { store: CanopyStudioStore },
): void {
  const { store } = deps;
  const withDisplayNames = (worktrees: RepositorySummary["worktrees"]) =>
    worktrees.map((worktree) => ({
      ...worktree,
      displayName:
        store.getWorktreePreference(worktree.path)?.displayName ?? null,
    }));

  app.get("/api/repositories", async (): Promise<RepositorySummary[]> => {
    const repositories = store.listRepositories();
    return Promise.all(
      repositories.map(async (repository) => {
        try {
          return {
            ...repository,
            worktrees: withDisplayNames(
              await listWorktrees(repository.rootPath),
            ),
          };
        } catch {
          return { ...repository, worktrees: [] };
        }
      }),
    );
  });

  app.post("/api/repositories/import", async (request, reply) => {
    const input = importRepositoryInputSchema.parse(request.body);
    try {
      const repository = await inspectRepository(input.path);
      const stored = store.saveRepository(repository);
      return {
        ...stored,
        worktrees: withDisplayNames(repository.worktrees),
      } satisfies RepositorySummary;
    } catch (error) {
      return reply.code(400).send({
        message:
          error instanceof Error ? error.message : "Unable to inspect repository.",
      });
    }
  });

  app.delete("/api/repositories/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!store.getRepository(id)) {
      return reply.code(404).send({ message: "Repository not found." });
    }
    store.deleteRepository(id);
    return { ok: true };
  });

  app.get("/api/repositories/:id/branches", async (request, reply) => {
    const { id } = request.params as { id: string };
    const repository = store.getRepository(id);
    if (!repository) {
      return reply.code(404).send({ message: "Repository not found." });
    }
    return listLocalBranches(repository.rootPath);
  });

  app.put("/api/repositories/:id/rename", async (request, reply) => {
    const { id } = request.params as { id: string };
    const input = renameRepositoryInputSchema.parse({
      ...(request.body as object),
      repositoryId: id,
    });
    const repository = store.renameRepository(input.repositoryId, input.name);
    if (!repository) {
      return reply.code(404).send({ message: "Repository not found." });
    }
    return {
      ...repository,
      worktrees: withDisplayNames(
        await listWorktrees(repository.rootPath),
      ),
    } satisfies RepositorySummary;
  });

  app.post("/api/worktrees", async (request, reply) => {
    const input = createWorktreeInputSchema.parse(request.body);
    const repository = store.getRepository(input.repositoryId);
    if (!repository) {
      return reply.code(404).send({ message: "Repository not found." });
    }
    try {
      const worktrees = await withRepositoryOperation(
        repository.rootPath,
        () =>
          createWorktree({
            repositoryPath: repository.rootPath,
            path: input.path,
            branch: input.branch,
            baseRef: input.baseRef,
          }),
      );
      const created = worktrees.find(
        (worktree) =>
          worktree.path === input.path ||
          worktree.branchName === input.branch,
      );
      if (created && input.displayName) {
        const preference = store.getWorktreePreference(created.path);
        store.saveWorktreePreference({
          worktreePath: created.path,
          displayName: input.displayName,
          lastThreadId: preference?.lastThreadId ?? null,
          launchProfile: preference?.launchProfile ?? null,
          model: preference?.model ?? null,
          sandbox: preference?.sandbox ?? null,
          approvalPolicy: preference?.approvalPolicy ?? null,
        });
      }
      return { worktrees: withDisplayNames(worktrees) };
    } catch (error) {
      return reply.code(400).send({
        message:
          error instanceof Error ? error.message : "Unable to create worktree.",
      });
    }
  });

}
