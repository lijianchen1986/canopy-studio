import type {
  CanopyStudioEvent,
  ConversationSummary,
  EventDraft,
  TimelineItem,
  TurnProcessPage,
} from "@canopy-studio/contracts";
import {
  CodexAppServerClient,
  type CodexNotification,
  type CodexServerRequest,
} from "@canopy-studio/codex-client";
import type { CodexV2 } from "@canopy-studio/codex-protocol";
import path from "node:path";
import { AssetRegistry } from "./assets";
import { toTimelineItem } from "./timeline";

export interface PendingApprovalSnapshot {
  requestId: string;
  conversationId: string;
  kind: "command" | "fileChange";
  command?: string;
  cwd?: string;
  reason?: string;
  requestedAt: string;
}

export interface ActiveTurnSnapshot {
  conversationId: string;
  turnId: string;
  worktreePath: string | null;
}

function isUnsupportedMethodError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("thread/items/list is not supported yet") ||
    message.includes("(-32601)")
  );
}

function isExperimentalCapabilityError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("experimentalApi capability");
}

function isUnmaterializedThreadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("not materialized yet") ||
    message.includes(
      "thread/turns/list is unavailable before first user message",
    )
  );
}

function sameWorktreePath(left: string, right: string): boolean {
  const normalizedLeft = path.resolve(left);
  const normalizedRight = path.resolve(right);
  return process.platform === "win32"
    ? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
    : normalizedLeft === normalizedRight;
}

export class CodexManager {
  private readonly client: CodexAppServerClient;
  private readonly codexYolo: boolean;
  private readonly conversationIdByThread = new Map<string, string>();
  private readonly loadedThreads = new Set<string>();
  private readonly pendingApprovals = new Map<string, PendingApprovalSnapshot>();
  private readonly activeTurnIds = new Set<string>();
  private readonly activeTurnThreads = new Map<string, string>();
  private readonly threadCwd = new Map<string, string>();
  private readonly draftConversations = new Map<string, ConversationSummary>();
  private readonly latestUserMessageCache = new Map<string, string>();
  readonly assets: AssetRegistry;
  private itemListingSupported: boolean | null = null;

  constructor(
    private readonly emit: (
      conversationId: string,
      event: EventDraft,
    ) => CanopyStudioEvent,
    options: {
      codexBin?: string;
      codexYolo?: boolean;
      assets?: AssetRegistry;
    } = {},
  ) {
    this.codexYolo = options.codexYolo ?? false;
    this.assets = options.assets ?? new AssetRegistry();
    this.client = new CodexAppServerClient({
      codexBin: options.codexBin,
      yolo: this.codexYolo,
      onNotification: (notification) => this.handleNotification(notification),
      onServerRequest: (request) => this.handleServerRequest(request),
      onStderr: (line) => console.error(`[codex] ${line}`),
    });
  }

  async createThread(
    repositoryId: string,
    cwd: string,
  ): Promise<ConversationSummary> {
    await this.client.ensureStarted();
    const response = await this.client.startThread({
      cwd,
      approvalPolicy: "on-request",
      sandbox: this.codexYolo ? "danger-full-access" : "workspace-write",
      serviceName: "canopy-studio",
    });
    this.conversationIdByThread.set(response.thread.id, response.thread.id);
    this.threadCwd.set(response.thread.id, response.thread.cwd);
    this.loadedThreads.add(response.thread.id);
    const conversation = this.toConversationSummary(response.thread, repositoryId);
    this.draftConversations.set(conversation.id, conversation);
    return conversation;
  }

  async listConversations(
    repositoryId: string,
    cwd: string,
  ): Promise<ConversationSummary[]> {
    await this.client.ensureStarted();
    const response = await this.client.listThreads({
      cwd,
      limit: 50,
      sortKey: "updated_at",
      sortDirection: "desc",
      sourceKinds: ["cli", "vscode", "appServer"],
    });
    return response.data.map((thread) => {
      this.draftConversations.delete(thread.id);
      this.threadCwd.set(thread.id, thread.cwd);
      return this.toConversationSummary(thread, repositoryId);
    });
  }

