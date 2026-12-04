import type {
  ConversationDetail,
  ConversationSummary,
  CreateWorktreeInput,
  DirectoryListing,
  DirectoryRoot,
  GitChangesSummary,
  GitPullResult,
  RemoveWorktreeInput,
  RemoveWorktreeResult,
  RepositorySummary,
  RepositoryBranches,
  RuntimeStatus,
  SettingsSnapshot,
  SettingsUpdateResult,
  SpeechSession,
  SwitchWorktreeBranchResult,
  TaskCenterSnapshot,
  TimelineItem,
  TurnProcessPage,
  UpdateSettingsInput,
  WorktreeConversationState,
  WorktreeSummary,
} from "@canopy-studio/contracts";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body !== undefined
        ? { "Content-Type": "application/json" }
        : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as
      | { message?: string }
      | null;
    throw new Error(body?.message ?? `Request failed with ${response.status}.`);
  }
  return response.json() as Promise<T>;
}

export const api = {
  health: () => request<RuntimeStatus>("/api/health"),
  settings: () => request<SettingsSnapshot>("/api/settings"),
  updateSettings: (input: UpdateSettingsInput) =>
    request<SettingsUpdateResult>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(input),
    }),
  repositories: () => request<RepositorySummary[]>("/api/repositories"),
  speechStatus: () => request<SpeechSession>("/api/speech/status"),
  tasks: () => request<TaskCenterSnapshot>("/api/tasks"),
  markConversationRead: (conversationId: string) =>
    request<{ ok: true }>(
      `/api/tasks/${encodeURIComponent(conversationId)}/read`,
      { method: "POST" },
    ),
  selectDirectory: (options?: {
    language?: "zh" | "en";
    defaultPath?: string;
  }) =>
    request<{ path: string | null }>("/api/system/select-directory", {
      method: "POST",
      body: JSON.stringify(options ?? {}),
    }),
  directoryRoots: () =>
    request<DirectoryRoot[]>("/api/system/roots"),
  directories: (path?: string) =>
    request<DirectoryListing>(
      `/api/system/directories${
        path ? `?path=${encodeURIComponent(path)}` : ""
      }`,
    ),
  importRepository: (path: string) =>
    request<RepositorySummary>("/api/repositories/import", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  createWorktree: (input: CreateWorktreeInput) =>
    request<{ worktrees: WorktreeSummary[] }>("/api/worktrees", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  removeWorktree: (repositoryId: string, input: RemoveWorktreeInput) =>
    request<RemoveWorktreeResult>(
      `/api/repositories/${encodeURIComponent(repositoryId)}/worktrees/remove`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),
  renameRepository: (repositoryId: string, name: string) =>
    request<RepositorySummary>(
      `/api/repositories/${encodeURIComponent(repositoryId)}/rename`,
      {
        method: "PUT",
        body: JSON.stringify({ name }),
      },
    ),
  switchWorktreeBranch: (
    repositoryId: string,
    worktreePath: string,
    branch: string,
  ) =>
    request<SwitchWorktreeBranchResult>(
      `/api/repositories/${encodeURIComponent(repositoryId)}/worktrees/switch-branch`,
      {
        method: "POST",
        body: JSON.stringify({ repositoryId, worktreePath, branch }),
      },
    ),
  branches: (repositoryId: string) =>
    request<RepositoryBranches>(
      `/api/repositories/${encodeURIComponent(repositoryId)}/branches`,
    ),
  gitChanges: (repositoryId: string, worktreePath: string) =>
    request<GitChangesSummary>(
      `/api/repositories/${encodeURIComponent(repositoryId)}/worktrees/changes?worktreePath=${encodeURIComponent(worktreePath)}`,
    ),
  pullWorktree: (repositoryId: string, worktreePath: string) =>
    request<GitPullResult>(
      `/api/repositories/${encodeURIComponent(repositoryId)}/worktrees/pull`,
      {
        method: "POST",
        body: JSON.stringify({ worktreePath }),
      },
    ),
  gitDiff: (
    repositoryId: string,
    worktreePath: string,
    filePath: string,
    scope: "staged" | "unstaged" | "untracked",
  ) =>
    request<{ diff: string }>(
      `/api/repositories/${encodeURIComponent(repositoryId)}/worktrees/diff?worktreePath=${encodeURIComponent(worktreePath)}&filePath=${encodeURIComponent(filePath)}&scope=${scope}`,
    ),
  conversations: (worktreePath: string, repositoryId: string) =>
    request<ConversationSummary[]>(
      `/api/conversations?worktreePath=${encodeURIComponent(worktreePath)}&repositoryId=${encodeURIComponent(repositoryId)}`,
    ),
  currentWorktreeConversation: (repositoryId: string, worktreePath: string) =>
    request<WorktreeConversationState>(
      `/api/worktrees/current-conversation?worktreePath=${encodeURIComponent(worktreePath)}&repositoryId=${encodeURIComponent(repositoryId)}`,
    ),
  startNewWorktreeConversation: (
    repositoryId: string,
    worktreePath: string,
  ) =>
    request<WorktreeConversationState>(
      "/api/worktrees/current-conversation/new",
      {
        method: "POST",
        body: JSON.stringify({ repositoryId, worktreePath }),
      },
    ),
  selectWorktreeConversation: (
    repositoryId: string,
    worktreePath: string,
    conversationId: string,
  ) =>
    request<WorktreeConversationState>(
      "/api/worktrees/current-conversation/select",
      {
        method: "POST",
        body: JSON.stringify({
          repositoryId,
          worktreePath,
          conversationId,
        }),
      },
    ),
  archiveConversation: (
    conversationId: string,
    repositoryId: string,
    worktreePath: string,
  ) =>
    request<WorktreeConversationState>(
      `/api/conversations/${encodeURIComponent(conversationId)}/archive`,
      {
        method: "POST",
        body: JSON.stringify({ repositoryId, worktreePath }),
      },
    ),
  conversation: (
    id: string,
    repositoryId: string,
    options?: { cursor?: string | null; limit?: number },
  ) =>
    request<ConversationDetail>(
      `/api/conversations/${encodeURIComponent(id)}?repositoryId=${encodeURIComponent(repositoryId)}${
        options?.cursor
          ? `&cursor=${encodeURIComponent(options.cursor)}`
          : ""
      }${options?.limit ? `&limit=${options.limit}` : ""}`,
    ),
  conversationItem: (
    id: string,
    turnId: string,
    itemId: string,
  ) =>
    request<TimelineItem>(
      `/api/conversations/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}?turnId=${encodeURIComponent(turnId)}`,
    ),
  conversationTurnProcess: (
    id: string,
    turnId: string,
    options?: { cursor?: string | null; limit?: number },
  ) => {
    const query = new URLSearchParams();
    if (options?.cursor) query.set("cursor", options.cursor);
    if (options?.limit) query.set("limit", String(options.limit));
    return request<TurnProcessPage>(
      `/api/conversations/${encodeURIComponent(id)}/turns/${encodeURIComponent(turnId)}/items${
        query.size ? `?${query.toString()}` : ""
      }`,
    );
  },
  createConversation: (repositoryId: string, worktreePath: string) =>
    request<ConversationSummary>("/api/conversations", {
      method: "POST",
      body: JSON.stringify({ repositoryId, worktreePath }),
    }),
  startTurn: (
    conversationId: string,
    text: string,
    context?: {
      merge?: { repositoryId: string; targetBranch: string };
      gitAction?: {
        type: "commit" | "merge";
        repositoryId: string;
      };
    },
  ) =>
    request<{ turn: { id: string } }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/turns`,
      {
        method: "POST",
        body: JSON.stringify({
          text,
          ...(context?.merge ? { merge: context.merge } : {}),
          ...(context?.gitAction ? { gitAction: context.gitAction } : {}),
        }),
      },
    ),
  steerTurn: (
    conversationId: string,
    expectedTurnId: string,
    text: string,
  ) =>
    request<{ turnId: string }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/turns/steer`,
      {
        method: "POST",
        body: JSON.stringify({ text, expectedTurnId }),
      },
    ),
  interrupt: (conversationId: string, turnId: string) =>
    request(`/api/conversations/${encodeURIComponent(conversationId)}/interrupt`, {
      method: "POST",
      body: JSON.stringify({ turnId }),
    }),
  respondApproval: (
    conversationId: string,
    requestId: string,
    decision: "accept" | "decline" | "cancel",
  ) =>
    request(
      `/api/conversations/${encodeURIComponent(conversationId)}/approvals/${encodeURIComponent(requestId)}`,
      {
        method: "POST",
        body: JSON.stringify({ decision }),
      },
    ),
};

export function websocketUrl(): string {
  const explicit = import.meta.env.VITE_AGENT_WS_URL as string | undefined;
  if (explicit) return explicit;
  const url = new URL("/ws", window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

export function assetUrl(id: string, download = false): string {
  return `/api/assets/${encodeURIComponent(id)}${download ? "?download=1" : ""}`;
}
