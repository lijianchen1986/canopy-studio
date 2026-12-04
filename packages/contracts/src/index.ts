import { z } from "zod";

export const importRepositoryInputSchema = z.object({
  path: z.string().trim().min(1),
});

export const selectDirectoryInputSchema = z.object({
  language: z.enum(["zh", "en"]).optional().default("zh"),
  defaultPath: z.string().trim().optional(),
});

export const listDirectoriesQuerySchema = z.object({
  path: z.string().trim().optional(),
});

export const createWorktreeInputSchema = z.object({
  repositoryId: z.string().min(1),
  path: z.string().trim().min(1),
  branch: z.string().trim().min(1),
  baseRef: z.string().trim().min(1).default("HEAD"),
  displayName: z.string().trim().max(120).optional(),
});

export const createConversationInputSchema = z.object({
  repositoryId: z.string().min(1),
  worktreePath: z.string().trim().min(1),
});

export const selectConversationInputSchema =
  createConversationInputSchema.extend({
    conversationId: z.string().min(1),
  });

export const archiveConversationInputSchema = createConversationInputSchema;

export const startTurnInputSchema = z.object({
  text: z.string().trim().min(1).max(100_000),
  merge: z
    .object({
      repositoryId: z.string().min(1),
      targetBranch: z.string().trim().min(1),
    })
    .optional(),
  gitAction: z
    .object({
      type: z.enum(["commit", "merge"]),
      repositoryId: z.string().min(1),
    })
    .optional(),
});

export const steerTurnInputSchema = z.object({
  text: z.string().trim().min(1).max(100_000),
  expectedTurnId: z.string().min(1),
});

export const approvalDecisionSchema = z.object({
  decision: z.enum(["accept", "decline", "cancel"]),
});

export const mergeWorktreeInputSchema = z.object({
  repositoryId: z.string().min(1),
  sourceWorktreePath: z.string().trim().min(1),
  targetBranch: z.string().trim().min(1),
});

export const removeWorktreeInputSchema = z.object({
  repositoryId: z.string().min(1),
  worktreePath: z.string().trim().min(1),
  deleteBranch: z.boolean().optional().default(true),
  force: z.boolean().optional().default(false),
});

export const switchWorktreeBranchInputSchema = z.object({
  repositoryId: z.string().min(1),
  worktreePath: z.string().trim().min(1),
  branch: z.string().trim().min(1),
});

export const renameRepositoryInputSchema = z.object({
  repositoryId: z.string().min(1),
  name: z.string().trim().min(1).max(120),
});

const settingsText = z.string().max(4_096).optional();

export const updateSettingsInputSchema = z.object({
  runtime: z
    .object({
      host: settingsText,
      port: z.number().int().min(1).max(65_535).optional(),
      dataDirectory: settingsText,
      webRoot: settingsText,
      codexBin: settingsText,
      codexYolo: z.boolean().optional(),
      publicUrl: settingsText,
      updateUrl: settingsText,
      logLevel: settingsText,
    })
    .optional(),
  secrets: z
    .object({
      doubaoApiKey: z.string().max(4_096).optional(),
    })
    .optional(),
  clearSecrets: z
    .array(z.enum(["doubaoApiKey"]))
    .optional(),
});

export type ImportRepositoryInput = z.infer<typeof importRepositoryInputSchema>;
export type SelectDirectoryInput = z.infer<
  typeof selectDirectoryInputSchema
>;
export type ListDirectoriesQuery = z.infer<
  typeof listDirectoriesQuerySchema
>;

export interface DirectoryRoot {
  path: string;
  label: string;
  kind: "home" | "drive" | "volume";
}

export interface DirectoryEntry {
  name: string;
  path: string;
  hidden: boolean;
  isGitRepository: boolean;
}

export interface DirectoryListing {
  path: string;
  parent: string | null;
  directories: DirectoryEntry[];
  truncated: boolean;
}

export interface SpeechSession {
  provider: "doubao";
  websocketUrl: string;
  format: "pcm";
  sampleRate: 16000;
}
export type CreateWorktreeInput = z.infer<typeof createWorktreeInputSchema>;
export type CreateConversationInput = z.infer<
  typeof createConversationInputSchema
>;
export type SelectConversationInput = z.infer<
  typeof selectConversationInputSchema
>;
export type ArchiveConversationInput = z.infer<
  typeof archiveConversationInputSchema