  async getLatestUserMessage(threadId: string): Promise<string | null> {
    const cached = this.latestUserMessageCache.get(threadId);
    if (cached) return cached;
    await this.client.ensureStarted();
    try {
      const page = await this.client.listThreadTurns({
        threadId,
        limit: 1,
        sortDirection: "desc",
        itemsView: "summary",
      });
      const turn = page.data[0];
      const userItem = turn
        ? [...turn.items]
            .reverse()
            .find((item) => item.type === "userMessage")
        : undefined;
      if (!turn || !userItem) return null;
      const timelineItem = toTimelineItem(
        userItem,
        turn.id,
        {},
        this.assetContextFor(threadId),
        { summary: true },
      );
      const text =
        timelineItem.type === "userMessage"
          ? timelineItem.text.trim()
          : "";
      if (!text) return null;
      this.latestUserMessageCache.set(threadId, text);
      return text;
    } catch (error) {
      if (
        isUnmaterializedThreadError(error) ||
        isUnsupportedMethodError(error)
      ) {
        return null;
      }
      throw error;
    }
  }

  async getConversationDetail(
    threadId: string,
    repositoryId: string,
    options: { cursor?: string | null; limit?: number } = {},
  ): Promise<{
    conversation: ConversationSummary;
    timeline: TimelineItem[];
    olderCursor: string | null;
    hasMore: boolean;
  }> {
    await this.client.ensureStarted();
    let thread: CodexV2.Thread;
    try {
      ({ thread } = await this.client.readThread({ threadId }));
    } catch (error) {
      const draft = this.draftConversations.get(threadId);
      if (!draft) throw error;
      return {
        conversation:
          repositoryId && repositoryId !== draft.repositoryId
            ? { ...draft, repositoryId }
            : draft,
        timeline: [],
        olderCursor: null,
        hasMore: false,
      };
    }
    this.conversationIdByThread.set(thread.id, thread.id);
    this.threadCwd.set(thread.id, thread.cwd);
    const conversation = this.toConversationSummary(thread, repositoryId);
    this.draftConversations.delete(thread.id);
    try {
      const exchangeLimit = Math.min(20, Math.max(1, options.limit ?? 5));
      const turns: CodexV2.Turn[] = [];
      let cursor = options.cursor ?? null;
      let userMessages = 0;
      let requests = 0;
      while (requests < 20 && userMessages < exchangeLimit) {
        const page = await this.client.listThreadTurns({
          threadId: thread.id,
          cursor,
          limit: exchangeLimit - userMessages,
          sortDirection: "desc",
          itemsView: "summary",
        });
        if (!page.data.length) {
          cursor = null;
          break;
        }
        turns.push(...page.data);
        requests += 1;
        userMessages += page.data
          .flatMap((turn) => turn.items)
          .filter((item) => item.type === "userMessage").length;
        cursor = page.nextCursor;
        if (!cursor) break;
      }
      const timeline = [...turns]
        .reverse()
        .flatMap((turn) => this.timelineItemsForTurn(thread.id, turn));
      return {
        conversation,
        timeline,
        olderCursor: cursor,
        hasMore: Boolean(cursor),
      };
    } catch (error) {
      if (isUnmaterializedThreadError(error)) {
        return {
          conversation,
          timeline: [],
          olderCursor: null,
          hasMore: false,
        };
      }
      if (!isUnsupportedMethodError(error)) throw error;
      return {
        conversation,
        timeline: await this.readTimeline(thread.id, thread.cwd),
        olderCursor: null,
        hasMore: false,
      };
    }
  }

  private timelineItemsForTurn(
    threadId: string,
    turn: CodexV2.Turn,
  ): TimelineItem[] {
    const assetContext = this.assetContextFor(threadId);
    const turnStartedAtMs =
      typeof turn.startedAt === "number" ? turn.startedAt * 1_000 : undefined;
    const turnCompletedAtMs =
      typeof turn.completedAt === "number"
        ? turn.completedAt * 1_000
        : undefined;
    return turn.items.map((item) =>
      toTimelineItem(
        item,
        turn.id,
        {
          startedAtMs: item.startedAtMs ?? turnStartedAtMs,
          completedAtMs: item.completedAtMs ?? turnCompletedAtMs,
        },
        assetContext,
        {
          summary: true,
          turnStatus: turn.status,
          turnError: turn.error,
        },
      ),
    );
  }

