import path from "node:path";
import type { FastifyInstance } from "fastify";
import {
  archiveConversationInputSchema,
  approvalDecisionSchema,
  createConversationInputSchema,
  selectConversationInputSchema,
  startTurnInputSchema,
  steerTurnInputSchema,
  type ConversationDetail,
  type ConversationSummary,
  type WorktreeConversationEvent,
  type WorktreeConversationState,
} from "@canopy-studio/contracts";
import { listWorktrees } from "@canopy-studio/git-service";
import type { CanopyStudioStore } from "@canopy-studio/storage";
import type { CodexManager } from "../services/codex-manager";
import type { EventRecorder } from "../services/event-recorder";
import { withRepositoryOperation } from "../services/worktree-operations";

function publicAgentError(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : fallback;
  return /(codex|app-server)/i.test(message) ? fallback : message;
}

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

export function registerConversationRoutes(
  app: FastifyInstance,
  deps: {
    store: CanopyStudioStore;
    codex: CodexManager;
    recordEvent: EventRecorder;
    broadcastEvent: (event: WorktreeConversationEvent) => void;
  },
): void {
  const { store, codex, recordEvent, broadcastEvent } = deps;
  const worktreeOperations = new Map<string, Promise<unknown>>();

  const withWorktreeLock = async <T>(
    worktreePath: string,
    operation: () => Promise<T>,
  ): Promise<T> => {
    const key = path.resolve(worktreePath);
    const previous = worktreeOperations.get(key) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(operation);
    worktreeOperations.set(key, current);
    try {
      return await current;
    } finally {
      if (worktreeOperations.get(key) === current) {
        worktreeOperations.delete(key);
      }
    }
  };

  const saveCurrentConversation = (
    worktreePath: string,
    lastThreadId: string | null,
  ) => {
    const preference = store.getWorktreePreference(worktreePath);
    return store.saveWorktreePreference({
      worktreePath,
      displayName: preference?.displayName ?? null,
      lastThreadId,
      launchProfile: preference?.launchProfile ?? null,
      model: preference?.model ?? null,
      sandbox: preference?.sandbox ?? null,
      approvalPolicy: preference?.approvalPolicy ?? null,
    });
  };

  const publishConversationState = (
    repositoryId: string,
    worktreePath: string,
    state: WorktreeConversationState,
  ) => {
    broadcastEvent({
      type: "worktree.conversation",
      repositoryId,
      worktreePath,
      ...state,
    });
  };

  const currentConversationState = async (
    repositoryId: string,
    worktreePath: string,
  ): Promise<WorktreeConversationState> => {
    const preference = store.getWorktreePreference(worktreePath);
    if (preference) {
      if (!preference.lastThreadId) {
        return {
          conversation: null,
          revision: preference.updatedAt,
        };
      }
      try {
        return {
          conversation: await codex.readConversation(
            preference.lastThreadId,
            repositoryId,
          ),
          revision: preference.updatedAt,
        };
      } catch {
        const latest = (
          await codex.listConversations(repositoryId, worktreePath)
        )[0];
        if (!latest) throw new Error("No conversation is available.");
        const saved = saveCurrentConversation(
          worktreePath,
          latest.codexThreadId,
        );
        return { conversation: latest, revision: saved.updatedAt };
      }
    }

    const latest = (
      await codex.listConversations(repositoryId, worktreePath)
    )[0];
    if (!latest) {
      return { conversation: null, revision: "uninitialized" };
    }
    const saved = saveCurrentConversation(
      worktreePath,
      latest.codexThreadId,
    );
    return { conversation: latest, revision: saved.updatedAt };
  };

  const ensureConversation = async (
    repositoryId: string,
    worktreePath: string,
  ): Promise<ConversationSummary> => {
    const preference = store.getWorktreePreference(worktreePath);
    if (preference?.lastThreadId) {
      try {
        return await codex.readConversation(
          preference.lastThreadId,
          repositoryId,
        );
      } catch {
        const latest = (
          await codex.listConversations(repositoryId, worktreePath)
        )[0];
        if (latest) {
          saveCurrentConversation(worktreePath, latest.codexThreadId);
          return latest;
        }
        throw new Error("No conversation is available.");
      }
    }

    if (!preference) {
      const latest = (
        await codex.listConversations(repositoryId, worktreePath)
      )[0];
      if (latest) {
        saveCurrentConversation(worktreePath, latest.codexThreadId);
        return latest;
      }
    }

    const conversation = await codex.createThread(repositoryId, worktreePath);
    const saved = saveCurrentConversation(
      worktreePath,
      conversation.codexThreadId,
    );
    publishConversationState(repositoryId, worktreePath, {
      conversation,
      revision: saved.updatedAt,
    });
    return conversation;
  };

  app.get("/api/conversations", async (request, reply) => {
    const query = request.query as {
      worktreePath?: string;
      repositoryId?: string;
    };
    if (!query.worktreePath || !query.repositoryId) return [];
    const { repository, worktree } = await resolveWorktree(
      store,
      query.repositoryId,
      query.worktreePath,
    );
    if (!repository || !worktree) {
      return reply.code(400).send({
        message: "The selected path is not a worktree of this repository.",
      });
    }
    return codex.listConversations(repository.id, worktree.path);
  });

  app.get("/api/worktrees/current-conversation", async (request, reply) => {
    const query = request.query as {
      worktreePath?: string;
      repositoryId?: string;
    };
    if (!query.worktreePath || !query.repositoryId) {
      return reply.code(400).send({ message: "Missing worktree selection." });
    }
    const { repository, worktree } = await resolveWorktree(
      store,
      query.repositoryId,
      query.worktreePath,
    );
    if (!repository || !worktree) {
      return reply.code(400).send({
        message: "The selected path is not a worktree of this repository.",
      });
    }

    try {
      return (await currentConversationState(
        repository.id,
        worktree.path,
      )) satisfies WorktreeConversationState;
    } catch (error) {
      return reply.code(502).send({
        message: publicAgentError(
          error,
          "Unable to load the current conversation.",
        ),
      });
    }
  });

  app.post(
    "/api/worktrees/current-conversation/new",
    async (request, reply) => {
      const input = createConversationInputSchema.parse(request.body);
      const { repository, worktree } = await resolveWorktree(
        store,
        input.repositoryId,
        input.worktreePath,
      );
      if (!repository || !worktree) {
        return reply.code(400).send({
          message: "The selected path is not a worktree of this repository.",
        });
      }

      const state = await withWorktreeLock(worktree.path, async () => {
        const saved = saveCurrentConversation(worktree.path, null);
        const next: WorktreeConversationState = {
          conversation: null,
          revision: saved.updatedAt,
        };
        publishConversationState(repository.id, worktree.path, next);
        return next;
      });
      return state;
    },
  );

  app.post(
    "/api/worktrees/current-conversation/select",
    async (request, reply) => {
      const input = selectConversationInputSchema.parse(request.body);
      const { repository, worktree } = await resolveWorktree(
        store,
        input.repositoryId,
        input.worktreePath,
      );
      if (!repository || !worktree) {
        return reply.code(400).send({
          message: "The selected path is not a worktree of this repository.",
        });
      }

      try {
        const state = await withWorktreeLock(worktree.path, async () => {
          const conversation = await codex.readConversation(
            input.conversationId,
            repository.id,
          );
          if (
            path.resolve(conversation.worktreePath) !==
            path.resolve(worktree.path)
          ) {
            throw new Error(
              "The selected conversation does not belong to this worktree.",
            );
          }
          const saved = saveCurrentConversation(
            worktree.path,
            conversation.codexThreadId,
          );
          const next: WorktreeConversationState = {
            conversation,
            revision: saved.updatedAt,
          };
          publishConversationState(repository.id, worktree.path, next);
          return next;
        });
        return state;
      } catch (error) {
        return reply.code(404).send({
          message: publicAgentError(
            error,
            "Unable to select the conversation.",
          ),
        });
      }
    },
  );

  app.post("/api/conversations", async (request, reply) => {
    const input = createConversationInputSchema.parse(request.body);
    const { repository, worktree } = await resolveWorktree(
      store,
      input.repositoryId,
      input.worktreePath,
    );
    if (!repository || !worktree) {
      return reply.code(400).send({
        message: "The selected path is not a worktree of this repository.",
      });
    }

    try {
      const conversation = await withWorktreeLock(worktree.path, () =>
        ensureConversation(repository.id, worktree.path),
      );
      return conversation;
    } catch (error) {
      return reply.code(502).send({
        message: publicAgentError(
          error,
          "Unable to start an agent conversation.",
        ),
      });
    }
  });

  app.get("/api/conversations/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = request.query as {
      repositoryId?: string;
      cursor?: string;
      limit?: string;
    };
    const limit = query.limit ? Number(query.limit) : 5;
    if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
      return reply
        .code(400)
        .send({ message: "Invalid conversation history size." });
    }
    try {
      return (await codex.getConversationDetail(
        id,
        query.repositoryId ?? "",
        {
          cursor: query.cursor || null,
          limit,
        },
      )) satisfies ConversationDetail;
    } catch (error) {
      return reply.code(404).send({
        message: publicAgentError(error, "Conversation not found."),
      });
    }
  });

  app.post(
    "/api/conversations/:id/archive",
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const input = archiveConversationInputSchema.parse(request.body);
      const { repository, worktree } = await resolveWorktree(
        store,
        input.repositoryId,
        input.worktreePath,
      );
      if (!repository || !worktree) {
        return reply.code(404).send({ message: "Worktree not found." });
      }

      try {
        const state = await withWorktreeLock(worktree.path, async () => {
          const conversation = await codex.readConversation(
            id,
            repository.id,
          );
          if (
            path.resolve(conversation.worktreePath) !==
            path.resolve(worktree.path)
          ) {
            throw new Error(
              "The conversation does not belong to this worktree.",
            );
          }
          await codex.archiveConversation(id);
          const preference = store.getWorktreePreference(worktree.path);
          if (preference?.lastThreadId === id) {
            saveCurrentConversation(worktree.path, null);
          }
          const next = await currentConversationState(
            repository.id,
            worktree.path,
          );
          publishConversationState(repository.id, worktree.path, next);
          return next;
        });
        return state satisfies WorktreeConversationState;
      } catch (error) {
        return reply.code(409).send({
          message:
            error instanceof Error ? error.message : "Unable to archive conversation.",
        });
      }
    },
  );

  app.get(
    "/api/conversations/:id/items/:itemId",
    async (request, reply) => {
      const { id, itemId } = request.params as {
        id: string;
        itemId: string;
      };
      const query = request.query as { turnId?: string };
      if (!query.turnId) {
        return reply.code(400).send({ message: "Missing turn id." });
      }
      try {
        return await codex.getConversationItem(id, query.turnId, itemId);
      } catch (error) {
        return reply.code(404).send({
          message: publicAgentError(error, "Conversation item not found."),
        });
      }
    },
  );

  app.get(
    "/api/conversations/:id/turns/:turnId/items",
    async (request, reply) => {
      const { id, turnId } = request.params as {
        id: string;
        turnId: string;
      };
      const query = request.query as {
        cursor?: string;
        limit?: string;
      };
      const limit = query.limit ? Number(query.limit) : 100;
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
        return reply
          .code(400)
          .send({ message: "Invalid turn process page size." });
      }
      try {
        return await codex.getConversationTurnProcess(id, turnId, {
          cursor: query.cursor || null,
          limit,
        });
      } catch (error) {
        return reply.code(404).send({
          message: publicAgentError(error, "Conversation turn not found."),
        });
      }
    },
  );

  app.post("/api/conversations/:id/turns", async (request, reply) => {
    const { id } = request.params as { id: string };
    const input = startTurnInputSchema.parse(request.body);
    try {
      const conversation = await codex.readConversation(id);
      const repository = store.getRepository(conversation.repositoryId);
      return await withRepositoryOperation(
        repository?.rootPath ?? conversation.worktreePath,
        () => codex.startTurn(conversation, input.text),
      );
    } catch (error) {
      const message =
        publicAgentError(error, "Unable to start the agent turn.");
      recordEvent(id, {
        type: "error",
        conversationId: id,
        payload: { message },
      });
      return reply.code(502).send({ message });
    }
  });

  app.post("/api/conversations/:id/turns/steer", async (request, reply) => {
    const { id } = request.params as { id: string };
    const input = steerTurnInputSchema.parse(request.body);
    try {
      const conversation = await codex.readConversation(id);
      return await codex.steerTurn(
        conversation,
        input.text,
        input.expectedTurnId,
      );
    } catch (error) {
      const message = publicAgentError(
        error,
        "The active turn is no longer available for steering.",
      );
      return reply.code(409).send({ message });
    }
  });

  app.post("/api/conversations/:id/interrupt", async (request, reply) => {
    const { id } = request.params as { id: string };
    const { turnId } = request.body as { turnId: string };
    try {
      const conversation = await codex.readConversation(id);
      return await codex.interrupt(conversation, turnId);
    } catch (error) {
      return reply.code(404).send({
        message: publicAgentError(error, "Conversation not found."),
      });
    }
  });

  app.post("/api/conversations/:id/approvals/:requestId", async (request, reply) => {
    const { id, requestId } = request.params as {
      id: string;
      requestId: string;
    };
    const input = approvalDecisionSchema.parse(request.body);
    try {
      const conversation = await codex.readConversation(id);
      codex.respondApproval(conversation, requestId, input.decision);
      return { ok: true };
    } catch (error) {
      return reply.code(409).send({
        message: publicAgentError(error, "Approval request not found."),
      });
    }
  });
}