>;
export type StartTurnInput = z.infer<typeof startTurnInputSchema>;
export type SteerTurnInput = z.infer<typeof steerTurnInputSchema>;
export type ApprovalDecisionInput = z.infer<typeof approvalDecisionSchema>;
export type MergeWorktreeInput = z.infer<typeof mergeWorktreeInputSchema>;
export type RemoveWorktreeInput = z.infer<
  typeof removeWorktreeInputSchema
>;
export type SwitchWorktreeBranchInput = z.infer<
  typeof switchWorktreeBranchInputSchema
>;
export type RenameRepositoryInput = z.infer<
  typeof renameRepositoryInputSchema
>;
export type UpdateSettingsInput = z.infer<typeof updateSettingsInputSchema>;

export interface WorktreeSummary {
  path: string;
  displayName?: string | null;
  head: string;
  branch: string | null;
  branchName: string;
  detached: boolean;
  bare: boolean;
  locked: boolean;
  prunable: boolean;
  primary: boolean;
  dirty: boolean;
}

export interface RepositorySummary {
  id: string;
  name: string;
  rootPath: string;
  commonDir: string;
  createdAt: string;
  worktrees: WorktreeSummary[];
}

export interface RepositoryBranches {
  currentBranch: string | null;
  branches: string[];
}

export type GitDiffScope = "staged" | "unstaged" | "untracked";

export interface GitStatusFile {
  path: string;
  indexStatus: string;
  worktreeStatus: string;
  staged: boolean;
  untracked: boolean;
  renamedFrom?: string;
}

export interface GitChangesSummary {
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: GitStatusFile[];
}

export interface GitPullResult {
  branch: string;
  upstream: string;
  alreadyUpToDate: boolean;
  output: string;
}

export interface MergeWorktreeResult {
  sourceBranch: string;
  targetBranch: string;
  targetWorktreePath: string;
  alreadyUpToDate: boolean;
  output: string;
}

export interface RemoveWorktreeResult {
  worktreePath: string;
  branchName: string | null;
  branchDeleted: boolean;
}

export interface SwitchWorktreeBranchResult {
  worktree: WorktreeSummary;
  conversationState: WorktreeConversationState;
}

export type ConversationStatus = "idle" | "running" | "error";

export interface ConversationSummary {
  id: string;
  repositoryId: string;
  worktreePath: string;
  codexThreadId: string;
  title: string;
  status: ConversationStatus;
  createdAt: string;
  updatedAt: string;
}

export type TaskCenterStatus =
  | "approval"
  | "error"
  | "running"
  | "completed"
  | "idle";

export interface TaskCenterApproval {
  requestId: string;
  kind: "command" | "fileChange";
  command?: string;
  cwd?: string;
  reason?: string;
}

export interface TaskCenterItem {
  conversationId: string | null;
  codexThreadId: string | null;
  repositoryId: string;
  repositoryName: string;
  worktreePath: string;
  worktreeName: string;
  branchName: string;
  title: string;
  status: TaskCenterStatus;
  updatedAt: string | null;
  unread: boolean;
  activeTurnId: string | null;
  approval: TaskCenterApproval | null;
  worktreeStats: {
    conversations: number;
    approvals: number;
    errors: number;
    running: number;
    unread: number;
  };
}

export interface TaskCenterSnapshot {
  items: TaskCenterItem[];
  counts: {
    attention: number;
    approvals: number;
    errors: number;
    running: number;
    unread: number;
  };
  generatedAt: string;
}

export interface WorktreeConversationState {
  conversation: ConversationSummary | null;
  revision: string;
}

export interface WorktreeConversationEvent extends WorktreeConversationState {
  type: "worktree.conversation";
  repositoryId: string;
  worktreePath: string;
}

export interface RepositoryWorktreesChangedEvent {
  type: "repository.worktrees.changed";
  repositoryId: string;
  worktreePath: string;
  action: "removed" | "switched";
}

interface EventBase {
  seq: number;
  conversationId: string;
  timestamp: string;
}

export type TimelineAssetKind =
  | "image"
  | "audio"
  | "video"
  | "html"
  | "pdf"
  | "spreadsheet"
  | "document"
  | "presentation"
  | "archive"
  | "text"
  | "other";

export type TimelineAssetPresentation = "image" | "interactive" | "file";

export interface TimelineAsset {
  id: string;
  name: string;
  kind: TimelineAssetKind;
  mimeType: string;
  size: number;
  presentation: TimelineAssetPresentation;
  purpose?: "source" | "output";
}

export interface TimelineTurnError {
  message: string;
  codexErrorInfo?: unknown;
  additionalDetails?: string | null;
}