  async getConversationTurnProcess(
    threadId: string,
    turnId: string,
    options: { cursor?: string | null; limit?: number } = {},
  ): Promise<TurnProcessPage> {
    await this.client.ensureStarted();
    const { thread } = await this.client.readThread({ threadId });
    this.conversationIdByThread.set(thread.id, thread.id);
    this.threadCwd.set(thread.id, thread.cwd);
    const limit = Math.min(200, Math.max(1, options.limit ?? 100));
    const request = {
      threadId,
      turnId,
      cursor: options.cursor ?? null,
      limit,
      sortDirection: "asc",
    } as const;
    let page: CodexV2.ThreadItemsListResponse;
    try {
      page = await this.client.listThreadItems({
        ...request,
        deferOutput: {
          commandExecution: true,
          mcpToolCall: true,
        },
      });
    } catch (error) {
      if (!isExperimentalCapabilityError(error)) throw error;
      page = await this.client.listThreadItems(request);
    }
    const assetContext = this.assetContextFor(thread.id);
    const timeline = page.data
      .filter((entry) => entry.turnId === turnId)
      .map((entry) =>
        toTimelineItem(
          entry.item,
          entry.turnId,
          {
            startedAtMs: entry.startedAtMs ?? undefined,
            completedAtMs: entry.completedAtMs ?? undefined,
          },
          assetContext,
        ),
      );
    return {
      timeline,
      nextCursor: page.nextCursor,
      hasMore: Boolean(page.nextCursor),
    };
  }

  async getConversationItem(
    threadId: string,
    turnId: string,
    itemId: string,
  ): Promise<TimelineItem> {
    await this.client.ensureStarted();
    const { thread } = await this.client.readThread({ threadId });
    this.conversationIdByThread.set(thread.id, thread.id);
    this.threadCwd.set(thread.id, thread.cwd);
    let entry: CodexV2.ThreadItemEntry | undefined;
    try {
      const response = await this.client.readThreadItems({
        threadId,
        turnId,
        itemIds: [itemId],
      });
      entry = response.data.find((candidate) => candidate.item.id === itemId);
    } catch {
      const fullThread = await this.client.readThread({
        threadId,
        includeTurns: true,
      });
      entry = fullThread.thread.turns
        .find((turn) => turn.id === turnId)
        ?.items.map((item, index) => ({
          turnId,
          item,
          startedAtMs: item.startedAtMs ?? null,
          completedAtMs: item.completedAtMs ?? null,
          _index: index,
        }))
        .find((candidate) => candidate.item.id === itemId);
    }
    if (!entry) throw new Error("Conversation item not found.");
    return toTimelineItem(
      entry.item,
      entry.turnId,
      {
        startedAtMs: entry.startedAtMs ?? undefined,
        completedAtMs: entry.completedAtMs ?? undefined,
      },
      this.assetContextFor(thread.id),
      { full: true },
    );
  }

  private assetContextFor(threadId: string) {
    const cwd = this.threadCwd.get(threadId);
    return cwd
      ? {
          conversationId: threadId,
          cwd,
          registry: this.assets,
        }
      : undefined;
  }

  private async readTimeline(
    threadId: string,
    cwd?: string,
  ): Promise<TimelineItem[]> {
    if (cwd) this.threadCwd.set(threadId, cwd);
    const assetCwd = this.threadCwd.get(threadId);
    if (this.itemListingSupported !== false) {
      try {
        const items = await this.listAllItems(threadId);
        this.itemListingSupported = true;
        return items.map((entry) =>
          toTimelineItem(entry.item, entry.turnId, {
            startedAtMs: entry.startedAtMs ?? undefined,
            completedAtMs: entry.completedAtMs ?? undefined,
          }, assetCwd
            ? {
                conversationId: threadId,
                cwd: assetCwd,
                registry: this.assets,
              }
            : undefined),
        );
      } catch (error) {
        if (!isUnsupportedMethodError(error)) throw error;
        this.itemListingSupported = false;
      }
    }

    const { thread } = await this.client.readThread({
      threadId,
      includeTurns: true,
    });
    return thread.turns.flatMap((turn) =>
      turn.items.map((item) => {
        const turnStartedAtMs =
          typeof turn.startedAt === "number"
            ? turn.startedAt * 1_000
            : undefined;
        const turnCompletedAtMs =
          typeof turn.completedAt === "number"
            ? turn.completedAt * 1_000
            : undefined;
        return toTimelineItem(item, turn.id, {
          startedAtMs:
            item.startedAtMs ?? turnStartedAtMs,
          completedAtMs: item.completedAtMs ?? turnCompletedAtMs,
        }, assetCwd
          ? {
              conversationId: threadId,
              cwd: assetCwd,
              registry: this.assets,
            }
          : undefined, {
          turnStatus: turn.status,
          turnError: turn.error,
        });
      }),
    );
  }

