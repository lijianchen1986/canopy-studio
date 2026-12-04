import type { FastifyInstance } from "fastify";
import type {
  TaskCenterItem,
  TaskCenterSnapshot,
  TaskCenterStatus,
} from "@canopy-studio/contracts";
import { listWorktrees } from "@canopy-studio/git-service";
import type { CanopyStudioStore } from "@canopy-studio/storage";
import type { CodexManager } from "../services/codex-manager";

const taskStatusPriority: Record<TaskCenterStatus, number> = {
  approval: 0,
  error: 1,
  running: 2,
  completed: 3,
  idle: 4,
};

export function registerTaskRoutes(
  app: FastifyInstance,
  deps: {
    store: CanopyStudioStore;
    codex: CodexManager;
  },
): void {
  const { store, codex } = deps;

  app.get("/api/tasks", async (): Promise<TaskCenterSnapshot> => {
    const activeTurns = new Map(
      codex
        .activeTurnSnapshots()
        .map((turn) => [turn.conversationId, turn] as const),
    );
    const approvals = new Map(
      codex
        .pendingApprovalSnapshots()
        .map((approval) => [approval.conversationId, approval] as const),
    );
    const items: TaskCenterItem[] = [];

    for (const repository of store.listRepositories()) {
      let worktrees;
      try {
        worktrees = await listWorktrees(repository.rootPath);
      } catch {
        continue;
      }
      for (const worktree of worktrees) {
        let conversations;
        try {
          conversations = await codex.listConversations(
            repository.id,
            worktree.path,
          );
        } catch {
          continue;
        }
        const worktreeName =
          store.getWorktreePreference(worktree.path)?.displayName?.trim() ||
          worktree.branchName;
        const worktreeTasks = conversations.map((conversation) => {
          const activeTurn = activeTurns.get(conversation.id);
          const approval = approvals.get(conversation.id);
          const readState = store.getConversationReadState(conversation.id);
          const updatedAtMs = Date.parse(conversation.updatedAt);
          const unread = Boolean(
            readState &&
              Number.isFinite(updatedAtMs) &&
              updatedAtMs > Date.parse(readState.lastReadAt),
          );
          const status: TaskCenterStatus = approval
            ? "approval"
            : conversation.status === "error"
              ? "error"
              : activeTurn || conversation.status === "running"
                ? "running"
                : "completed";
          return {
            conversationId: conversation.id,
            codexThreadId: conversation.codexThreadId,
            conversation,
            status,
            unread,
            activeTurnId: activeTurn?.turnId ?? null,
            approval: approval
              ? {
                  requestId: approval.requestId,
                  kind: approval.kind,
                  command: approval.command,
                  cwd: approval.cwd,
                  reason: approval.reason,
                }
              : null,
          };
        });
        const latest = [...worktreeTasks].sort((left, right) => {
          const priority =
            taskStatusPriority[left.status] -
            taskStatusPriority[right.status];
          if (priority !== 0) return priority;
          if (left.unread !== right.unread) return left.unread ? -1 : 1;
          return (
            Date.parse(right.conversation.updatedAt) -
            Date.parse(left.conversation.updatedAt)
          );
        })[0];
        const latestUserMessage = latest
          ? await codex
              .getLatestUserMessage(latest.conversation.id)
              .catch(() => null)
          : null;
        items.push({
          conversationId: latest?.conversation.id ?? null,
          codexThreadId: latest?.conversation.codexThreadId ?? null,
          repositoryId: repository.id,
          repositoryName: repository.name,
          worktreePath: worktree.path,
          worktreeName,
          branchName: worktree.branchName,
          title: latestUserMessage || latest?.conversation.title || "",
          status: latest?.status ?? "idle",
          updatedAt: latest?.conversation.updatedAt ?? null,
          unread: worktreeTasks.some((task) => task.unread),
          activeTurnId: latest?.activeTurnId ?? null,
          approval: latest?.approval ?? null,
          worktreeStats: {
            conversations: worktreeTasks.length,
            approvals: worktreeTasks.filter(
              (task) => task.status === "approval",
            ).length,
            errors: worktreeTasks.filter((task) => task.status === "error")
              .length,
            running: worktreeTasks.filter(
              (task) => task.status === "running",
            ).length,
            unread: worktreeTasks.filter((task) => task.unread).length,
          },
        });
      }
    }

    items.sort((left, right) => {
      const priority =
        taskStatusPriority[left.status] - taskStatusPriority[right.status];
      if (priority !== 0) return priority;
      if (left.unread !== right.unread) return left.unread ? -1 : 1;
      const leftUpdatedAt = left.updatedAt ? Date.parse(left.updatedAt) : 0;
      const rightUpdatedAt = right.updatedAt ? Date.parse(right.updatedAt) : 0;
      return rightUpdatedAt - leftUpdatedAt;
    });
    const limited = items.slice(0, 80);
    return {
      items: limited,
      counts: {
        attention: limited.reduce(
          (count, item) =>
            count +
            item.worktreeStats.approvals +
            item.worktreeStats.errors +
            item.worktreeStats.unread,
          0,
        ),
        approvals: limited.reduce(
          (count, item) => count + item.worktreeStats.approvals,
          0,
        ),
        errors: limited.reduce(
          (count, item) => count + item.worktreeStats.errors,
          0,
        ),
        running: limited.reduce(
          (count, item) => count + item.worktreeStats.running,
          0,
        ),
        unread: limited.reduce(
          (count, item) => count + item.worktreeStats.unread,
          0,
        ),
      },
      generatedAt: new Date().toISOString(),
    };
  });

  app.post(
    "/api/tasks/:conversationId/read",
    async (request): Promise<{ ok: true }> => {
      const { conversationId } = request.params as { conversationId: string };
      store.markConversationRead(conversationId);
      return { ok: true };
    },
  );
}