interface TimelineItemBase {
  id: string;
  turnId: string;
  startedAt: string;
  completedAt?: string;
  status: string;
  detailLoaded?: boolean;
  summaryOnly?: boolean;
  turnStatus?: string;
  turnError?: TimelineTurnError;
  assets?: TimelineAsset[];
}

export type TimelineItem =
  | (TimelineItemBase & {
      type: "userMessage";
      text: string;
    })
  | (TimelineItemBase & {
      type: "agentMessage";
      text: string;
      phase?: "commentary" | "partial_answer" | "final_answer" | null;
    })
  | (TimelineItemBase & {
      type: "reasoning";
      summary: string;
      content: string;
    })
  | (TimelineItemBase & {
      type: "plan";
      text: string;
    })
  | (TimelineItemBase & {
      type: "commandExecution";
      command: string;
      cwd: string;
      output: string;
      exitCode: number | null;
      durationMs: number | null;
    })
  | (TimelineItemBase & {
      type: "fileChange";
      changes: Array<{ path: string; kind: string; diff: string }>;
    })
  | (TimelineItemBase & {
      type: "toolCall";
      name: string;
      detail: string;
      arguments?: string;
      result?: string;
    })
  | (TimelineItemBase & {
      type: "webSearch";
      detail: string;
    })
  | (TimelineItemBase & {
      type: "imageGeneration";
      prompt: string | null;
      failure: string | null;
      assets: TimelineAsset[];
    })
  | (TimelineItemBase & {
      type: "activity";
      label: string;
      detail?: string;
    });

export type TimelineDeltaKind =
  | "agentMessage"
  | "commandOutput"
  | "plan"
  | "reasoningSummary"
  | "reasoningContent"
  | "toolProgress";

export type CanopyStudioEvent =
  | (EventBase & {
      type: "timeline.item";
      payload: { item: TimelineItem };
    })
  | (EventBase & {
      type: "timeline.delta";
      payload: {
        threadId: string;
        turnId: string;
        itemId: string;
        kind: TimelineDeltaKind;
        delta: string;
      };
    })
  | (EventBase & {
      type: "timeline.fileChanges";
      payload: {
        threadId: string;
        turnId: string;
        itemId: string;
        changes: Array<{ path: string; kind: string; diff: string }>;
      };
    })
  | (EventBase & {
      type: "timeline.plan";
      payload: {
        threadId: string;
        turnId: string;
        text: string;
      };
    })
  | (EventBase & {
      type: "timeline.progress";
      payload: {
        threadId: string;
        turnId: string;
        itemId: string;
        message: string;
      };
    })
  | (EventBase & {
      type: "turn.started";
      payload: { turnId: string };
    })
  | (EventBase & {
      type: "turn.completed";
      payload: {
        turnId: string;
        status: string;
        error?: string;
        codexErrorInfo?: unknown;
        additionalDetails?: string | null;
      };
    })
  | (EventBase & {
      type: "turn.diff";
      payload: { turnId: string; diff: string };
    })
  | (EventBase & {
      type: "approval.requested";
      payload: {
        requestId: string;
        kind: "command" | "fileChange";
        command?: string;
        cwd?: string;
        reason?: string;
      };
    })
  | (EventBase & {
      type: "approval.resolved";
      payload: { requestId: string; decision: string };
    })
  | (EventBase & {
      type: "error";
      payload: { message: string; willRetry?: boolean };
    })
  | (EventBase & {
      type: "warning";
      payload: { message: string };
    });

export type EventDraft = CanopyStudioEvent extends infer T
  ? T extends CanopyStudioEvent
    ? Omit<T, "seq" | "timestamp">
    : never
  : never;

export interface ConversationDetail {
  conversation: ConversationSummary;
  timeline: TimelineItem[];
  olderCursor: string | null;
  hasMore: boolean;
}

export interface TurnProcessPage {
  timeline: TimelineItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface RuntimeStatus {
  ok: boolean;
  version: string;
  activeTurnCount: number;
  codex: {
    available: boolean;
    authenticated: boolean | null;
    message: string;
  };
}

export interface SettingsSnapshot {
  configFilePath: string;
  managedByDesktop: boolean;
  runtime: {
    host: string;
    port: number;
    dataDirectory: string;
    webRoot: string;
    codexBin: string;
    codexPath: string;
    codexYolo: boolean;
    publicUrl: string;
    updateUrl: string;
    logLevel: string;
  };
  doubao: {
    configured: boolean;
  };
}

export interface SettingsUpdateResult {
  saved: true;
  restartRequired: true;
  configFilePath: string;
}