  async readConversation(
    threadId: string,
    repositoryId = "",
  ): Promise<ConversationSummary> {
    await this.client.ensureStarted();
    let thread: CodexV2.Thread;
    try {
      ({ thread } = await this.client.readThread({ threadId }));
    } catch (error) {
      const draft = this.draftConversations.get(threadId);
      if (!draft) throw error;
      return repositoryId && repositoryId !== draft.repositoryId
        ? { ...draft, repositoryId }
        : draft;
    }
    this.conversationIdByThread.set(thread.id, thread.id);
    this.threadCwd.set(thread.id, thread.cwd);
    this.draftConversations.delete(thread.id);
    return this.toConversationSummary(thread, repositoryId);
  }

  async archiveConversation(threadId: string): Promise<void> {
    await this.client.ensureStarted();
    if (this.activeTurnCountForThread(threadId) > 0) {
      throw new Error("对话仍在运行，不能归档。");
    }
    await this.client.archiveThread({ threadId });
    this.loadedThreads.delete(threadId);
    this.threadCwd.delete(threadId);
    this.conversationIdByThread.delete(threadId);
    this.draftConversations.delete(threadId);
  }

  async startTurn(
    conversation: ConversationSummary,
    text: string,
  ) {
    await this.client.ensureStarted();
    this.threadCwd.set(conversation.codexThreadId, conversation.worktreePath);
    if (!this.loadedThreads.has(conversation.codexThreadId)) {
      await this.client.resumeThread({
        threadId: conversation.codexThreadId,
        cwd: conversation.worktreePath,
        approvalPolicy: "on-request",
        sandbox: this.codexYolo ? "danger-full-access" : "workspace-write",
        excludeTurns: true,
      });
      this.conversationIdByThread.set(
        conversation.codexThreadId,
        conversation.codexThreadId,
      );
      this.threadCwd.set(
        conversation.codexThreadId,
        conversation.worktreePath,
      );
      this.loadedThreads.add(conversation.codexThreadId);
    }
    const response = await this.client.startTurn({
      threadId: conversation.codexThreadId,
      input: [{ type: "text", text, text_elements: [] }],
      sandboxPolicy: this.codexYolo
        ? { type: "dangerFullAccess" }
        : {
            type: "workspaceWrite",
            writableRoots: [conversation.worktreePath],
            networkAccess: false,
            excludeTmpdirEnvVar: false,
            excludeSlashTmp: false,
          },
    });
    this.activeTurnIds.add(response.turn.id);
    this.activeTurnThreads.set(
      response.turn.id,
      conversation.codexThreadId,
    );
    return response;
  }

  async steerTurn(
    conversation: ConversationSummary,
    text: string,
    expectedTurnId: string,
  ) {
    await this.client.ensureStarted();
    return this.client.steerTurn({
      threadId: conversation.codexThreadId,
      expectedTurnId,
      input: [{ type: "text", text, text_elements: [] }],
    });
  }

  async interrupt(conversation: ConversationSummary, turnId: string) {
    return this.client.interruptTurn({
      threadId: conversation.codexThreadId,
      turnId,
    });
  }

  activeTurnCount(): number {
    return this.activeTurnIds.size;
  }

  activeTurnCountForWorktree(worktreePath: string): number {
    let count = 0;
    for (const threadId of this.activeTurnThreads.values()) {
      const cwd = this.threadCwd.get(threadId);
      if (cwd && sameWorktreePath(cwd, worktreePath)) count += 1;
    }
    return count;
  }

  activeTurnCountForThread(threadId: string): number {
    let count = 0;
    for (const activeThreadId of this.activeTurnThreads.values()) {
      if (activeThreadId === threadId) count += 1;
    }
    return count;
  }

  activeTurnSnapshots(): ActiveTurnSnapshot[] {
    return [...this.activeTurnThreads].map(([turnId, threadId]) => ({
      conversationId: this.conversationIdByThread.get(threadId) ?? threadId,
      turnId,
      worktreePath: this.threadCwd.get(threadId) ?? null,
    }));
  }

  pendingApprovalSnapshots(): PendingApprovalSnapshot[] {
    return [...this.pendingApprovals.values()];
  }

  forgetWorktree(worktreePath: string): void {
    for (const [threadId, cwd] of this.threadCwd) {
      if (!sameWorktreePath(cwd, worktreePath)) continue;
      this.threadCwd.delete(threadId);
      this.loadedThreads.delete(threadId);
      this.conversationIdByThread.delete(threadId);
      this.draftConversations.delete(threadId);
    }
  }

  respondApproval(
    conversation: ConversationSummary,
    requestId: string,
    decision: "accept" | "decline" | "cancel",
  ): void {
    const pending = this.pendingApprovals.get(requestId);
    if (!pending || pending.conversationId !== conversation.id) {
      throw new Error("Approval request is no longer active.");
    }
    this.client.respond(requestId, { decision });
    this.pendingApprovals.delete(requestId);
    this.emit(conversation.id, {
      type: "approval.resolved",
      conversationId: conversation.id,
      payload: { requestId, decision },
    });
  }

  async stop(): Promise<void> {
    await this.client.stop();
  }

  private async listAllItems(
    threadId: string,
  ): Promise<CodexV2.ThreadItemEntry[]> {
    const items: CodexV2.ThreadItemEntry[] = [];
    let cursor: string | null = null;
    do {
      const page = await this.client.listThreadItems({
        threadId,
        limit: 200,
        sortDirection: "asc",
        cursor,
      });
      items.push(...page.data);
      cursor = page.nextCursor;
    } while (cursor);
    return this.completeDeferredItems(threadId, items);
  }

  private async completeDeferredItems(
    threadId: string,
    items: CodexV2.ThreadItemEntry[],
  ): Promise<CodexV2.ThreadItemEntry[]> {
    const deferredByTurn = new Map<string, string[]>();
    for (const entry of items) {
      if (!entry.outputDeferred) continue;
      const ids = deferredByTurn.get(entry.turnId) ?? [];
      ids.push(entry.item.id);
      deferredByTurn.set(entry.turnId, ids);
    }
    if (!deferredByTurn.size) return items;

    const completeItems = new Map<string, CodexV2.ThreadItemEntry>();
    for (const [turnId, itemIds] of deferredByTurn) {
      try {
        const response = await this.client.readThreadItems({
          threadId,
          turnId,
          itemIds,
        });
        for (const entry of response.data) {
          completeItems.set(`${entry.turnId}\0${entry.item.id}`, entry);
        }
      } catch {
        // Older app-server versions can omit deferred outputs.
      }
    }
    return items.map(
      (entry) =>
        completeItems.get(`${entry.turnId}\0${entry.item.id}`) ?? entry,
    );
  }

  private toConversationSummary(
    thread: CodexV2.Thread,
    repositoryId: string,
  ): ConversationSummary {
    const title = thread.name?.trim() || thread.preview.trim();
    return {
      id: thread.id,
      repositoryId,
      worktreePath: thread.cwd,
      codexThreadId: thread.id,
      title: title || "New conversation",
      status:
        thread.status.type === "active"
          ? "running"
          : thread.status.type === "systemError"
            ? "error"
            : "idle",
      createdAt: new Date(thread.createdAt * 1_000).toISOString(),
      updatedAt: new Date(thread.updatedAt * 1_000).toISOString(),
    };
  }

  private timelineItemFor(
    threadId: string,
    item: CodexV2.ThreadItem,
    turnId: string,
    lifecycle: { startedAtMs?: number; completedAtMs?: number },
  ): TimelineItem {
    const cwd = this.threadCwd.get(threadId);
    return toTimelineItem(
      item,
      turnId,
      lifecycle,
      cwd
        ? {
            conversationId: threadId,
            cwd,
            registry: this.assets,
          }
        : undefined,
    );
  }

  private handleNotification(notification: CodexNotification): void {
    const params = notification.params as Record<string, unknown> | undefined;
    if (!params?.threadId) return;
    const threadId = String(params.threadId);
    const conversationId = this.conversationIdByThread.get(threadId);
    if (!conversationId) return;

    if (notification.method === "item/started" && params.item) {
      const item = params.item as CodexV2.ThreadItem;
      this.emit(conversationId, {
        type: "timeline.item",
        conversationId,
        payload: {
          item: this.timelineItemFor(
            threadId,
            item,
            String(params.turnId ?? ""),
            {
              startedAtMs: Number(params.startedAtMs ?? 0),
            },
          ),
        },
      });
      return;
    }

    if (notification.method === "item/completed" && params.item) {
      const item = params.item as CodexV2.ThreadItem;
      this.emit(conversationId, {
        type: "timeline.item",
        conversationId,
        payload: {
          item: this.timelineItemFor(
            threadId,
            item,
            String(params.turnId ?? ""),
            {
              startedAtMs: Number(params.startedAtMs ?? item.startedAtMs ?? 0),
              completedAtMs: Number(
                params.completedAtMs ?? item.completedAtMs ?? Date.now(),
              ),
            },
          ),
        },
      });
      return;
    }

    if (
      notification.method === "item/agentMessage/delta" &&
      params.turnId &&
      params.itemId &&
      typeof params.delta === "string"
    ) {
      this.emit(conversationId, {
        type: "timeline.delta",
        conversationId,
        payload: {
          threadId,
          turnId: String(params.turnId),
          itemId: String(params.itemId),
          kind: "agentMessage",
          delta: params.delta,
        },
      });
      return;
    }

    if (
      notification.method === "item/commandExecution/outputDelta" &&
      params.turnId &&
      params.itemId &&
      typeof params.delta === "string"
    ) {
      // Command output is fetched on demand from the completed item.
      return;
    }

    if (
      (notification.method === "item/plan/delta" ||
        notification.method === "item/reasoning/summaryTextDelta" ||
        notification.method === "item/reasoning/textDelta") &&
      params.turnId &&
      params.itemId &&
      typeof params.delta === "string"
    ) {
      const kind =
        notification.method === "item/plan/delta"
          ? "plan"
          : notification.method === "item/reasoning/summaryTextDelta"
            ? "reasoningSummary"
            : "reasoningContent";
      this.emit(conversationId, {
        type: "timeline.delta",
        conversationId,
        payload: {
          threadId,
          turnId: String(params.turnId),
          itemId: String(params.itemId),
          kind,
          delta: params.delta,
        },
      });
      return;
    }

    if (
      notification.method === "item/fileChange/patchUpdated" &&
      params.turnId &&
      params.itemId &&
      Array.isArray(params.changes)
    ) {
      const changes = (params.changes as CodexV2.FileUpdateChange[]).map(
        (change) => ({
          path: change.path,
          kind:
            change.kind.type === "update" && change.kind.move_path
              ? `update → ${change.kind.move_path}`
              : change.kind.type,
          diff: "",
        }),
      );
      this.emit(conversationId, {
        type: "timeline.fileChanges",
        conversationId,
        payload: {
          threadId,
          turnId: String(params.turnId),
          itemId: String(params.itemId),
          changes,
        },
      });
      return;
    }

    if (
      notification.method === "item/mcpToolCall/progress" &&
      params.turnId &&
      params.itemId &&
      typeof params.message === "string"
    ) {
      this.emit(conversationId, {
        type: "timeline.progress",
        conversationId,
        payload: {
          threadId,
          turnId: String(params.turnId),
          itemId: String(params.itemId),
          message: params.message,
        },
      });
      return;
    }

    if (
      notification.method === "turn/plan/updated" &&
      params.turnId
    ) {
      const explanation =
        typeof params.explanation === "string" ? params.explanation : "";
      const steps = Array.isArray(params.plan)
        ? params.plan
            .map((step) => {
              const value = step as { step?: string; status?: string };
              return value.step ? `- ${value.step} (${value.status ?? "pending"})` : "";
            })
            .filter(Boolean)
            .join("\n")
        : "";
      this.emit(conversationId, {
        type: "timeline.plan",
        conversationId,
        payload: {
          threadId,
          turnId: String(params.turnId),
          text: [explanation, steps].filter(Boolean).join("\n\n"),
        },
      });
      return;
    }

    if (
      notification.method === "turn/diff/updated" &&
      params.turnId &&
      typeof params.diff === "string" &&
      params.diff.length <= 4_000
    ) {
      this.emit(conversationId, {
        type: "turn.diff",
        conversationId,
        payload: { turnId: String(params.turnId), diff: params.diff },
      });
      return;
    }

    const turn = params.turn as
      | { id: string; status?: string; error?: CodexV2.TurnError | null }
      | undefined;
    if (notification.method === "turn/started" && turn?.id) {
      this.activeTurnIds.add(turn.id);
      this.activeTurnThreads.set(turn.id, threadId);
      this.draftConversations.delete(threadId);
      this.latestUserMessageCache.delete(conversationId);
      this.emit(conversationId, {
        type: "turn.started",
        conversationId,
        payload: { turnId: turn.id },
      });
      return;
    }

    if (notification.method === "turn/completed" && turn?.id) {
      this.activeTurnIds.delete(turn.id);
      this.activeTurnThreads.delete(turn.id);
      this.latestUserMessageCache.delete(conversationId);
      this.emit(conversationId, {
        type: "turn.completed",
        conversationId,
        payload: {
          turnId: turn.id,
          status: turn.status ?? "completed",
          error: turn.error?.message,
          codexErrorInfo: turn.error?.codexErrorInfo,
          additionalDetails: turn.error?.additionalDetails,
        },
      });
      return;
    }

    if (notification.method === "warning" && typeof params.message === "string") {
      this.emit(conversationId, {
        type: "warning",
        conversationId,
        payload: { message: params.message },
      });
      return;
    }

    if (notification.method === "error") {
      const errorParams = params.error as
        | { message?: string }
        | undefined;
      this.emit(conversationId, {
        type: "error",
        conversationId,
        payload: {
          message:
            errorParams?.message &&
            !/(codex|app-server)/i.test(errorParams.message)
              ? errorParams.message
              : "Agent execution failed. Check the local agent service.",
          willRetry: Boolean(params.willRetry),
        },
      });
    }
  }

  private handleServerRequest(request: CodexServerRequest): void {
    const params = request.params as
      | {
          threadId?: string;
          command?: string;
          cwd?: string;
          reason?: string;
        }
      | undefined;
    const conversationId = params?.threadId
      ? this.conversationIdByThread.get(params.threadId)
      : undefined;
    if (!conversationId) {
      this.client.respondError(
        request.id,
        `Canopy Studio does not handle ${request.method} for this thread.`,
      );
      return;
    }

    if (
      request.method === "item/commandExecution/requestApproval" ||
      request.method === "item/fileChange/requestApproval"
    ) {
      const requestId = String(request.id);
      const kind =
        request.method === "item/commandExecution/requestApproval"
          ? "command"
          : "fileChange";
      this.pendingApprovals.set(requestId, {
        requestId,
        conversationId,
        kind,
        command:
          typeof params?.command === "string" ? params.command : undefined,
        cwd: typeof params?.cwd === "string" ? params.cwd : undefined,
        reason:
          typeof params?.reason === "string" ? params.reason : undefined,
        requestedAt: new Date().toISOString(),
      });
      this.emit(conversationId, {
        type: "approval.requested",
        conversationId,
        payload: {
          requestId,
          kind,
          command: params?.command,
          cwd: params?.cwd,
          reason: params?.reason,
        },
      });
      return;
    }

    this.client.respondError(
      request.id,
      `${request.method} is not yet supported by Canopy Studio.`,
    );
  }
}
