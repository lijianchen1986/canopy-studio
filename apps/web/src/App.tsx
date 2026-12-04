import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertCircle,
  Archive,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  Brain,
  Check,
  ChevronDown,
  Circle,
  Columns2,
  Columns3,
  Copy,
  Download,
  FileDiff,
  Folder,
  FolderGit2,
  FolderSearch,
  GitBranch,
  GitBranchPlus,
  GitMerge,
  Globe2,
  Grid2X2,
  Inbox,
  Languages,
  ListChecks,
  LoaderCircle,
  Menu,
  MessageSquare,
  Mic,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RefreshCw,
  Settings2,
  Square,
  Sun,
  Terminal,
  Trash2,
  Undo2,
  Wrench,
  X,
} from "lucide-react";
import type {
  CanopyStudioEvent,
  ConversationSummary,
  GitChangesSummary,
  RemoveWorktreeResult,
  RepositorySummary,
  RepositoryWorktreesChangedEvent,
  SettingsSnapshot,
  TaskCenterItem,
  TaskCenterSnapshot,
  TaskCenterStatus,
  TimelineItem,
  WorktreeConversationEvent,
  WorktreeConversationState,
  WorktreeSummary,
} from "@canopy-studio/contracts";
import { api, websocketUrl } from "./api";
import { useI18n, type Language } from "./i18n";
import { DoubaoSpeechClient } from "./speech";
import { useTheme, type Theme } from "./theme";
import { TimelineAssets } from "./TimelineAssets";

const COMPOSER_MAX_HEIGHT = 240;
const SIDEBAR_MIN_WIDTH = 248;
const SIDEBAR_MAX_WIDTH = 520;
const SIDEBAR_DEFAULT_WIDTH = 292;

interface WorkspaceContext {
  repositoryId: string;
  repositoryName: string;
  worktree: WorktreeSummary;
}

type SessionMode = "conversation" | "git";
const PANE_KEYS = ["pane-1", "pane-2", "pane-3", "pane-4"] as const;
type PaneKey = (typeof PANE_KEYS)[number];
type WorkspaceLayout = "single" | "two" | "three" | "quad";

const LAYOUT_COLUMNS: Record<WorkspaceLayout, PaneKey[][]> = {
  single: [["pane-1"]],
  two: [["pane-1"], ["pane-2"]],
  three: [["pane-1"], ["pane-2"], ["pane-3"]],
  quad: [
    ["pane-1", "pane-3"],
    ["pane-2", "pane-4"],
  ],
};

const LAYOUT_PANE_ORDER: Record<WorkspaceLayout, PaneKey[]> = {
  single: ["pane-1"],
  two: ["pane-1", "pane-2"],
  three: ["pane-1", "pane-2", "pane-3"],
  quad: ["pane-1", "pane-2", "pane-3", "pane-4"],
};

function layoutForPaneCount(count: number): WorkspaceLayout {
  if (count >= 4) return "quad";
  if (count === 3) return "three";
  if (count === 2) return "two";
  return "single";
}

function layoutForPaneKey(paneKey: PaneKey): WorkspaceLayout {
  if (paneKey === "pane-2") return "two";
  if (paneKey === "pane-3") return "three";
  if (paneKey === "pane-4") return "quad";
  return "single";
}

interface WorkspaceSession extends WorkspaceContext {
  conversationId?: string;
  mode: SessionMode;
  viewKey: string;
}

interface DeleteWorktreeTarget {
  repository: RepositorySummary;
  worktree: WorktreeSummary;
}

interface SwitchWorktreeBranchTarget {
  repository: RepositorySummary;
  worktree: WorktreeSummary;
}

type WorkspacePanes = Record<PaneKey, WorkspaceSession | null>;
type LayoutRatios = Record<"two" | "three", number[]>;
type AgentTimelineItem = Extract<TimelineItem, { type: "agentMessage" }>;

interface WorkspaceSwitchError {
  workspace: WorkspaceContext;
  message: string;
  paneKey?: PaneKey;
}

interface UserQuestionAnchor {
  id: string;
  text: string;
}

type AppRoute =
  | { type: "home" }
  | { type: "settings" }
  | { type: "worktree"; repositoryId: string; worktreePath: string };

function parseAppRoute(): AppRoute {
  if (window.location.pathname === "/settings") return { type: "settings" };
  const match = /^\/worktrees\/([^/]+)\/?$/.exec(window.location.pathname);
  if (match) {
    const worktreePath = new URLSearchParams(window.location.search).get("path");
    if (worktreePath) {
      return {
        type: "worktree",
        repositoryId: decodeURIComponent(match[1]),
        worktreePath,
      };
    }
  }
  return { type: "home" };
}

function appRoutePath(route: AppRoute): string {
  if (route.type === "settings") return "/settings";
  if (route.type === "worktree") {
    return `/worktrees/${encodeURIComponent(route.repositoryId)}?path=${encodeURIComponent(route.worktreePath)}`;
  }
  return "/";
}

function appRouteKey(route: AppRoute): string {
  return route.type === "worktree"
    ? `worktree:${route.repositoryId}:${route.worktreePath}`
    : route.type;
}

function isDesktopDevice(): boolean {
  if (typeof navigator === "undefined" || typeof window === "undefined") {
    return false;
  }
  const mobileUserAgent = /Android|iPhone|iPad|iPod|Mobile/i.test(
    navigator.userAgent,
  );
  const coarsePointer = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  return !mobileUserAgent && !coarsePointer;
}

function eventIdentity(event: CanopyStudioEvent): string {
  if (event.type === "timeline.item") {
    return `timeline.item:${event.payload.item.id}`;
  }
  if (event.type === "timeline.fileChanges") {
    return `timeline.fileChanges:${event.payload.itemId}`;
  }
  if (event.type === "timeline.plan") {
    return `timeline.plan:${event.payload.turnId}`;
  }
  if (event.type === "timeline.progress") {
    return `timeline.progress:${event.seq}`;
  }
  if (event.type === "timeline.delta") {
    return `timeline.delta:${event.seq}`;
  }
  if (event.type === "turn.started" || event.type === "turn.completed") {
    return `${event.type}:${event.payload.turnId}`;
  }
  if (event.type === "turn.diff") {
    return `turn.diff:${event.payload.turnId}`;
  }
  if (event.type === "approval.requested") {
    return `approval.requested:${event.payload.requestId}`;
  }
  if (event.type === "approval.resolved") {
    return `approval.resolved:${event.payload.requestId}`;
  }
  return `${event.type}:${event.seq}`;
}

function mergeEvents(current: CanopyStudioEvent[], incoming: CanopyStudioEvent[]) {
  const merged = [...current];
  const positions = new Map(
    current.map((event, index) => [eventIdentity(event), index]),
  );
  for (const event of incoming) {
    const identity = eventIdentity(event);
    const position = positions.get(identity);
    if (position === undefined) {
      positions.set(identity, merged.length);
      merged.push(event);
    } else {
      merged[position] = event;
    }
  }
  return merged;
}

function isWorktreeConversationEvent(
  value: unknown,
): value is WorktreeConversationEvent {
  if (!value || typeof value !== "object") return false;
  const event = value as Record<string, unknown>;
  return (
    event.type === "worktree.conversation" &&
    typeof event.repositoryId === "string" &&
    typeof event.worktreePath === "string" &&
    typeof event.revision === "string"
  );
}

function isRepositoryWorktreesChangedEvent(
  value: unknown,
): value is RepositoryWorktreesChangedEvent {
  if (!value || typeof value !== "object") return false;
  const event = value as Record<string, unknown>;
  return (
    event.type === "repository.worktrees.changed" &&
    typeof event.repositoryId === "string" &&
    typeof event.worktreePath === "string" &&
    (event.action === "removed" || event.action === "switched")
  );
}

function branchLabel(worktree: WorktreeSummary) {
  return worktree.detached ? "detached" : worktree.branchName;
}

function worktreeLabel(worktree: WorktreeSummary) {
  return worktree.displayName?.trim() || branchLabel(worktree);
}

function defaultWorktreePath(
  repository: RepositorySummary,
  branchName: string,
): string {
  const root = repository.rootPath.replace(/[\\/]+$/, "");
  const separator = root.includes("\\") ? "\\" : "/";
  const separatorIndex = root.lastIndexOf(separator);
  const parent = separatorIndex > 0 ? root.slice(0, separatorIndex) : separator;
  const suffix = branchName.trim()
    ? branchName.trim().replace(/[\\/:*?"<>|]/g, "-")
    : "new-worktree";
  return `${parent}${separator}${repository.name}-${suffix}`;
}

function timelineToEvents(
  conversationId: string,
  timeline: TimelineItem[],
): CanopyStudioEvent[] {
  return timeline.map((item, index) => ({
    seq: index + 1,
    conversationId,
    timestamp: item.startedAt,
    type: "timeline.item",
    payload: { item },
  }));
}

function ParallelMark() {
  return (
    <svg
      className="parallel-mark"
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
    >
      <path
        className="parallel-mark-track parallel-mark-track-left"
        d="M8 26V9"
      />
      <path
        className="parallel-mark-track parallel-mark-track-center"
        d="M16 26V5"
      />
      <path
        className="parallel-mark-track parallel-mark-track-right"
        d="M24 26V12"
      />
      <circle
        className="parallel-mark-node parallel-mark-node-left"
        cx="8"
        cy="12"
        r="2.15"
      />
      <circle
        className="parallel-mark-node parallel-mark-node-center"
        cx="16"
        cy="8"
        r="2.4"
      />
      <circle
        className="parallel-mark-node parallel-mark-node-right"
        cx="24"
        cy="15"
        r="2.15"
      />
    </svg>
  );
}

export default function App() {
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const { theme, setTheme } = useTheme();
  const isDesktop = useMemo(isDesktopDevice, []);
  const [panes, setPanes] = useState<WorkspacePanes>({
    "pane-1": null,
    "pane-2": null,
    "pane-3": null,
    "pane-4": null,
  });
  const [focusedPane, setFocusedPane] = useState<PaneKey>("pane-1");
  const [workspaceLayout, setWorkspaceLayout] = useState<WorkspaceLayout>(() => {
    const stored = window.localStorage.getItem("canopy-studio.workspaceLayout");
    if (
      stored === "single" ||
      stored === "two" ||
      stored === "three" ||
      stored === "quad"
    ) {
      return stored;
    }
    return isDesktop &&
      window.localStorage.getItem("canopy-studio.splitView") === "true"
      ? "two"
      : "single";
  });
  const [columnRatios, setColumnRatios] = useState<LayoutRatios>(() => {
    const defaults: LayoutRatios = {
      two: [50, 50],
      three: [1 / 3, 1 / 3, 1 / 3].map((ratio) => ratio * 100),
    };
    try {
      const stored = JSON.parse(
        window.localStorage.getItem("canopy-studio.layoutRatios") ?? "null",
      ) as Partial<LayoutRatios> | null;
      const valid = (value: unknown, count: number): value is number[] =>
        Array.isArray(value) &&
        value.length === count &&
        value.every((ratio) => typeof ratio === "number" && ratio > 0) &&
        Math.abs(value.reduce((sum, ratio) => sum + ratio, 0) - 100) < 0.5;
      return {
        two: valid(stored?.two, 2) ? stored.two : defaults.two,
        three: valid(stored?.three, 3) ? stored.three : defaults.three,
      };
    } catch {
      return defaults;
    }
  });
  const [openingWorkspace, setOpeningWorkspace] =
    useState<WorkspaceContext | null>(null);
  const [workspaceError, setWorkspaceError] =
    useState<WorkspaceSwitchError | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [route, setRoute] = useState<AppRoute>(parseAppRoute);
  const workspaceSelectionRef = useRef(0);
  const appliedRouteRef = useRef("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = Number(window.localStorage.getItem("canopy-studio.sidebarWidth"));
    return Number.isFinite(saved) &&
      saved >= SIDEBAR_MIN_WIDTH &&
      saved <= SIDEBAR_MAX_WIDTH
      ? saved
      : SIDEBAR_DEFAULT_WIDTH;
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => window.localStorage.getItem("canopy-studio.sidebarCollapsed") === "true",
  );
  const [collapsedRepositories, setCollapsedRepositories] = useState<
    Set<string>
  >(() => new Set());
  const [importOpen, setImportOpen] = useState(false);
  const [worktreeRepository, setWorktreeRepository] =
    useState<RepositorySummary | null>(null);
  const [deleteWorktreeTarget, setDeleteWorktreeTarget] =
    useState<DeleteWorktreeTarget | null>(null);
  const [renameRepositoryTarget, setRenameRepositoryTarget] =
    useState<RepositorySummary | null>(null);
  const [switchBranchTarget, setSwitchBranchTarget] =
    useState<SwitchWorktreeBranchTarget | null>(null);
  const [taskCenterOpen, setTaskCenterOpen] = useState(false);

  const repositories = useQuery({
    queryKey: ["repositories"],
    queryFn: api.repositories,
    refetchInterval: 5_000,
  });
  const taskCenter = useQuery({
    queryKey: ["tasks"],
    queryFn: api.tasks,
    staleTime: 2_000,
    refetchInterval: taskCenterOpen ? 3_000 : 10_000,
  });
  const runtimeHealth = useQuery({
    queryKey: ["runtime-health"],
    queryFn: api.health,
    staleTime: 60_000,
    refetchInterval: 60_000,
  });

  const focusedSession = panes[focusedPane];
  const hasAnySession = PANE_KEYS.some((paneKey) => panes[paneKey] !== null);
  const integratedMobileHeader =
    !isDesktop && route.type === "worktree" && hasAnySession;
  const layoutColumns = LAYOUT_COLUMNS[workspaceLayout];
  const ratioKey = workspaceLayout === "three" ? "three" : "two";
  const activeRatios =
    workspaceLayout === "single" ? [100] : columnRatios[ratioKey];
  const workspaceGridColumns = activeRatios
    .map((ratio, index) =>
      index === activeRatios.length - 1
        ? `minmax(0, ${ratio}%)`
        : `minmax(0, ${ratio}%) 5px`,
    )
    .join(" ");
  const selectedWorktreePath =
    openingWorkspace?.worktree.path ??
    focusedSession?.worktree.path ??
    workspaceError?.workspace.worktree.path ??
    null;
  const panesRef = useRef<WorkspacePanes>(panes);
  const worktreeRevisionRef = useRef(new Map<string, string>());

  const navigateRoute = (next: AppRoute, replace = false) => {
    const nextPath = appRoutePath(next);
    const currentPath = `${window.location.pathname}${window.location.search}`;
    if (currentPath !== nextPath) {
      window.history[replace ? "replaceState" : "pushState"]({}, "", nextPath);
    }
    setRoute(next);
  };

  const closeSettings = () => {
    if (focusedSession) {
      navigateRoute(
        {
          type: "worktree",
          repositoryId: focusedSession.repositoryId,
          worktreePath: focusedSession.worktree.path,
        },
        true,
      );
    } else {
      navigateRoute({ type: "home" }, true);
    }
  };

  useEffect(() => {
    const updateRoute = () => setRoute(parseAppRoute());
    window.addEventListener("popstate", updateRoute);
    return () => window.removeEventListener("popstate", updateRoute);
  }, []);

  useEffect(() => {
    panesRef.current = panes;
  }, [panes]);

  useEffect(() => {
    if (!isDesktop) return;
    window.localStorage.setItem("canopy-studio.workspaceLayout", workspaceLayout);
    window.localStorage.setItem(
      "canopy-studio.layoutRatios",
      JSON.stringify(columnRatios),
    );
  }, [columnRatios, isDesktop, workspaceLayout]);

  useEffect(() => {
    if (!isDesktop) return;
    window.localStorage.setItem(
      "canopy-studio.sidebarCollapsed",
      String(sidebarCollapsed),
    );
    window.localStorage.setItem("canopy-studio.sidebarWidth", String(sidebarWidth));
  }, [isDesktop, sidebarCollapsed, sidebarWidth]);

  const applyWorktreeConversationState = (
    workspace: WorkspaceContext,
    state: WorktreeConversationState,
  ) => {
    if (state.revision !== "uninitialized") {
      const previous = worktreeRevisionRef.current.get(workspace.worktree.path);
      if (previous && state.revision < previous) return;
      worktreeRevisionRef.current.set(workspace.worktree.path, state.revision);
    }
    setPanes((current) => {
      let changed = false;
      const update = (
        session: WorkspaceSession | null,
      ): WorkspaceSession | null => {
        if (!session || session.worktree.path !== workspace.worktree.path) {
          return session;
        }
        const conversationId = state.conversation?.id;
        if (session.conversationId === conversationId) return session;
        changed = true;
        if (conversationId && !session.conversationId) {
          return {
            ...session,
            conversationId,
            mode: "conversation",
          };
        }
        return {
          ...session,
          conversationId,
          mode: "conversation",
          viewKey: conversationId
            ? `conversation:${conversationId}:${state.revision}`
            : `draft:${workspace.worktree.path}:${state.revision}`,
        };
      };
      const next = Object.fromEntries(
        PANE_KEYS.map((paneKey) => [paneKey, update(current[paneKey])]),
      ) as WorkspacePanes;
      return changed ? next : current;
    });
  };

  const toggleRepository = (repositoryId: string) => {
    setCollapsedRepositories((current) => {
      const next = new Set(current);
      if (next.has(repositoryId)) next.delete(repositoryId);
      else next.add(repositoryId);
      return next;
    });
  };

  const handleConversationCreated = (
    paneKey: PaneKey,
    conversation: ConversationSummary,
  ) => {
    setPanes((current) => {
      const session = current[paneKey];
      if (!session || session.worktree.path !== conversation.worktreePath) {
        return current;
      }
      return {
        ...current,
        [paneKey]: { ...session, conversationId: conversation.id },
      };
    });
    void queryClient.invalidateQueries({ queryKey: ["repositories"] });
  };

  const handleConversationSelected = (
    paneKey: PaneKey,
    conversation: ConversationSummary,
  ) => {
    setPanes((current) => {
      const session = current[paneKey];
      if (!session || session.worktree.path !== conversation.worktreePath) {
        return current;
      }
      return {
        ...current,
        [paneKey]: {
          ...session,
          conversationId: conversation.id,
          mode: "conversation",
          viewKey: `conversation:${conversation.id}:${conversation.updatedAt}`,
        },
      };
    });
  };

  const setSessionMode = (paneKey: PaneKey, mode: SessionMode) => {
    setPanes((current) => ({
      ...current,
      [paneKey]: current[paneKey]
        ? { ...current[paneKey], mode }
        : current[paneKey],
    }));
  };

  const startNewConversation = async (paneKey: PaneKey) => {
    const current = panesRef.current[paneKey];
    if (!current) return;
    const state = await api.startNewWorktreeConversation(
      current.repositoryId,
      current.worktree.path,
    );
    applyWorktreeConversationState(current, state);
  };

  const changeWorkspaceLayout = (layout: WorkspaceLayout) => {
    if (!isDesktop) return;
    const visiblePanes = LAYOUT_PANE_ORDER[layout];
    setPanes((current) => {
      if (
        visiblePanes.includes(focusedPane) ||
        current[focusedPane] === null
      ) {
        return current;
      }
      const targetPane = visiblePanes[visiblePanes.length - 1];
      const next = { ...current };
      [next[focusedPane], next[targetPane]] = [
        next[targetPane],
        next[focusedPane],
      ];
      return next;
    });
    setWorkspaceLayout(layout);
    setFocusedPane((current) =>
      visiblePanes.includes(current)
        ? current
        : visiblePanes[visiblePanes.length - 1],
    );
  };

  const startSidebarResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isDesktop) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    const maxWidth = Math.max(
      SIDEBAR_MIN_WIDTH,
      Math.min(SIDEBAR_MAX_WIDTH, window.innerWidth - 320),
    );
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const handleMove = (move: PointerEvent) => {
      setSidebarWidth(
        Math.max(
          SIDEBAR_MIN_WIDTH,
          Math.min(maxWidth, startWidth + move.clientX - startX),
        ),
      );
    };
    const handleEnd = () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleEnd);
      window.removeEventListener("pointercancel", handleEnd);
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleEnd);
    window.addEventListener("pointercancel", handleEnd);
  };

  const startSplitResize = (
    event: ReactPointerEvent<HTMLDivElement>,
    dividerIndex: number,
  ) => {
    const container = event.currentTarget.parentElement;
    if (!container) return;
    event.preventDefault();
    const ratioKey = workspaceLayout === "three" ? "three" : "two";
    const ratios = columnRatios[ratioKey];
    if (dividerIndex < 0 || dividerIndex >= ratios.length - 1) return;
    const bounds = container.getBoundingClientRect();
    const availableWidth = Math.max(1, bounds.width - (ratios.length - 1) * 5);
    const startX = event.clientX;
    const pairTotal = ratios[dividerIndex] + ratios[dividerIndex + 1];
    const minRatio = 18;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const handleMove = (move: PointerEvent) => {
      const delta = ((move.clientX - startX) / availableWidth) * 100;
      const nextLeft = Math.max(
        minRatio,
        Math.min(pairTotal - minRatio, ratios[dividerIndex] + delta),
      );
      const nextRight = pairTotal - nextLeft;
      setColumnRatios((current) => ({
        ...current,
        [ratioKey]: current[ratioKey].map((ratio, index) =>
          index === dividerIndex
            ? nextLeft
            : index === dividerIndex + 1
              ? nextRight
              : ratio,
        ),
      }));
    };
    const handleEnd = () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleEnd);
      window.removeEventListener("pointercancel", handleEnd);
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleEnd);
    window.addEventListener("pointercancel", handleEnd);
  };

  const handleSidebarResizeKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    setSidebarWidth((current) =>
      Math.max(
        SIDEBAR_MIN_WIDTH,
        Math.min(
          SIDEBAR_MAX_WIDTH,
          current + (event.key === "ArrowLeft" ? -8 : 8),
        ),
      ),
    );
  };

  const handleSplitResizeKey = (
    event: KeyboardEvent<HTMLDivElement>,
    dividerIndex: number,
  ) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const ratioKey = workspaceLayout === "three" ? "three" : "two";
    const delta = event.key === "ArrowLeft" ? -2 : 2;
    setColumnRatios((current) => {
      const ratios = current[ratioKey];
      const pairTotal = ratios[dividerIndex] + ratios[dividerIndex + 1];
      const nextLeft = Math.max(
        18,
        Math.min(pairTotal - 18, ratios[dividerIndex] + delta),
      );
      return {
        ...current,
        [ratioKey]: ratios.map((ratio, index) =>
          index === dividerIndex
            ? nextLeft
            : index === dividerIndex + 1
              ? pairTotal - nextLeft
              : ratio,
        ),
      };
    });
  };

  const closePane = (paneKey: PaneKey) => {
    setWorkspaceError(null);
    const current = panesRef.current;
    const visiblePanes = LAYOUT_PANE_ORDER[workspaceLayout];
    const closedIndex = visiblePanes.indexOf(paneKey);
    const remainingPanes = visiblePanes.filter(
      (candidate) => candidate !== paneKey,
    );
    const nextLayout = layoutForPaneCount(remainingPanes.length);
    const nextPaneKeys = LAYOUT_PANE_ORDER[nextLayout];
    const nextPanes: WorkspacePanes = {
      "pane-1": null,
      "pane-2": null,
      "pane-3": null,
      "pane-4": null,
    };
    remainingPanes.slice(0, nextPaneKeys.length).forEach((oldPaneKey, index) => {
      nextPanes[nextPaneKeys[index]] = current[oldPaneKey];
    });
    const nextFocusedPane =
      nextPaneKeys[
        Math.max(0, Math.min(closedIndex, nextPaneKeys.length - 1))
      ];
    const nextSession = nextPanes[nextFocusedPane];
    if (nextSession) {
      navigateRoute({
        type: "worktree",
        repositoryId: nextSession.repositoryId,
        worktreePath: nextSession.worktree.path,
      });
    } else {
      navigateRoute({ type: "home" });
    }
    setPanes(nextPanes);
    setWorkspaceLayout(nextLayout);
    setFocusedPane(nextFocusedPane);
  };

  const selectWorktree = async (
    workspace: WorkspaceContext,
    options: { navigate?: boolean } = {},
  ) => {
    const nextRoute: AppRoute = {
      type: "worktree",
      repositoryId: workspace.repositoryId,
      worktreePath: workspace.worktree.path,
    };
    appliedRouteRef.current = appRouteKey(nextRoute);
    if (options.navigate !== false) navigateRoute(nextRoute);
    setRouteError(null);
    const existingPane = PANE_KEYS.find(
      (paneKey) =>
        panesRef.current[paneKey]?.worktree.path === workspace.worktree.path,
    );
    if (existingPane) {
      setFocusedPane(existingPane);
      if (!LAYOUT_PANE_ORDER[workspaceLayout].includes(existingPane)) {
        setWorkspaceLayout(layoutForPaneKey(existingPane));
      }
      setSidebarOpen(false);
      return;
    }
    const targetPane = focusedPane;
    const selection = workspaceSelectionRef.current + 1;
    workspaceSelectionRef.current = selection;
    setSidebarOpen(false);
    setWorkspaceError(null);
    setOpeningWorkspace(workspace);

    try {
      const state = await api.currentWorktreeConversation(
        workspace.repositoryId,
        workspace.worktree.path,
      );
      if (workspaceSelectionRef.current !== selection) return;
      const conversation = state.conversation;
      if (state.revision !== "uninitialized") {
        worktreeRevisionRef.current.set(
          workspace.worktree.path,
          state.revision,
        );
      }
      setPanes((current) => {
        const next = { ...current };
        for (const paneKey of PANE_KEYS) {
          if (
            paneKey !== targetPane &&
            next[paneKey]?.worktree.path === workspace.worktree.path
          ) {
            next[paneKey] = null;
          }
        }
        next[targetPane] = {
          ...workspace,
          conversationId: conversation?.id,
          mode: "conversation",
          viewKey: conversation
            ? `conversation:${conversation.id}:${state.revision}`
            : `draft:${workspace.worktree.path}:${state.revision}`,
        };
        return next;
      });
      setFocusedPane(targetPane);
    } catch (error) {
      if (workspaceSelectionRef.current !== selection) return;
      setWorkspaceError({
        workspace,
        paneKey: targetPane,
        message:
          error instanceof Error
            ? error.message
            : t("loadConversationError"),
      });
    } finally {
      if (workspaceSelectionRef.current === selection) {
        setOpeningWorkspace(null);
      }
    }
  };

  const openTaskConversation = async (task: TaskCenterItem) => {
    const repository = repositories.data?.find(
      (candidate) => candidate.id === task.repositoryId,
    );
    const worktree = repository?.worktrees.find(
      (candidate) => candidate.path === task.worktreePath,
    );
    if (!repository || !worktree) {
      throw new Error(t("taskWorktreeNotFound"));
    }
    const workspace: WorkspaceContext = {
      repositoryId: repository.id,
      repositoryName: repository.name,
      worktree,
    };
    await selectWorktree(workspace);
    if (!task.conversationId) {
      setTaskCenterOpen(false);
      return;
    }
    const state = await api.selectWorktreeConversation(
      repository.id,
      worktree.path,
      task.conversationId,
    );
    applyWorktreeConversationState(workspace, state);
    await api.markConversationRead(task.conversationId);
    await queryClient.invalidateQueries({ queryKey: ["tasks"] });
    setTaskCenterOpen(false);
  };

  const sendTaskMessage = async (task: TaskCenterItem, text: string) => {
    const message = text.trim();
    if (!message) return;
    if (task.status === "approval") {
      throw new Error(t("taskQuickApprovalBlocked"));
    }
    const repository = repositories.data?.find(
      (candidate) => candidate.id === task.repositoryId,
    );
    const worktree = repository?.worktrees.find(
      (candidate) => candidate.path === task.worktreePath,
    );
    if (!repository || !worktree) {
      throw new Error(t("taskWorktreeNotFound"));
    }

    if (!task.conversationId) {
      const conversation = await api.createConversation(
        repository.id,
        worktree.path,
      );
      await api.startTurn(conversation.id, message);
    } else if (task.status === "running") {
      if (!task.activeTurnId) {
        throw new Error(t("taskQuickStale"));
      }
      await api.steerTurn(task.conversationId, task.activeTurnId, message);
    } else {
      await api.startTurn(task.conversationId, message);
    }
    await queryClient.invalidateQueries({ queryKey: ["tasks"] });
  };

  const handleWorktreeDeleted = async (
    target: DeleteWorktreeTarget,
    _result: RemoveWorktreeResult,
  ) => {
    setDeleteWorktreeTarget(null);
    const nextPanes = Object.fromEntries(
      PANE_KEYS.map((paneKey) => [
        paneKey,
        panesRef.current[paneKey]?.worktree.path === target.worktree.path
          ? null
          : panesRef.current[paneKey],
      ]),
    ) as WorkspacePanes;
    panesRef.current = nextPanes;
    setPanes(nextPanes);
    void queryClient.invalidateQueries({ queryKey: ["repositories"] });

    if (
      route.type === "worktree" &&
      route.repositoryId === target.repository.id &&
      route.worktreePath === target.worktree.path
    ) {
      const primary = target.repository.worktrees.find(
        (worktree) => worktree.primary,
      );
      if (primary) {
        await selectWorktree({
          repositoryId: target.repository.id,
          repositoryName: target.repository.name,
          worktree: primary,
        });
      } else {
        navigateRoute({ type: "home" });
      }
    }
  };

  const handleWorktreeBranchSwitched = (
    target: SwitchWorktreeBranchTarget,
    result: {
      worktree: WorktreeSummary;
      conversationState: WorktreeConversationState;
    },
  ) => {
    setSwitchBranchTarget(null);
    const { conversationState } = result;
    worktreeRevisionRef.current.set(
      target.worktree.path,
      conversationState.revision,
    );
    setPanes((current) => {
      const next = { ...current };
      for (const paneKey of PANE_KEYS) {
        const session = next[paneKey];
        if (
          !session ||
          session.repositoryId !== target.repository.id ||
          session.worktree.path !== target.worktree.path
        ) {
          continue;
        }
        const conversation = conversationState.conversation;
        next[paneKey] = {
          ...session,
          worktree: result.worktree,
          conversationId: conversation?.id,
          mode: "conversation",
          viewKey: conversation
            ? `conversation:${conversation.id}:${conversationState.revision}`
            : `draft:${target.worktree.path}:${conversationState.revision}`,
        };
      }
      return next;
    });
    void queryClient.invalidateQueries({ queryKey: ["repositories"] });
  };

  const handleRepositoryRenamed = (renamed: RepositorySummary) => {
    setRenameRepositoryTarget(null);
    setPanes((current) => {
      let changed = false;
      const next = { ...current };
      for (const paneKey of PANE_KEYS) {
        const session = next[paneKey];
        if (!session || session.repositoryId !== renamed.id) continue;
        next[paneKey] = {
          ...session,
          repositoryName: renamed.name,
        };
        changed = true;
      }
      return changed ? next : current;
    });
    void queryClient.invalidateQueries({ queryKey: ["repositories"] });
  };

  useEffect(() => {
    if (route.type === "settings") return;
    if (route.type === "home") {
      appliedRouteRef.current = "home";
      setRouteError(null);
      setWorkspaceError(null);
      if (hasAnySession) {
        setPanes({
          "pane-1": null,
          "pane-2": null,
          "pane-3": null,
          "pane-4": null,
        });
        setWorkspaceLayout("single");
        setFocusedPane("pane-1");
      }
      return;
    }
    const key = appRouteKey(route);
    if (appliedRouteRef.current === key) return;
    if (!repositories.data) return;
    const repository = repositories.data.find(
      (candidate) => candidate.id === route.repositoryId,
    );
    const worktree = repository?.worktrees.find(
      (candidate) => candidate.path === route.worktreePath,
    );
    appliedRouteRef.current = key;
    if (!repository || !worktree) {
      setRouteError(t("workspaceRouteNotFound"));
      return;
    }
    void selectWorktree(
      {
        repositoryId: repository.id,
        repositoryName: repository.name,
        worktree,
      },
      { navigate: false },
    );
  }, [route, repositories.data, hasAnySession, t]);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let retryTimer: number | undefined;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      socket = new WebSocket(websocketUrl());
      socket.onopen = () => {
        const seen = new Set<string>();
        for (const session of Object.values(panesRef.current)) {
          if (!session || seen.has(session.worktree.path)) continue;
          seen.add(session.worktree.path);
          void api
            .currentWorktreeConversation(
              session.repositoryId,
              session.worktree.path,
            )
            .then((state) => applyWorktreeConversationState(session, state))
            .catch(() => undefined);
        }
      };
      socket.onmessage = (message) => {
        try {
          const event = JSON.parse(message.data as string) as unknown;
          if (isRepositoryWorktreesChangedEvent(event)) {
            if (event.action === "removed") {
              setPanes((current) => {
                let changed = false;
                const next = { ...current };
                for (const paneKey of PANE_KEYS) {
                  if (
                    next[paneKey]?.repositoryId === event.repositoryId &&
                    next[paneKey]?.worktree.path === event.worktreePath
                  ) {
                    next[paneKey] = null;
                    changed = true;
                  }
                }
                return changed ? next : current;
              });
            }
            void queryClient
              .invalidateQueries({ queryKey: ["repositories"] })
              .then(() => {
                if (event.action !== "switched") return;
                const repositories =
                  queryClient.getQueryData<RepositorySummary[]>([
                    "repositories",
                  ]) ?? [];
                const worktree = repositories
                  .find((repository) => repository.id === event.repositoryId)
                  ?.worktrees.find(
                    (candidate) => candidate.path === event.worktreePath,
                  );
                if (!worktree) return;
                setPanes((current) => {
                  let changed = false;
                  const next = { ...current };
                  for (const paneKey of PANE_KEYS) {
                    if (
                      next[paneKey]?.repositoryId === event.repositoryId &&
                      next[paneKey]?.worktree.path === event.worktreePath
                    ) {
                      next[paneKey] = {
                        ...next[paneKey]!,
                        worktree,
                      };
                      changed = true;
                    }
                  }
                  return changed ? next : current;
                });
              });
            return;
          }
          if (!isWorktreeConversationEvent(event)) return;
          const current = Object.values(panesRef.current).find(
            (session) =>
              session?.repositoryId === event.repositoryId &&
              session.worktree.path === event.worktreePath,
          );
          if (!current) return;
          applyWorktreeConversationState(
            {
              repositoryId: event.repositoryId,
              repositoryName: current.repositoryName,
              worktree: current.worktree,
            },
            event,
          );
        } catch {
          // Ignore malformed messages; the conversation socket also reconnects.
        }
      };
      socket.onclose = () => {
        if (!disposed) retryTimer = window.setTimeout(connect, 1_500);
      };
    };

    connect();
    return () => {
      disposed = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      socket?.close();
    };
  }, []);

  return (
    <div
      className={`app-shell ${
        isDesktop && sidebarCollapsed ? "sidebar-collapsed" : ""
      }`}
    >
      <aside
        className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}
        style={
          isDesktop
            ? {
                width: sidebarWidth,
                minWidth: sidebarWidth,
                flexBasis: sidebarWidth,
              }
            : undefined
        }
      >
        <div className="brand-row">
          <div className="brand-mark">
            <ParallelMark />
          </div>
          <div>
            <div className="brand-name">Canopy Studio</div>
          </div>
          <button
            className="icon-button sidebar-collapse-button"
            onClick={() => setSidebarCollapsed(true)}
            title={t("closeNavigation")}
            aria-label={t("closeNavigation")}
            aria-expanded="true"
          >
            <PanelLeftClose size={16} />
          </button>
          <button
            className="icon-button mobile-only"
            onClick={() => setSidebarOpen(false)}
            title={t("closeNavigation")}
            aria-label={t("closeNavigation")}
          >
            <X size={18} />
          </button>
        </div>

        <>
            <button
              className="add-repository"
              onClick={() => setImportOpen(true)}
            >
              <Plus size={17} />
              {t("addRepository")}
            </button>

            <button
              type="button"
              className={`task-center-entry ${
                taskCenterOpen ? "task-center-entry-active" : ""
              }`}
              onClick={() => {
                setSidebarOpen(false);
                setTaskCenterOpen(true);
              }}
            >
              <Inbox size={16} />
              <span>{t("taskCenter")}</span>
              {(taskCenter.data?.counts.running ?? 0) > 0 && (
                <span className="task-center-running-count">
                  <span />
                  {taskCenter.data?.counts.running}
                </span>
              )}
              {(taskCenter.data?.counts.attention ?? 0) > 0 && (
                <span className="task-center-attention-count">
                  {taskCenter.data?.counts.attention}
                </span>
              )}
            </button>

            <div className="sidebar-section-label">
              <span>{t("workspaces")}</span>
              <button
                className="icon-button"
                onClick={() => void repositories.refetch()}
                title={t("refreshRepositories")}
                aria-label={t("refreshRepositories")}
              >
                <RefreshCw
                  size={14}
                  className={repositories.isFetching ? "spin" : undefined}
                />
              </button>
            </div>

            <div className="repository-list">
              {repositories.data?.map((repository) => (
            <section className="repository" key={repository.id}>
              <div className="repository-heading">
                <button
                  className="repository-toggle"
                  onClick={() => toggleRepository(repository.id)}
                  aria-expanded={!collapsedRepositories.has(repository.id)}
                  aria-label={repository.name}
                >
                  <ChevronDown
                    size={14}
                    className={
                      collapsedRepositories.has(repository.id)
                        ? "repository-chevron-collapsed"
                        : undefined
                    }
                  />
                  <FolderGit2 size={16} />
                  <span title={repository.rootPath}>{repository.name}</span>
                </button>
                <button
                  className="icon-button repository-rename-action"
                  onClick={() => setRenameRepositoryTarget(repository)}
                  title={t("renameRepository")}
                  aria-label={t("renameRepositoryIn", {
                    repository: repository.name,
                  })}
                >
                  <Pencil size={14} />
                </button>
                <button
                  className="icon-button"
                  onClick={() => setWorktreeRepository(repository)}
                  title={t("createFeatureTitle")}
                  aria-label={t("createWorktreeIn", {
                    repository: repository.name,
                  })}
                >
                  <GitBranchPlus size={16} />
                </button>
              </div>
              {!collapsedRepositories.has(repository.id) && (
                <div className="worktree-list">
                  {repository.worktrees.map((worktree) => {
                    const active = selectedWorktreePath === worktree.path;
                    return (
                      <div
                        className={`worktree-row ${active ? "worktree-row-active" : ""}`}
                        key={worktree.path}
                      >
                        <button
                          className="worktree-main"
                          title={`${worktreeLabel(worktree)} · ${branchLabel(worktree)} · ${worktree.path}`}
                          onClick={() =>
                            void selectWorktree({
                              repositoryId: repository.id,
                              repositoryName: repository.name,
                              worktree,
                            })
                          }
                        >
                          <span className="worktree-topline">
                            <Folder size={14} />
                            <span className="worktree-branch">
                              {worktreeLabel(worktree)}
                            </span>
                            {worktree.dirty && (
                              <span
                                className="dirty-dot"
                                title={t("uncommittedChanges")}
                              />
                            )}
                            {worktree.primary && (
                              <span
                                className="primary-label"
                                title={t("localCheckoutDescription")}
                              >
                                {t("localCheckout")}
                              </span>
                            )}
                          </span>
                        </button>
                        {worktree.primary ? (
                          <button
                            type="button"
                            className="worktree-row-action"
                            onClick={() => {
                              setSwitchBranchTarget({
                                repository,
                                worktree,
                              });
                            }}
                            title={t("switchWorktreeBranch")}
                            aria-label={t("switchWorktreeBranchIn", {
                              worktree: worktreeLabel(worktree),
                            })}
                          >
                            <ArrowLeftRight size={13} />
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="worktree-row-action worktree-row-action-danger"
                            onClick={() => {
                              setDeleteWorktreeTarget({
                                repository,
                                worktree,
                              });
                            }}
                            title={t("deleteWorktreeAction")}
                            aria-label={t("deleteWorktreeIn", {
                              worktree: worktreeLabel(worktree),
                            })}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
              ))}

              {repositories.isLoading && (
                <div className="sidebar-loading">
                  <LoaderCircle size={16} className="spin" />
                  {t("loadingWorkspaces")}
                </div>
              )}

              {!repositories.isLoading &&
                repositories.data?.length === 0 && (
                  <div className="sidebar-empty">{t("sidebarEmpty")}</div>
                )}
            </div>
        </>

        <div className="sidebar-footer">
          <LanguageSwitcher />
          <ThemeSwitcher theme={theme} setTheme={setTheme} />
          <div className="sidebar-meta">
            <button
              type="button"
              className={`sidebar-option-toggle sidebar-settings-button ${
                route.type === "settings" ? "sidebar-option-toggle-active" : ""
              }`}
              onClick={() => {
                navigateRoute({ type: "settings" });
                setSidebarOpen(false);
              }}
              title={t("settingsTitle")}
              aria-label={t("settingsTitle")}
            >
              <Settings2 size={12} />
            </button>
            <SidebarVersion fallbackVersion={runtimeHealth.data?.version} />
          </div>
        </div>
        {isDesktop && !sidebarCollapsed && (
          <div
            className="sidebar-resize-handle"
            role="separator"
            aria-orientation="vertical"
            aria-label={t("resizeSidebar")}
            aria-valuemin={SIDEBAR_MIN_WIDTH}
            aria-valuemax={SIDEBAR_MAX_WIDTH}
            aria-valuenow={Math.round(sidebarWidth)}
            tabIndex={0}
            onPointerDown={startSidebarResize}
            onKeyDown={handleSidebarResizeKey}
            onDoubleClick={() => setSidebarWidth(SIDEBAR_DEFAULT_WIDTH)}
          />
        )}
      </aside>

      {sidebarOpen && (
        <button
          className="sidebar-backdrop"
          title={t("closeNavigation")}
          aria-label={t("closeNavigation")}
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <main
        className={`main-panel ${
          integratedMobileHeader ? "mobile-integrated-header" : ""
        }`}
      >
        {isDesktop && sidebarCollapsed ? (
          <button
            className="icon-button desktop-sidebar-expand-floating"
            onClick={() => setSidebarCollapsed(false)}
            title={t("openNavigation")}
            aria-label={t("openNavigation")}
            aria-expanded="false"
          >
            <PanelLeftOpen size={17} />
          </button>
        ) : !isDesktop ? (
          <header
            className={`topbar mobile-topbar ${
              integratedMobileHeader ? "mobile-topbar-overlay" : ""
            } ${sidebarOpen ? "mobile-topbar-hidden" : ""}`}
          >
            <button
              className="icon-button mobile-nav-button"
              onClick={() => setSidebarOpen(true)}
              title={t("openNavigation")}
              aria-label={t("openNavigation")}
            >
              <Menu size={19} />
            </button>
          </header>
        ) : null}

        {route.type === "settings" ? (
          <SettingsPage onClose={closeSettings} />
        ) : routeError ? (
          <div className="workspace-error-state">
            <AlertCircle size={20} />
            <strong>{t("workspaceRouteNotFound")}</strong>
            <span>{routeError}</span>
            <button
              type="button"
              className="secondary-button"
              onClick={() => navigateRoute({ type: "home" })}
            >
              {t("returnHome")}
            </button>
          </div>
        ) : openingWorkspace && !hasAnySession ? (
          <div className="workspace-loading-state">
            <LoaderCircle size={18} className="spin" />
            <span>{t("openingWorkspace")}</span>
          </div>
        ) : workspaceError && !hasAnySession ? (
          <div className="workspace-error-state">
            <AlertCircle size={20} />
            <strong>{t("loadConversationError")}</strong>
            <span>{workspaceError.message}</span>
            <button
              className="secondary-button"
              onClick={() => void selectWorktree(workspaceError.workspace)}
            >
              <RefreshCw size={14} />
              {t("retry")}
            </button>
          </div>
        ) : hasAnySession ? (
          <div
            className={`workspace-panes workspace-layout-${workspaceLayout} ${
              workspaceLayout !== "single" ? "workspace-panes-grid" : ""
            }`}
            style={
              workspaceLayout !== "single"
                ? { gridTemplateColumns: workspaceGridColumns }
                : undefined
            }
          >
            {layoutColumns.map((column, columnIndex) => (
              <Fragment key={`column-${columnIndex}`}>
                <div
                  className={`workspace-column ${
                    column.length > 1 ? "workspace-column-stacked" : ""
                  }`}
                >
                  {column.map((paneKey) => {
                    const session = panes[paneKey];
                    const focused = focusedPane === paneKey;
                    return session ? (
                      <section
                        className={`workspace-pane ${
                          workspaceLayout !== "single"
                            ? "workspace-pane-split"
                            : ""
                        } ${focused ? "workspace-pane-focused" : ""}`}
                        key={paneKey}
                        onPointerDownCapture={() => setFocusedPane(paneKey)}
                      >
                        <ChatPanel
                          key={`${paneKey}:${session.viewKey}`}
                          session={session}
                          mode={session.mode}
                          onModeChange={(mode) =>
                            setSessionMode(paneKey, mode)
                          }
                          onNewConversation={() =>
                            startNewConversation(paneKey)
                          }
                          onConversationCreated={(conversation) =>
                            handleConversationCreated(paneKey, conversation)
                          }
                          onConversationSelected={(conversation) =>
                            handleConversationSelected(paneKey, conversation)
                          }
                          onConversationArchived={(state) =>
                            applyWorktreeConversationState(session, state)
                          }
                          onConversationRead={() => {
                            void queryClient.invalidateQueries({
                              queryKey: ["tasks"],
                            });
                          }}
                          isDesktop={isDesktop}
                          isFocused={focused}
                          workspaceLayout={workspaceLayout}
                          onLayoutChange={changeWorkspaceLayout}
                          onClosePane={() => closePane(paneKey)}
                        />
                      </section>
                    ) : (
                      <EmptyWorkspacePane
                        key={paneKey}
                        focused={focused}
                        loading={Boolean(openingWorkspace)}
                        error={
                          workspaceError?.paneKey === paneKey
                            ? workspaceError.message
                            : null
                        }
                        onFocus={() => setFocusedPane(paneKey)}
                        onClose={() => closePane(paneKey)}
                        onRetry={
                          workspaceError?.paneKey === paneKey
                            ? () =>
                                void selectWorktree(workspaceError.workspace)
                            : undefined
                        }
                      />
                    );
                  })}
                </div>
                {workspaceLayout !== "single" &&
                  columnIndex < layoutColumns.length - 1 && (
                    <div
                      className="split-resize-handle"
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={t("resizePanes")}
                      aria-valuemin={18}
                      aria-valuemax={82}
                      aria-valuenow={Math.round(activeRatios[columnIndex])}
                      tabIndex={0}
                      onPointerDown={(event) =>
                        startSplitResize(event, columnIndex)
                      }
                      onKeyDown={(event) =>
                        handleSplitResizeKey(event, columnIndex)
                      }
                      onDoubleClick={() =>
                        setColumnRatios((current) => ({
                          ...current,
                          [ratioKey]: activeRatios.map(
                            () => 100 / activeRatios.length,
                          ),
                        }))
                      }
                    />
                  )}
              </Fragment>
            ))}
          </div>
        ) : (
          <Welcome />
        )}
      </main>

      {importOpen && (
        <ImportRepositoryDialog
          onClose={() => setImportOpen(false)}
          onImported={() => {
            setImportOpen(false);
            void repositories.refetch();
          }}
        />
      )}

      {worktreeRepository && (
        <CreateFeatureDialog
          repository={worktreeRepository}
          onClose={() => setWorktreeRepository(null)}
          onCreated={(worktree) => {
            const repository = worktreeRepository;
            setWorktreeRepository(null);
            void repositories.refetch();
            void selectWorktree({
              repositoryId: repository.id,
              repositoryName: repository.name,
              worktree,
            });
          }}
        />
      )}

      {deleteWorktreeTarget && (
        <DeleteWorktreeDialog
          repositoryId={deleteWorktreeTarget.repository.id}
          repositoryName={deleteWorktreeTarget.repository.name}
          worktree={deleteWorktreeTarget.worktree}
          onClose={() => setDeleteWorktreeTarget(null)}
          onDeleted={(result) =>
            void handleWorktreeDeleted(deleteWorktreeTarget, result)
          }
        />
      )}

      {switchBranchTarget && (
        <SwitchWorktreeBranchDialog
          repository={switchBranchTarget.repository}
          worktree={switchBranchTarget.worktree}
          onClose={() => setSwitchBranchTarget(null)}
          onSwitched={(result) =>
            handleWorktreeBranchSwitched(switchBranchTarget, result)
          }
        />
      )}

      {renameRepositoryTarget && (
        <RenameRepositoryDialog
          repository={renameRepositoryTarget}
          onClose={() => setRenameRepositoryTarget(null)}
          onRenamed={handleRepositoryRenamed}
        />
      )}

      {taskCenterOpen && (
        <TaskCenterDrawer
          snapshot={taskCenter.data}
          loading={taskCenter.isLoading}
          error={taskCenter.error}
          onClose={() => setTaskCenterOpen(false)}
          onOpenTask={openTaskConversation}
          onSendTaskMessage={sendTaskMessage}
        />
      )}
    </div>
  );
}

type TaskCenterFilter =
  | "all"
  | "approval"
  | "running"
  | "error"
  | "completed"
  | "idle";

function taskStatusLabel(
  status: TaskCenterStatus,
  t: ReturnType<typeof useI18n>["t"],
) {
  if (status === "approval") return t("taskStatusApproval");
  if (status === "error") return t("taskStatusError");
  if (status === "running") return t("taskStatusRunning");
  if (status === "idle") return t("taskStatusIdle");
  return t("taskStatusCompleted");
}

function TaskStatusIcon({ status }: { status: TaskCenterStatus }) {
  if (status === "approval") return <ListChecks size={14} />;
  if (status === "error") return <AlertCircle size={14} />;
  if (status === "running") {
    return <LoaderCircle size={14} className="spin" />;
  }
  if (status === "idle") return <Circle size={9} />;
  return <Check size={14} />;
}

function TaskCenterDrawer({
  snapshot,
  loading,
  error,
  onClose,
  onOpenTask,
  onSendTaskMessage,
}: {
  snapshot: TaskCenterSnapshot | undefined;
  loading: boolean;
  error: Error | null;
  onClose: () => void;
  onOpenTask: (task: TaskCenterItem) => Promise<void>;
  onSendTaskMessage: (task: TaskCenterItem, text: string) => Promise<void>;
}) {
  const { t, formatDateTime } = useI18n();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<TaskCenterFilter>("all");
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [quickTaskId, setQuickTaskId] = useState<string | null>(null);
  const [quickInput, setQuickInput] = useState("");
  const tasks = snapshot?.items ?? [];
  const filters: Array<{
    value: TaskCenterFilter;
    label: string;
    count: number;
  }> = [
    { value: "all", label: t("taskFilterAll"), count: tasks.length },
    {
      value: "approval",
      label: t("taskFilterApproval"),
      count: snapshot?.counts.approvals ?? 0,
    },
    {
      value: "running",
      label: t("taskFilterRunning"),
      count: snapshot?.counts.running ?? 0,
    },
    {
      value: "error",
      label: t("taskFilterError"),
      count: snapshot?.counts.errors ?? 0,
    },
    {
      value: "completed",
      label: t("taskFilterCompleted"),
      count: tasks.filter((task) => task.status === "completed").length,
    },
    {
      value: "idle",
      label: t("taskFilterIdle"),
      count: tasks.filter((task) => task.status === "idle").length,
    },
  ];
  const filtered =
    filter === "all" ? tasks : tasks.filter((task) => task.status === filter);

  const runTaskAction = async (
    task: TaskCenterItem,
    action: () => Promise<unknown>,
  ) => {
    setBusyTaskId(task.conversationId ?? task.worktreePath);
    setActionError(null);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: ["tasks"] });
      return true;
    } catch (actionFailure) {
      setActionError(
        actionFailure instanceof Error
          ? actionFailure.message
          : t("taskActionError"),
      );
      return false;
    } finally {
      setBusyTaskId(null);
    }
  };

  const renderTask = (task: TaskCenterItem) => {
    const taskKey = task.conversationId ?? task.worktreePath;
    const busy = busyTaskId === taskKey;
    const quickOpen = quickTaskId === taskKey;
    const quickUnavailable =
      task.status === "approval" ||
      (task.status === "running" && !task.activeTurnId);
    return (
      <article
        className={`task-center-card task-center-card-${task.status}`}
        key={task.conversationId}
      >
        <div className="task-center-card-top">
          <span className={`task-center-status task-center-status-${task.status}`}>
            <TaskStatusIcon status={task.status} />
            {taskStatusLabel(task.status, t)}
          </span>
          {task.unread && (
            <span className="task-center-unread">{t("taskUnread")}</span>
          )}
          {task.updatedAt && (
            <time dateTime={task.updatedAt}>
              {formatDateTime(task.updatedAt)}
            </time>
          )}
        </div>
        <h3>{task.title || t("taskNoInteraction")}</h3>
        <div className="task-center-context">
          <span>{task.repositoryName}</span>
          <span aria-hidden="true">/</span>
          <GitBranch size={12} />
          <span>{task.worktreeName}</span>
          {task.branchName && task.branchName !== task.worktreeName && (
            <code>{task.branchName}</code>
          )}
        </div>
        <div className="task-center-worktree-stats">
          <span>
            {task.worktreeStats.conversations} {t("taskConversationCount")}
          </span>
          {task.worktreeStats.approvals > 0 && (
            <span>{task.worktreeStats.approvals} {t("taskFilterApproval")}</span>
          )}
          {task.worktreeStats.running > 0 && (
            <span>{task.worktreeStats.running} {t("taskFilterRunning")}</span>
          )}
          {task.worktreeStats.errors > 0 && (
            <span>{task.worktreeStats.errors} {t("taskFilterError")}</span>
          )}
          {task.worktreeStats.unread > 0 && (
            <span>{task.worktreeStats.unread} {t("taskUnread")}</span>
          )}
        </div>
        {task.approval && (
          <div className="task-center-approval">
            <strong>
              {task.approval.kind === "command"
                ? t("taskApprovalCommand")
                : t("taskApprovalFileChange")}
            </strong>
            {task.approval.command && (
              <code title={task.approval.command}>
                {task.approval.command}
              </code>
            )}
            {task.approval.cwd && <span>{task.approval.cwd}</span>}
            {task.approval.reason && <p>{task.approval.reason}</p>}
          </div>
        )}
        <div className="task-center-actions">
          {task.conversationId && (
            <button
              type="button"
              className="secondary-button compact"
              disabled={busy}
              onClick={() => void runTaskAction(task, () => onOpenTask(task))}
            >
              <ArrowRight size={13} />
              {t("taskOpen")}
            </button>
          )}
          <button
            type="button"
            className="secondary-button compact"
            disabled={busy || quickUnavailable}
            title={
              task.status === "approval"
                ? t("taskQuickApprovalBlocked")
                : task.status === "running" && !task.activeTurnId
                  ? t("taskQuickStale")
                  : undefined
            }
            onClick={() => {
              setQuickInput("");
              setQuickTaskId((current) =>
                current === taskKey ? null : taskKey,
              );
            }}
          >
            <MessageSquare size={13} />
            {task.status === "running"
              ? t("taskQuickSteer")
              : t("taskQuickMessage")}
          </button>
          {task.status === "running" && task.activeTurnId && (
            <button
              type="button"
              className="secondary-button compact task-center-danger"
              disabled={busy}
              onClick={() =>
                void runTaskAction(task, () =>
                  api.interrupt(task.conversationId!, task.activeTurnId!),
                )
              }
            >
              <Square size={11} fill="currentColor" />
              {t("taskStop")}
            </button>
          )}
          {task.approval && (
            <>
              <button
                type="button"
                className="secondary-button compact"
                disabled={busy}
                onClick={() =>
                  void runTaskAction(task, () =>
                    api.respondApproval(
                      task.conversationId!,
                      task.approval!.requestId,
                      "decline",
                    ),
                  )
                }
              >
                {t("decline")}
              </button>
              <button
                type="button"
                className="primary-button compact"
                disabled={busy}
                onClick={() =>
                  void runTaskAction(task, () =>
                    api.respondApproval(
                      task.conversationId!,
                      task.approval!.requestId,
                      "accept",
                    ),
                  )
                }
              >
                {t("allowOnce")}
              </button>
            </>
          )}
        </div>
        {quickOpen && (
          <form
            className="task-center-quick-composer"
            onSubmit={async (event) => {
              event.preventDefault();
              const success = await runTaskAction(task, () =>
                onSendTaskMessage(task, quickInput),
              );
              if (success) {
                setQuickTaskId(null);
                setQuickInput("");
              }
            }}
          >
            <div className="task-center-quick-target">
              <MessageSquare size={12} />
              <span>
                {t("taskQuickTarget")}:
                {" "}
                {task.conversationId
                  ? task.title || t("taskNoInteraction")
                  : t("newConversation")}
              </span>
            </div>
            <div className="task-center-quick-row">
              <input
                type="text"
                value={quickInput}
                onChange={(event) => setQuickInput(event.target.value)}
                placeholder={
                  task.status === "running"
                    ? t("taskQuickSteerPlaceholder")
                    : t("taskQuickMessagePlaceholder")
                }
                autoFocus
              />
              <button
                type="submit"
                className="primary-button compact"
                disabled={!quickInput.trim() || busy}
                title={t("taskQuickSend")}
                aria-label={t("taskQuickSend")}
              >
                {busy ? (
                  <LoaderCircle size={13} className="spin" />
                ) : (
                  <ArrowUp size={14} />
                )}
              </button>
            </div>
          </form>
        )}
      </article>
    );
  };

  return (
    <div className="task-center-layer">
      <button
        type="button"
        className="task-center-backdrop"
        aria-label={t("close")}
        onClick={onClose}
      />
      <aside
        className="task-center-panel"
        role="dialog"
        aria-modal="true"
        aria-label={t("taskCenter")}
      >
        <header className="task-center-header">
          <div>
            <span>{t("taskCenterEyebrow")}</span>
            <h2>{t("taskCenter")}</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            title={t("close")}
            aria-label={t("close")}
          >
            <X size={16} />
          </button>
        </header>
        <div className="task-center-summary">
          <span>
            <strong>{snapshot?.counts.attention ?? 0}</strong>
            {t("taskNeedsAttention")}
          </span>
          <span>
            <strong>{snapshot?.counts.running ?? 0}</strong>
            {t("taskStatusRunning")}
          </span>
        </div>
        <div className="task-center-filters" role="tablist">
          {filters.map((item) => (
            <button
              type="button"
              role="tab"
              aria-selected={filter === item.value}
              className={
                filter === item.value ? "task-center-filter-active" : ""
              }
              key={item.value}
              onClick={() => setFilter(item.value)}
            >
              {item.label}
              <span>{item.count}</span>
            </button>
          ))}
        </div>
        {actionError && (
          <div className="inline-error task-center-error">
            <AlertCircle size={15} />
            {actionError}
          </div>
        )}
        <div className="task-center-scroll">
          {loading && !snapshot ? (
            <div className="task-center-empty">
              <LoaderCircle size={18} className="spin" />
              {t("loading")}
            </div>
          ) : error && !snapshot ? (
            <div className="task-center-empty task-center-empty-error">
              <AlertCircle size={18} />
              {error.message}
            </div>
          ) : filtered.length === 0 ? (
            <div className="task-center-empty">
              <Inbox size={22} />
              {t("taskCenterEmpty")}
            </div>
          ) : (
            <section className="task-center-section">
              <div className="task-center-section-title">
                <span>{t("taskWorkspaceSection")}</span>
                <span>{filtered.length}</span>
              </div>
              {filtered.map(renderTask)}
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}

interface SettingsForm {
  codexBin: string;
  codexYolo: boolean;
  logLevel: string;
  doubaoApiKey: string;
}

type SettingsSecretKey = "doubaoApiKey";

function settingsFormFromSnapshot(snapshot: SettingsSnapshot): SettingsForm {
  return {
    codexBin: snapshot.runtime.codexBin,
    codexYolo: snapshot.runtime.codexYolo,
    logLevel: snapshot.runtime.logLevel,
    doubaoApiKey: "",
  };
}

function SettingsPage({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ["settings"],
    queryFn: api.settings,
    retry: false,
  });
  const [form, setForm] = useState<SettingsForm | null>(null);
  const [clearedSecrets, setClearedSecrets] = useState<Set<SettingsSecretKey>>(
    () => new Set(),
  );
  const [saved, setSaved] = useState(false);
  const mutation = useMutation({
    mutationFn: api.updateSettings,
    onSuccess: () => {
      setSaved(true);
      setClearedSecrets(new Set());
      setForm((current) =>
        current
          ? { ...current, doubaoApiKey: "" }
          : current,
      );
      void query.refetch();
    },
  });

  useEffect(() => {
    if (query.data) setForm(settingsFormFromSnapshot(query.data));
  }, [query.data]);

  const updateField = <Key extends keyof SettingsForm>(
    key: Key,
    value: SettingsForm[Key],
  ) => {
    setSaved(false);
    setForm((current) => (current ? { ...current, [key]: value } : current));
  };

  const updateSecret = (key: SettingsSecretKey, value: string) => {
    setSaved(false);
    if (value) {
      setClearedSecrets((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
    updateField(key, value);
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!form) return;
    const runtime = {
      codexBin: form.codexBin.trim(),
      codexYolo: form.codexYolo,
      logLevel: form.logLevel.trim(),
    };
    mutation.mutate({
      runtime,
      secrets: {
        ...(form.doubaoApiKey.trim()
          ? { doubaoApiKey: form.doubaoApiKey.trim() }
          : {}),
      },
      clearSecrets: [...clearedSecrets],
    });
  };

  const secretConfigured = query.data?.doubao.configured;

  return (
    <section className="settings-page">
      <header className="settings-header">
        <div>
          <span className="eyebrow">{t("settingsEyebrow")}</span>
          <h1>{t("settingsTitle")}</h1>
          <p>{t("settingsSubtitle")}</p>
        </div>
        <button type="button" className="secondary-button" onClick={onClose}>
          <X size={14} />
          {t("closeSettings")}
        </button>
      </header>

      {query.isLoading ? (
        <div className="settings-loading">
          <LoaderCircle size={17} className="spin" />
          {t("loading")}
        </div>
      ) : query.error ? (
        <div className="settings-error">
          <AlertCircle size={18} />
          <strong>{t("settingsLoadError")}</strong>
          <span>{query.error.message}</span>
          <button
            type="button"
            className="secondary-button"
            onClick={() => void query.refetch()}
          >
            <RefreshCw size={14} />
            {t("retry")}
          </button>
        </div>
      ) : form ? (
        <form className="settings-form" onSubmit={save}>
          <section className="settings-section">
            <div className="settings-section-heading">
              <Wrench size={16} />
              <div>
                <h2>{t("codexSettings")}</h2>
                <p>{t("codexSettingsHint")}</p>
              </div>
            </div>
            <div className="settings-grid settings-grid-single">
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  checked={form.codexYolo}
                  onChange={(event) =>
                    updateField("codexYolo", event.target.checked)
                  }
                />
                <span>
                  <strong>{t("yoloLabel")}</strong>
                  <small>{t("yoloHint")}</small>
                </span>
              </label>
            </div>
            <details className="settings-disclosure">
              <summary>{t("advancedCodexSettings")}</summary>
              <div className="settings-grid">
                <label className="settings-field settings-field-wide">
                  <span>{t("codexBinLabel")}</span>
                  <input
                    className="text-field"
                    value={form.codexBin}
                    onChange={(event) =>
                      updateField("codexBin", event.target.value)
                    }
                    placeholder={t("codexAutoDetectPlaceholder")}
                  />
                  <small className="settings-field-hint">
                    {t("codexBinHint")}
                  </small>
                </label>
                <label className="settings-field">
                  <span>{t("logLevelLabel")}</span>
                  <select
                    className="text-field"
                    value={form.logLevel}
                    onChange={(event) =>
                      updateField("logLevel", event.target.value)
                    }
                  >
                    <option value="info">info</option>
                    <option value="warn">warn</option>
                    <option value="error">error</option>
                    <option value="debug">debug</option>
                  </select>
                </label>
              </div>
            </details>
          </section>

          <section className="settings-section">
            <div className="settings-section-heading">
              <Mic size={16} />
              <div>
                <h2>{t("voiceSettings")}</h2>
                <p>{t("voiceSettingsHint")}</p>
              </div>
            </div>
            <div className="settings-grid settings-grid-single">
              <label className="settings-field settings-field-wide">
                <span className="settings-secret-label">
                  {t("doubaoApiKeyLabel")}
                  <em>
                    {secretConfigured
                      ? t("configured")
                      : t("notConfigured")}
                  </em>
                </span>
                <div className="settings-secret-row">
                  <input
                    className="text-field"
                    type="password"
                    autoComplete="new-password"
                    value={form.doubaoApiKey}
                    onChange={(event) =>
                      updateSecret("doubaoApiKey", event.target.value)
                    }
                    placeholder={
                      secretConfigured
                        ? t("secretConfiguredPlaceholder")
                        : t("secretEmptyPlaceholder")
                    }
                  />
                  {secretConfigured && (
                    <button
                      type="button"
                      className="secondary-button compact"
                      onClick={() => {
                        setSaved(false);
                        setForm((current) =>
                          current
                            ? { ...current, doubaoApiKey: "" }
                            : current,
                        );
                        setClearedSecrets((current) => {
                          const next = new Set(current);
                          next.add("doubaoApiKey");
                          return next;
                        });
                      }}
                    >
                      {clearedSecrets.has("doubaoApiKey")
                        ? t("clearedOnSave")
                        : t("clearSecret")}
                    </button>
                  )}
                </div>
                <small className="settings-field-hint">
                  {t("secretKeepHint")}
                </small>
              </label>
              <div className="voice-setup-callout">
                <span>{t("doubaoSetupHint")}</span>
                <div className="voice-setup-actions">
                  <a
                    className="voice-setup-link voice-setup-link-primary"
                    href="https://console.volcengine.com/speech/new/setting/apikeys?projectName=default"
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t("doubaoConsoleLink")} ↗
                  </a>
                  <a
                    className="voice-setup-link"
                    href="https://docs.volcengine.com/docs/doubao-voice/unidirectional-streaming-automatic-speech-recognition-websocket?lang=zh"
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t("doubaoDocsLink")} ↗
                  </a>
                </div>
              </div>
            </div>
          </section>

          <details className="settings-section settings-diagnostics">
            <summary>
              <Settings2 size={16} />
              <div>
                <h2>{t("diagnostics")}</h2>
                <p>{t("diagnosticsHint")}</p>
              </div>
              <ChevronDown size={15} />
            </summary>
            <dl className="settings-diagnostics-list">
              <div>
                <dt>{t("diagnosticLocalService")}</dt>
                <dd>
                  http://{query.data?.runtime.host}:{query.data?.runtime.port}
                </dd>
              </div>
              <div>
                <dt>{t("diagnosticCodexPath")}</dt>
                <dd>
                  {query.data?.runtime.codexPath || t("codexAutoDetected")}
                </dd>
              </div>
              <div>
                <dt>{t("dataDirectoryLabel")}</dt>
                <dd>{query.data?.runtime.dataDirectory}</dd>
              </div>
              <div>
                <dt>{t("configurationFile")}</dt>
                <dd>{query.data?.configFilePath}</dd>
              </div>
            </dl>
          </details>

          {mutation.error && (
            <div className="inline-error">
              <AlertCircle size={15} />
              {t("settingsSaveError")}: {mutation.error.message}
            </div>
          )}
          {saved && (
            <div className="settings-saved">
              <Circle size={10} fill="currentColor" />
              <div>
                <strong>{t("settingsSaved")}</strong>
                <span>{t("restartRequiredHint")}</span>
              </div>
              {window.canopyStudio?.restartApp ? (
                <button
                  type="button"
                  className="primary-button compact"
                  onClick={() =>
                    void window.canopyStudio?.restartApp(
                      `${window.location.pathname}${window.location.search}`,
                    )
                  }
                >
                  <RefreshCw size={14} />
                  {t("restartCanopyStudio")}
                </button>
              ) : (
                <span className="settings-restart-hint">
                  {t("restartUnavailable")}
                </span>
              )}
            </div>
          )}

          <div className="settings-actions">
            <button
              type="submit"
              className="primary-button compact"
              disabled={mutation.isPending}
            >
              {mutation.isPending && (
                <LoaderCircle size={14} className="spin" />
              )}
              {mutation.isPending ? t("savingSettings") : t("saveSettings")}
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

function LanguageSwitcher() {
  const { language, setLanguage, t } = useI18n();
  const nextLanguage: Language = language === "zh" ? "en" : "zh";
  const label =
    nextLanguage === "en" ? t("switchToEnglish") : t("switchToChinese");

  return (
    <button
      type="button"
      className="sidebar-option-toggle language-toggle"
      onClick={() => setLanguage(nextLanguage)}
      title={label}
      aria-label={label}
    >
      <Languages size={12} />
      <span>{nextLanguage === "en" ? "EN" : "中"}</span>
    </button>
  );
}

function formatUpdateBytes(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "";
  if (value < 1024) return `${Math.round(value)} B`;
  const units = ["KB", "MB", "GB"];
  let amount = value / 1024;
  let unitIndex = 0;
  while (amount >= 1024 && unitIndex < units.length - 1) {
    amount /= 1024;
    unitIndex += 1;
  }
  return `${amount >= 100 ? amount.toFixed(0) : amount.toFixed(1)} ${units[unitIndex]}`;
}

function formatUpdateDuration(seconds: number, language: Language): string {
  if (seconds < 60) {
    return language === "zh" ? `${seconds} 秒` : `${seconds}s`;
  }
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) {
    return language === "zh" ? `${minutes} 分钟` : `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (language === "zh") {
    return remainingMinutes
      ? `${hours} 小时 ${remainingMinutes} 分钟`
      : `${hours} 小时`;
  }
  return remainingMinutes
    ? `${hours} hr ${remainingMinutes} min`
    : `${hours} hr`;
}

function SidebarVersion({ fallbackVersion }: { fallbackVersion?: string }) {
  const { t, language } = useI18n();
  const [status, setStatus] = useState<CanopyStudioUpdateStatus | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [upToDateNotice, setUpToDateNotice] = useState(false);
  const controlRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const updates = window.canopyStudio?.updates;

  useEffect(() => {
    if (!updates) return;
    let active = true;
    let lastState: CanopyStudioUpdateState | null = null;
    let noticeTimer: number | undefined;
    const rememberState = (next: CanopyStudioUpdateStatus) => {
      if (next.state === "up-to-date" && lastState === "checking") {
        setUpToDateNotice(true);
        if (noticeTimer) window.clearTimeout(noticeTimer);
        noticeTimer = window.setTimeout(() => {
          if (active) setUpToDateNotice(false);
        }, 3_500);
      } else if (next.state !== "up-to-date") {
        if (noticeTimer) window.clearTimeout(noticeTimer);
        noticeTimer = undefined;
        setUpToDateNotice(false);
      }
      lastState = next.state;
    };
    void updates
      .getStatus()
      .then((next) => {
        if (active && next) {
          setStatus(next);
          rememberState(next);
        }
      })
      .catch(() => undefined);
    const unsubscribe = updates.onStatus((next) => {
      if (!active) return;
      setStatus(next);
      rememberState(next);
    });
    return () => {
      active = false;
      if (noticeTimer) window.clearTimeout(noticeTimer);
      unsubscribe();
    };
  }, [updates]);

  useEffect(() => {
    if (!detailsOpen) return;
    const focusFrame = window.requestAnimationFrame(() => {
      closeButtonRef.current?.focus();
    });
    const closeOnOutsidePointer = (event: globalThis.PointerEvent) => {
      if (
        event.target instanceof Node &&
        !controlRef.current?.contains(event.target)
      ) {
        setDetailsOpen(false);
      }
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setDetailsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [detailsOpen]);

  const version = status?.currentVersion ?? fallbackVersion ?? "0.1.0";
  if (!updates) {
    return <span className="sidebar-version">v{version}</span>;
  }

  const state = status?.state ?? "idle";
  const availableVersion = status?.availableVersion ?? "";
  const targetVersion = availableVersion ? `v${availableVersion}` : "";
  const progress = Math.round(status?.progress ?? 0);
  const busy =
    state === "checking" ||
    state === "downloading" ||
    state === "verifying" ||
    state === "installing";
  const ready = state === "downloaded";
  const deferred = state === "deferred";
  const disabled = state === "disabled";
  const indeterminate =
    state === "checking" || state === "verifying" || state === "installing";
  const label = busy
    ? state === "downloading"
      ? progress > 0 || (status?.transferredBytes ?? 0) > 0
        ? t("updateDownloadingCompact", {
            version: targetVersion,
            progress,
          })
        : t("updatePreparingDownload")
      : state === "verifying"
        ? t("verifyingUpdate")
        : state === "installing"
          ? t("installingUpdate")
          : t("checkingForUpdates")
    : ready
      ? t("updateReadyCompact", { version: targetVersion })
      : deferred
        ? t("updateDeferredCompact", { version: targetVersion })
        : disabled
          ? t("updatesNotConfigured")
          : state === "error"
            ? t("updateFailedCompact")
            : state === "up-to-date" && upToDateNotice
              ? t("upToDateCompact")
              : `v${version}`;
  const detailedLabel = busy
    ? state === "downloading"
      ? progress > 0 || (status?.transferredBytes ?? 0) > 0
        ? t("downloadingUpdate", { progress })
        : t("updatePreparingDownload")
      : state === "verifying"
        ? t("verifyingUpdate")
        : state === "installing"
          ? t("installingUpdate")
          : t("checkingForUpdates")
    : ready
      ? t("updateReady", { version: targetVersion })
      : deferred
        ? t("updateDeferred")
        : disabled
          ? t("updatesNotConfigured")
          : state === "error"
            ? t("updateFailed")
            : state === "up-to-date"
              ? t("upToDate")
              : t("checkForUpdates");
  const hasProgress =
    status?.progress !== null &&
    ["downloading", "verifying", "deferred", "downloaded", "installing"].includes(
      state,
    );
  const downloadedBytes = formatUpdateBytes(status?.transferredBytes ?? null);
  const totalBytes = formatUpdateBytes(status?.totalBytes ?? null);
  const transferLabel = totalBytes
    ? `${downloadedBytes || "0 B"} / ${totalBytes}`
    : downloadedBytes;
  const speedLabel = formatUpdateBytes(status?.bytesPerSecond ?? null);
  const remainingSeconds =
    typeof status?.etaSeconds === "number"
      ? Math.max(0, Math.round(status.etaSeconds))
      : null;

  const handlePrimaryAction = () => {
    if (disabled) return;
    if (ready) {
      void updates.install();
      return;
    }
    if (busy || deferred) {
      setDetailsOpen((open) => !open);
      return;
    }
    void updates.check();
  };

  return (
    <div
      className={`sidebar-version-control sidebar-version-${state}`}
      ref={controlRef}
    >
      <button
        type="button"
        className={`sidebar-version sidebar-version-button ${
          ready ? "sidebar-version-ready" : deferred ? "sidebar-version-waiting" : ""
        }`}
        onClick={handlePrimaryAction}
        disabled={disabled}
        title={detailedLabel}
        aria-label={detailedLabel}
        aria-haspopup={busy || deferred ? "dialog" : undefined}
        aria-expanded={busy || deferred ? detailsOpen : undefined}
      >
        {indeterminate && <LoaderCircle size={11} className="spin" />}
        {ready && <RefreshCw size={11} />}
        {state === "error" && <AlertCircle size={11} />}
        <span className="sidebar-version-label" aria-live="polite">
          {label}
        </span>
      </button>
      {hasProgress && (
        <div
          className="sidebar-update-progress"
          role="progressbar"
          aria-label={detailedLabel}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
          aria-valuetext={`${progress}%`}
        >
          <span style={{ width: `${progress}%` }} />
        </div>
      )}
      {detailsOpen && (
        <section
          className="sidebar-update-popover"
          role="dialog"
          aria-label={t("updateDetails")}
        >
          <header className="sidebar-update-popover-header">
            <div>
              <span>{t("updateDetails")}</span>
              <strong>
                Canopy Studio {targetVersion || `v${version}`}
              </strong>
            </div>
            <button
              type="button"
              className="icon-button compact"
              ref={closeButtonRef}
              onClick={() => setDetailsOpen(false)}
              title={t("closeUpdateDetails")}
              aria-label={t("closeUpdateDetails")}
            >
              <X size={13} />
            </button>
          </header>

          <div className="sidebar-update-popover-state">
            {indeterminate && <LoaderCircle size={14} className="spin" />}
            <div>
              <strong>{detailedLabel}</strong>
              {state === "downloading" && (
                <span>{t("updateBackgroundHint")}</span>
              )}
              {state === "error" && status?.message && (
                <span>{status.message}</span>
              )}
            </div>
          </div>

          {hasProgress && (
            <div className="sidebar-update-popover-progress">
              {state === "downloading" && !indeterminate ? (
                <span>{t("downloadingUpdate", { progress })}</span>
              ) : (
                <span>{detailedLabel}</span>
              )}
              <strong>{progress}%</strong>
              <div
                className="sidebar-update-progress-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress}
              >
                <span style={{ width: `${progress}%` }} />
              </div>
            </div>
          )}

          <dl className="sidebar-update-facts">
            <div>
              <dt>{t("updateCurrentVersion")}</dt>
              <dd>v{version}</dd>
            </div>
            {targetVersion && (
              <div>
                <dt>{t("updateTargetVersion")}</dt>
                <dd>{targetVersion}</dd>
              </div>
            )}
            {transferLabel && state === "downloading" && (
              <div>
                <dt>{t("updateDownloaded")}</dt>
                <dd>{transferLabel}</dd>
              </div>
            )}
            {speedLabel && state === "downloading" && (
              <div>
                <dt>{t("updateDownloadSpeed")}</dt>
                <dd>{speedLabel}/s</dd>
              </div>
            )}
            {remainingSeconds !== null && state === "downloading" && (
              <div>
                <dt>{t("updateRemaining")}</dt>
                <dd>
                  {t("updateRemainingValue", {
                    time: formatUpdateDuration(remainingSeconds, language),
                  })}
                </dd>
              </div>
            )}
          </dl>

          {status?.notes && (
            <details className="sidebar-update-notes">
              <summary>{t("updateReleaseNotes")}</summary>
              <p>{status.notes}</p>
            </details>
          )}

          {(ready || state === "error" || state === "up-to-date") && (
            <footer className="sidebar-update-popover-actions">
              {ready && (
                <button
                  type="button"
                  className="primary-button compact"
                  onClick={() => void updates.install()}
                >
                  <RefreshCw size={13} />
                  {t("restartAndUpdate")}
                </button>
              )}
              {state === "error" && (
                <button
                  type="button"
                  className="primary-button compact"
                  onClick={() => void updates.check()}
                >
                  {t("updateRetry")}
                </button>
              )}
              {state === "up-to-date" && (
                <button
                  type="button"
                  className="secondary-button compact"
                  onClick={() => void updates.check()}
                >
                  {t("updateCheckAgain")}
                </button>
              )}
            </footer>
          )}
        </section>
      )}
    </div>
  );
}

function ThemeSwitcher({
  theme,
  setTheme,
}: {
  theme: Theme;
  setTheme: (theme: Theme) => void;
}) {
  const { t } = useI18n();
  const nextTheme: Theme = theme === "dark" ? "light" : "dark";
  const label =
    nextTheme === "dark" ? t("switchToDark") : t("switchToLight");

  return (
    <button
      type="button"
      className="sidebar-option-toggle"
      onClick={() => setTheme(nextTheme)}
      title={label}
      aria-label={label}
    >
      {nextTheme === "light" ? <Sun size={12} /> : <Moon size={12} />}
    </button>
  );
}

function Welcome() {
  const { t } = useI18n();
  return (
    <div className="welcome">
      <div className="welcome-glow" />
      <div className="welcome-mark">
        <ParallelMark />
      </div>
      <p className="eyebrow">{t("welcomeEyebrow")}</p>
      <h1>{t("welcomeTitle")}</h1>
      <div className="welcome-workflow">
        <div className="workflow-step">
          <span className="workflow-number">01</span>
          <div>
            <strong>{t("workflowCreateTitle")}</strong>
            <span>{t("workflowCreateCopy")}</span>
          </div>
        </div>
        <ArrowRight size={17} className="workflow-arrow" />
        <div className="workflow-step">
          <span className="workflow-number">02</span>
          <div>
            <strong>{t("workflowDevelopTitle")}</strong>
            <span>{t("workflowDevelopCopy")}</span>
          </div>
        </div>
        <ArrowRight size={17} className="workflow-arrow" />
        <div className="workflow-step">
          <span className="workflow-number">03</span>
          <div>
            <strong>{t("workflowMergeTitle")}</strong>
            <span>{t("workflowMergeCopy")}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function EmptyWorkspacePane({
  focused,
  loading,
  error,
  onFocus,
  onClose,
  onRetry,
}: {
  focused: boolean;
  loading: boolean;
  error: string | null;
  onFocus: () => void;
  onClose: () => void;
  onRetry?: () => void;
}) {
  const { t } = useI18n();
  return (
    <section
      className={`workspace-pane workspace-pane-split ${
        focused ? "workspace-pane-focused" : ""
      }`}
      onPointerDownCapture={onFocus}
    >
      <div className="empty-pane-toolbar">
        <span>{t("splitView")}</span>
        <button
          type="button"
          className="icon-button"
          onClick={onClose}
          title={t("closePane")}
          aria-label={t("closePane")}
        >
          <X size={14} />
        </button>
      </div>
      <div className="empty-pane-body">
        {error ? (
          <>
            <AlertCircle size={20} />
            <h2>{t("loadConversationError")}</h2>
            <p>{error}</p>
            {onRetry && (
              <button className="secondary-button" onClick={onRetry}>
                <RefreshCw size={14} />
                {t("retry")}
              </button>
            )}
          </>
        ) : loading ? (
          <>
            <LoaderCircle size={20} className="spin" />
            <h2>{t("openingWorkspace")}</h2>
          </>
        ) : (
          <>
            <Columns2 size={22} />
            <h2>{t("chooseWorktreePane")}</h2>
            <p>{t("chooseWorktreePaneHint")}</p>
          </>
        )}
      </div>
    </section>
  );
}

function ChatPanel({
  session,
  mode,
  onModeChange,
  onNewConversation,
  onConversationCreated,
  onConversationSelected,
  onConversationArchived,
  onConversationRead,
  isDesktop,
  isFocused,
  workspaceLayout,
  onLayoutChange,
  onClosePane,
}: {
  session: WorkspaceSession;
  mode: SessionMode;
  onModeChange: (mode: SessionMode) => void;
  onNewConversation: () => Promise<void>;
  onConversationCreated: (conversation: ConversationSummary) => void;
  onConversationSelected: (conversation: ConversationSummary) => void;
  onConversationArchived: (state: WorktreeConversationState) => void;
  onConversationRead: () => void;
  isDesktop: boolean;
  isFocused: boolean;
  workspaceLayout: WorkspaceLayout;
  onLayoutChange: (layout: WorkspaceLayout) => void;
  onClosePane: () => void;
}) {
  const { t, formatDateTime } = useI18n();
  const [conversation, setConversation] = useState<ConversationSummary | null>(null);
  const [events, setEvents] = useState<CanopyStudioEvent[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [loadingOlderHistory, setLoadingOlderHistory] = useState(false);
  const [olderHistoryError, setOlderHistoryError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [startingNewConversation, setStartingNewConversation] = useState(false);
  const [conversationMenuOpen, setConversationMenuOpen] = useState(false);
  const [selectingConversationId, setSelectingConversationId] = useState<
    string | null
  >(null);
  const [archiveTarget, setArchiveTarget] =
    useState<ConversationSummary | null>(null);
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [gitPullNotice, setGitPullNotice] = useState<{
    level: "success" | "error";
    message: string;
  } | null>(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [commitOpen, setCommitOpen] = useState(false);
  const [gitSelection, setGitSelection] =
    useState<ChangeSelection | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const questionRailRef = useRef<HTMLDivElement>(null);
  const conversationMenuRef = useRef<HTMLDivElement>(null);
  const layoutControlRef = useRef<HTMLDivElement>(null);
  const questionMenuListRef = useRef<HTMLDivElement>(null);
  const questionRailCloseTimerRef = useRef<number | undefined>(undefined);
  const conversationScrollTopRef = useRef(0);
  const keepConversationAtBottomRef = useRef(true);
  const olderCursorRef = useRef<string | null>(null);
  const hasMoreHistoryRef = useRef(false);
  const loadingOlderHistoryRef = useRef(false);
  const activeConversationIdRef = useRef<string | null>(null);
  const lastReadMarkerRef = useRef("");
  const scrollAnchorRef = useRef<{
    height: number;
    top: number;
  } | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);
  const [questionRailOpen, setQuestionRailOpen] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<
    "idle" | "connecting" | "recording" | "stopping"
  >("idle");
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const speechRef = useRef<DoubaoSpeechClient | null>(null);
  const voiceRecordingReadyRef = useRef(false);
  const voiceStartCompletedRef = useRef(false);
  const voiceStopRequestedRef = useRef(false);
  const voiceFinalizingRef = useRef(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const gitChanges = useQuery({
    queryKey: [
      "git-changes",
      session.repositoryId,
      session.worktree.path,
    ],
    queryFn: () =>
      api.gitChanges(session.repositoryId, session.worktree.path),
    refetchInterval: 3_000,
  });
  const pullMutation = useMutation({
    mutationFn: () =>
      api.pullWorktree(session.repositoryId, session.worktree.path),
    onMutate: () => {
      setGitPullNotice(null);
    },
    onSuccess: async (result) => {
      setGitPullNotice({
        level: "success",
        message: result.alreadyUpToDate
          ? t("pullAlreadyUpToDate")
          : t("pullSuccess"),
      });
      await gitChanges.refetch();
    },
    onError: (error) => {
      setGitPullNotice({
        level: "error",
        message: `${t("pullFailed")}: ${error.message}`,
      });
    },
  });
  const conversationHistory = useQuery({
    queryKey: [
      "conversation-history",
      session.repositoryId,
      session.worktree.path,
    ],
    queryFn: () =>
      api.conversations(session.worktree.path, session.repositoryId),
    enabled: conversationMenuOpen,
    staleTime: 0,
  });
  const changedFileCount = gitChanges.data?.files.length ?? 0;
  const gitStatusTitle = [
    gitChanges.data?.branch,
    gitChanges.data?.upstream,
    `${t("ahead")} ${gitChanges.data?.ahead ?? 0}`,
    `${t("behind")} ${gitChanges.data?.behind ?? 0}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const userQuestions = useMemo<UserQuestionAnchor[]>(() => {
    const questions = new Map<string, UserQuestionAnchor>();
    for (const event of events) {
      if (event.type !== "timeline.item") continue;
      const item = event.payload.item;
      if (item.type === "userMessage") {
        questions.set(item.id, { id: item.id, text: item.text });
      }
    }
    return [...questions.values()];
  }, [events]);

  useEffect(() => {
    if (!layoutMenuOpen) return;
    const closeMenu = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !layoutControlRef.current?.contains(event.target)
      ) {
        setLayoutMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeMenu);
    return () => document.removeEventListener("pointerdown", closeMenu);
  }, [layoutMenuOpen]);

  useEffect(() => {
    if (!conversationMenuOpen) return;
    const closeMenu = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !conversationMenuRef.current?.contains(event.target)
      ) {
        setConversationMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeMenu);
    return () => document.removeEventListener("pointerdown", closeMenu);
  }, [conversationMenuOpen]);

  const findQuestionElement = (questionId: string): HTMLElement | null => {
    const node = scrollRef.current;
    if (!node) return null;
    return (
      [...node.querySelectorAll<HTMLElement>("[data-timeline-id]")].find(
        (element) => element.dataset.timelineId === questionId,
      ) ?? null
    );
  };

  const updateActiveQuestion = () => {
    const node = scrollRef.current;
    if (!node || userQuestions.length === 0) {
      setActiveQuestionId(null);
      return;
    }
    const readingLine =
      node.getBoundingClientRect().top + Math.min(node.clientHeight * 0.35, 180);
    const questionElements = new Map(
      [...node.querySelectorAll<HTMLElement>("[data-timeline-id]")].map(
        (element) => [element.dataset.timelineId, element],
      ),
    );
    let activeId = userQuestions[0].id;
    for (const question of userQuestions) {
      const element = questionElements.get(question.id);
      if (!element) continue;
      if (element.getBoundingClientRect().top <= readingLine) {
        activeId = question.id;
      } else {
        break;
      }
    }
    setActiveQuestionId(activeId);
  };

  const scrollToQuestion = (question: UserQuestionAnchor) => {
    const node = scrollRef.current;
    const element = findQuestionElement(question.id);
    if (!node || !element) return;
    keepConversationAtBottomRef.current = false;
    const top =
      node.scrollTop +
      element.getBoundingClientRect().top -
      node.getBoundingClientRect().top -
      18;
    setActiveQuestionId(question.id);
    node.scrollTo({
      top: Math.max(0, top),
      behavior:
        typeof matchMedia === "function" &&
        matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
    });
  };

  const openQuestionRail = () => {
    if (questionRailCloseTimerRef.current) {
      window.clearTimeout(questionRailCloseTimerRef.current);
      questionRailCloseTimerRef.current = undefined;
    }
    setQuestionRailOpen(true);
  };

  const scheduleQuestionRailClose = () => {
    if (questionRailCloseTimerRef.current) {
      window.clearTimeout(questionRailCloseTimerRef.current);
    }
    questionRailCloseTimerRef.current = window.setTimeout(() => {
      setQuestionRailOpen(false);
      questionRailCloseTimerRef.current = undefined;
    }, 220);
  };

  useEffect(
    () => () => {
      if (questionRailCloseTimerRef.current) {
        window.clearTimeout(questionRailCloseTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (!session.conversationId) {
      activeConversationIdRef.current = null;
      setConversation(null);
      setEvents([]);
      setOlderCursor(null);
      setHasMoreHistory(false);
      setLoadingOlderHistory(false);
      setOlderHistoryError(null);
      olderCursorRef.current = null;
      hasMoreHistoryRef.current = false;
      loadingOlderHistoryRef.current = false;
      return;
    }
    const conversationId = session.conversationId;
    activeConversationIdRef.current = conversationId;

    let socket: WebSocket | null = null;
    let retryTimer: number | undefined;
    let disposed = false;
    let connectionId = 0;
    let hasConnected = false;
    let loadedInitial = false;
    let initialLoading = false;
    let loadingTimeline = true;
    let bufferedEvents: CanopyStudioEvent[] = [];

    const finishBufferedEvents = () => {
      loadingTimeline = false;
      if (bufferedEvents.length) {
        setEvents((current) => mergeEvents(current, bufferedEvents));
        bufferedEvents = [];
      }
    };

    const loadInitial = async () => {
      if (loadedInitial || initialLoading) return;
      initialLoading = true;
      setOlderHistoryError(null);
      try {
        const detail = await api.conversation(
          conversationId,
          session.repositoryId,
          { limit: 5 },
        );
        if (disposed) return;
        loadedInitial = true;
        setConversation(detail.conversation);
        setOlderCursor(detail.olderCursor);
        olderCursorRef.current = detail.olderCursor;
        setHasMoreHistory(detail.hasMore);
        hasMoreHistoryRef.current = detail.hasMore;
        const pageEvents = timelineToEvents(
          detail.conversation.id,
          detail.timeline,
        );
        setEvents(mergeEvents(pageEvents, bufferedEvents));
        bufferedEvents = [];
        loadingTimeline = false;
        keepConversationAtBottomRef.current = true;
      } catch (error) {
        if (disposed) return;
        loadingTimeline = false;
        finishBufferedEvents();
        setSubmitError(
          error instanceof Error ? error.message : t("loadConversationError"),
        );
      } finally {
        initialLoading = false;
      }
    };

    const syncLatest = async (currentConnection: number) => {
      loadingTimeline = true;
      try {
        const detail = await api.conversation(
          conversationId,
          session.repositoryId,
          { limit: 5 },
        );
        if (disposed || currentConnection !== connectionId) return;
        const latestEvents = mergeEvents(
          timelineToEvents(detail.conversation.id, detail.timeline),
          bufferedEvents,
        );
        bufferedEvents = [];
        setEvents((current) => mergeEvents(current, latestEvents));
        setConversation(detail.conversation);
        loadingTimeline = false;
      } catch {
        if (disposed || currentConnection !== connectionId) return;
        finishBufferedEvents();
      }
    };

    const connect = () => {
      if (disposed) return;
      const currentConnection = connectionId + 1;
      connectionId = currentConnection;
      socket = new WebSocket(websocketUrl());
      socket.onopen = () => {
        if (hasConnected && loadedInitial) {
          void syncLatest(currentConnection);
        } else if (hasConnected) {
          void loadInitial();
        }
        hasConnected = true;
      };
      socket.onmessage = (message) => {
        const event = JSON.parse(message.data as string) as CanopyStudioEvent;
        if (event.conversationId !== conversationId) return;
        if (loadingTimeline) {
          bufferedEvents.push(event);
        } else {
          setEvents((current) => mergeEvents(current, [event]));
        }
      };
      socket.onclose = () => {
        if (!disposed) retryTimer = window.setTimeout(connect, 1_500);
      };
    };
    connect();
    void loadInitial();

    return () => {
      disposed = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      socket?.close();
    };
  }, [session.conversationId, session.repositoryId]);

  useEffect(() => {
    if (mode !== "conversation") return;
    const node = scrollRef.current;
    if (!node) return;
    const frame = requestAnimationFrame(() => {
      const anchor = scrollAnchorRef.current;
      if (anchor) {
        scrollAnchorRef.current = null;
        node.scrollTop =
          anchor.top + node.scrollHeight - anchor.height;
        conversationScrollTopRef.current = node.scrollTop;
        setShowScrollToBottom(true);
        return;
      }
      if (keepConversationAtBottomRef.current) {
        node.scrollTop = node.scrollHeight;
        setShowScrollToBottom(false);
      } else {
        node.scrollTop = conversationScrollTopRef.current;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [events, mode, sending]);

  const loadOlderHistory = async () => {
    const cursor = olderCursorRef.current;
    const conversationId =
      activeConversationIdRef.current ??
      conversation?.id ??
      session.conversationId;
    if (
      !cursor ||
      !conversationId ||
      loadingOlderHistoryRef.current ||
      !hasMoreHistoryRef.current
    ) {
      return;
    }

    const node = scrollRef.current;
    scrollAnchorRef.current = node
      ? { height: node.scrollHeight, top: node.scrollTop }
      : null;
    loadingOlderHistoryRef.current = true;
    setLoadingOlderHistory(true);
    setOlderHistoryError(null);
    try {
      const detail = await api.conversation(
        conversationId,
        session.repositoryId,
        { cursor, limit: 5 },
      );
      if (activeConversationIdRef.current !== conversationId) return;
      setConversation(detail.conversation);
      setOlderCursor(detail.olderCursor);
      olderCursorRef.current = detail.olderCursor;
      setHasMoreHistory(detail.hasMore);
      hasMoreHistoryRef.current = detail.hasMore;
      const pageEvents = timelineToEvents(
        detail.conversation.id,
        detail.timeline,
      );
      setEvents((current) => mergeEvents(pageEvents, current));
    } catch (error) {
      if (activeConversationIdRef.current === conversationId) {
        scrollAnchorRef.current = null;
        setOlderHistoryError(
          error instanceof Error ? error.message : t("loadConversationError"),
        );
      }
    } finally {
      if (activeConversationIdRef.current === conversationId) {
        loadingOlderHistoryRef.current = false;
        setLoadingOlderHistory(false);
      }
    }
  };

  const handleConversationScroll = () => {
    const node = scrollRef.current;
    if (!node) return;
    conversationScrollTopRef.current = node.scrollTop;
    const distanceFromBottom =
      node.scrollHeight - node.scrollTop - node.clientHeight;
    const atBottom = distanceFromBottom < 72;
    keepConversationAtBottomRef.current = atBottom;
    setShowScrollToBottom(!atBottom);
    updateActiveQuestion();
  };

  useEffect(() => {
    if (mode !== "conversation") {
      setActiveQuestionId(null);
      return;
    }
    const frame = requestAnimationFrame(updateActiveQuestion);
    return () => cancelAnimationFrame(frame);
  }, [events, mode, userQuestions.length]);

  useEffect(() => {
    if (!activeQuestionId) return;
    const track = questionRailRef.current;
    if (!track) return;
    const activeMark = [
      ...track.querySelectorAll<HTMLElement>("[data-question-id]"),
    ].find((element) => element.dataset.questionId === activeQuestionId);
    if (!activeMark) return;
    if (activeMark.offsetTop < track.scrollTop + 8) {
      track.scrollTop = Math.max(0, activeMark.offsetTop - 8);
    } else if (
      activeMark.offsetTop + activeMark.offsetHeight >
      track.scrollTop + track.clientHeight - 8
    ) {
      track.scrollTop =
        activeMark.offsetTop +
        activeMark.offsetHeight -
        track.clientHeight +
        8;
    }
  }, [activeQuestionId]);

  useEffect(() => {
    if (!questionRailOpen || !activeQuestionId) return;
    const list = questionMenuListRef.current;
    if (!list) return;
    const activeItem = [
      ...list.querySelectorAll<HTMLElement>("[data-menu-question-id]"),
    ].find((element) => element.dataset.menuQuestionId === activeQuestionId);
    if (!activeItem) return;
    if (activeItem.offsetTop < list.scrollTop) {
      list.scrollTop = activeItem.offsetTop;
    } else if (
      activeItem.offsetTop + activeItem.offsetHeight >
      list.scrollTop + list.clientHeight
    ) {
      list.scrollTop =
        activeItem.offsetTop +
        activeItem.offsetHeight -
        list.clientHeight;
    }
  }, [activeQuestionId, questionRailOpen]);

  const scrollToLatest = () => {
    const node = scrollRef.current;
    if (!node) return;
    keepConversationAtBottomRef.current = true;
    setShowScrollToBottom(false);
    node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
  };

  useEffect(() => {
    const textarea = composerRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    const nextHeight = Math.min(
      textarea.scrollHeight,
      COMPOSER_MAX_HEIGHT,
    );
    textarea.style.height = `${Math.max(34, nextHeight)}px`;
    textarea.style.overflowY =
      textarea.scrollHeight > COMPOSER_MAX_HEIGHT ? "auto" : "hidden";
  }, [input]);

  useEffect(
    () => () => {
      speechRef.current?.cancel();
      speechRef.current = null;
    },
    [],
  );

  const view = useMemo(
    () => buildConversationView(events, t),
    [events, t],
  );
  const turnsWithAgentMessages = useMemo(
    () =>
      new Set(
        view.timeline.flatMap((item) =>
          item.type === "agentMessage" ? [item.turnId] : [],
        ),
      ),
    [view.timeline],
  );
  const statusAgentMessageByTurn = useMemo(() => {
    const grouped = new Map<string, string>();
    for (const item of view.timeline) {
      if (item.type === "agentMessage") {
        grouped.set(item.turnId, item.id);
      }
    }
    return grouped;
  }, [view.timeline]);
  const finalAgentMessageByTurn = useMemo(() => {
    const grouped = new Map<string, AgentTimelineItem[]>();
    for (const item of view.timeline) {
      if (item.type !== "agentMessage") continue;
      const items = grouped.get(item.turnId) ?? [];
      items.push(item);
      grouped.set(item.turnId, items);
    }
    const finals = new Map<string, string>();
    for (const [turnId, items] of grouped) {
      const finalItem =
        items.findLast((item) => item.phase === "final_answer") ??
        items.findLast((item) => item.phase == null);
      if (finalItem) finals.set(turnId, finalItem.id);
    }
    return finals;
  }, [view.timeline]);
  const streamingAgentMessageByTurn = useMemo(() => {
    const streaming = new Map<string, string>();
    for (const item of view.timeline) {
      if (
        item.type === "agentMessage" &&
        item.status === "inProgress"
      ) {
        streaming.set(item.turnId, item.id);
      }
    }
    return streaming;
  }, [view.timeline]);
  const activeTurnId = view.activeTurnId;
  const running = Boolean(activeTurnId);
  const pullUnavailableReason =
    running || sending
      ? t("gitActionUnavailableWhileRunning")
      : pullMutation.isPending
        ? t("pulling")
        : session.worktree.detached
          ? t("pullUnavailableDetached")
          : !gitChanges.data?.upstream
            ? t("pullUnavailableNoUpstream")
            : changedFileCount > 0
              ? t("pullUnavailableDirty")
              : null;

  useEffect(() => {
    const conversationId = conversation?.id ?? session.conversationId;
    if (
      !conversationId ||
      mode !== "conversation" ||
      running ||
      document.visibilityState === "hidden"
    ) {
      return;
    }
    const marker = `${conversationId}:${view.timeline.at(-1)?.id ?? "empty"}`;
    if (lastReadMarkerRef.current === marker) return;
    lastReadMarkerRef.current = marker;
    void api
      .markConversationRead(conversationId)
      .then(onConversationRead)
      .catch(() => {
        lastReadMarkerRef.current = "";
      });
  }, [
    conversation?.id,
    mode,
    onConversationRead,
    running,
    session.conversationId,
    view.timeline,
  ]);

  const sendText = async (
    text: string,
    restoreOnError: boolean,
    context?: {
      merge?: { repositoryId: string; targetBranch: string };
      gitAction?: {
        type: "commit" | "merge";
        repositoryId: string;
      };
    },
  ) => {
    if (!text || sending || startingNewConversation) return;
    keepConversationAtBottomRef.current = true;
    setShowScrollToBottom(false);
    setSubmitError(null);
    setSending(true);
    try {
      let target = conversation;
      if (!target) {
        target = await api.createConversation(
          session.repositoryId,
          session.worktree.path,
        );
        setConversation(target);
        onConversationCreated(target);
      }
      await api.startTurn(target.id, text, context);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : t("sendError"));
      if (restoreOnError) setInput(text);
    } finally {
      setSending(false);
    }
  };

  const submit = async () => {
    const text = input.trim();
    if (!text || sending || startingNewConversation) return;
    setInput("");
    onModeChange("conversation");
    if (running) {
      if (!conversation || !activeTurnId) {
        setInput(text);
        setSubmitError(t("steeringUnavailable"));
        return;
      }
      keepConversationAtBottomRef.current = true;
      setShowScrollToBottom(false);
      setSubmitError(null);
      setSending(true);
      try {
        await api.steerTurn(conversation.id, activeTurnId, text);
      } catch (error) {
        setInput(text);
        setSubmitError(
          error instanceof Error ? error.message : t("steeringUnavailable"),
        );
      } finally {
        setSending(false);
      }
      return;
    }
    await sendText(text, true);
  };

  const requestMerge = (targetBranch: string) => {
    setMergeOpen(false);
    onModeChange("conversation");
    void sendText(
      t("mergeAgentPrompt", {
        source: branchLabel(session.worktree),
        target: targetBranch,
        worktree: session.worktree.path,
      }),
      false,
      {
        merge: {
          repositoryId: session.repositoryId,
          targetBranch,
        },
        gitAction: {
          type: "merge",
          repositoryId: session.repositoryId,
        },
      },
    );
  };

  const requestCommit = (files: string[], instruction: string) => {
    setCommitOpen(false);
    onModeChange("conversation");
    void sendText(
      t("commitAgentPrompt", {
        branch: branchLabel(session.worktree),
        worktree: session.worktree.path,
        files: files.map((file) => `- \`${file}\``).join("\n"),
        instruction:
          instruction.trim() || t("commitAgentNoExtraInstruction"),
      }),
      false,
      {
        gitAction: {
          type: "commit",
          repositoryId: session.repositoryId,
        },
      },
    );
  };

  const insertVoiceText = (text: string) => {
    const transcript = text.trim();
    if (!transcript) return;
    const textarea = composerRef.current;
    setInput((current) => {
      const start = textarea?.selectionStart ?? current.length;
      const end = textarea?.selectionEnd ?? start;
      const prefix =
        start > 0 && !/\s/.test(current[start - 1] ?? "") ? " " : "";
      const suffix =
        end < current.length && !/\s/.test(current[end] ?? "") ? " " : "";
      const inserted = `${prefix}${transcript}${suffix}`;
      requestAnimationFrame(() => {
        const nextPosition = start + inserted.length;
        if (textarea) {
          textarea.focus();
          textarea.selectionStart = nextPosition;
          textarea.selectionEnd = nextPosition;
        }
      });
      return `${current.slice(0, start)}${inserted}${current.slice(end)}`;
    });
  };

  const voiceErrorMessage = (error: unknown) => {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("SECURE_CONTEXT_REQUIRED")) {
      return t("voiceHttpsRequired");
    }
    if (
      message.includes("NotAllowedError") ||
      message.includes("Permission")
    ) {
      return t("voicePermissionDenied");
    }
    if (
      message.includes("not configured") ||
        message.includes("Speech recognition is not configured")
    ) {
      return t("voiceNotConfigured");
    }
    return message || t("voiceError");
  };

  const startVoiceInput = async () => {
    if (voiceStatus !== "idle") return;
    setVoiceError(null);
    voiceRecordingReadyRef.current = false;
    voiceStartCompletedRef.current = false;
    voiceStopRequestedRef.current = false;
    voiceFinalizingRef.current = false;
    if (!window.isSecureContext) {
      setVoiceError(t("voiceHttpsRequired"));
      return;
    }
    setVoiceStatus("connecting");
    try {
      const session = await api.speechStatus();
      if (voiceStopRequestedRef.current) {
        setVoiceStatus("idle");
        return;
      }
      const speech = new DoubaoSpeechClient(session, {
        onFinal: () => undefined,
        onRecording: () => {
          voiceRecordingReadyRef.current = true;
          if (!voiceStopRequestedRef.current) {
            setVoiceStatus("recording");
          }
        },
        onError: (error) => {
          speechRef.current?.cancel();
          speechRef.current = null;
          voiceRecordingReadyRef.current = false;
          setVoiceStatus("idle");
          setVoiceError(voiceErrorMessage(error));
        },
      });
      speechRef.current = speech;
      await speech.start();
      voiceStartCompletedRef.current = true;
      if (voiceStopRequestedRef.current) {
        await finalizeVoiceInput(speech);
      } else {
        setVoiceStatus("recording");
      }
    } catch (error) {
      speechRef.current?.cancel();
      speechRef.current = null;
      voiceRecordingReadyRef.current = false;
      voiceStartCompletedRef.current = false;
      setVoiceStatus("idle");
      setVoiceError(voiceErrorMessage(error));
    }
  };

  const finalizeVoiceInput = async (speech: DoubaoSpeechClient) => {
    if (voiceFinalizingRef.current) return;
    voiceFinalizingRef.current = true;
    setVoiceStatus("stopping");
    try {
      const text = await speech.stop();
      insertVoiceText(text);
      setVoiceError(null);
    } catch (error) {
      setVoiceError(voiceErrorMessage(error));
    } finally {
      if (speechRef.current === speech) speechRef.current = null;
      voiceRecordingReadyRef.current = false;
      voiceStartCompletedRef.current = false;
      voiceFinalizingRef.current = false;
      setVoiceStatus("idle");
    }
  };

  const stopVoiceInput = async () => {
    voiceStopRequestedRef.current = true;
    const speech = speechRef.current;
    if (
      !speech ||
      !voiceRecordingReadyRef.current ||
      !voiceStartCompletedRef.current
    ) {
      return;
    }
    await finalizeVoiceInput(speech);
  };

  const cancelVoiceInput = () => {
    voiceStopRequestedRef.current = true;
    voiceStartCompletedRef.current = false;
    speechRef.current?.cancel();
    speechRef.current = null;
    if (!voiceFinalizingRef.current) {
      setVoiceStatus("idle");
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    if (startingNewConversation) {
      event.preventDefault();
      return;
    }

    if (event.ctrlKey || event.shiftKey) {
      event.preventDefault();
      const textarea = event.currentTarget;
      const start = textarea.selectionStart ?? textarea.value.length;
      const end = textarea.selectionEnd ?? start;
      const nextValue =
        textarea.value.slice(0, start) +
        "\n" +
        textarea.value.slice(end);
      setInput(nextValue);
      requestAnimationFrame(() => {
        textarea.selectionStart = start + 1;
        textarea.selectionEnd = start + 1;
      });
    } else {
      event.preventDefault();
      void submit();
    }
  };

  const interrupt = async () => {
    if (!conversation || !activeTurnId) return;
    try {
      await api.interrupt(conversation.id, activeTurnId);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : t("stopError"));
    }
  };

  const respondToApproval = async (
    requestId: string,
    decision: "accept" | "decline" | "cancel",
  ) => {
    if (!conversation) return;
    try {
      await api.respondApproval(conversation.id, requestId, decision);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : t("respondError"));
    }
  };

  const requestNewConversation = async () => {
    if (
      (running || sending) &&
      !window.confirm(t("newConversationWhileRunning"))
    ) {
      return;
    }
    setStartingNewConversation(true);
    setSubmitError(null);
    try {
      await onNewConversation();
    } catch (error) {
      setSubmitError(
        error instanceof Error
          ? error.message
          : t("newConversationError"),
      );
    } finally {
      setStartingNewConversation(false);
    }
  };

  const selectHistoryConversation = async (
    historyConversation: ConversationSummary,
  ) => {
    setConversationMenuOpen(false);
    if (
      historyConversation.id ===
      (conversation?.id ?? session.conversationId)
    ) {
      return;
    }
    setSelectingConversationId(historyConversation.id);
    setSubmitError(null);
    try {
      const state = await api.selectWorktreeConversation(
        session.repositoryId,
        session.worktree.path,
        historyConversation.id,
      );
      if (state.conversation) {
        onConversationSelected(state.conversation);
      }
    } catch (error) {
      setSubmitError(
        error instanceof Error
          ? error.message
          : t("selectConversationError"),
      );
    } finally {
      setSelectingConversationId(null);
    }
  };

  const archiveHistoryConversation = (
    historyConversation: ConversationSummary,
  ) => {
    if (historyConversation.status === "running") {
      setSubmitError(t("archiveConversationRunning"));
      return;
    }
    setConversationMenuOpen(false);
    setArchiveTarget(historyConversation);
  };

  const layoutOptions: Array<{
    value: WorkspaceLayout;
    label: string;
  }> = [
    { value: "single", label: t("layoutSingle") },
    { value: "two", label: t("layoutTwo") },
    { value: "three", label: t("layoutThree") },
    { value: "quad", label: t("layoutQuad") },
  ];

  const renderLayoutIcon = (layout: WorkspaceLayout) => {
    if (layout === "single") return <Square size={14} />;
    if (layout === "two") return <Columns2 size={14} />;
    if (layout === "three") return <Columns3 size={14} />;
    return <Grid2X2 size={14} />;
  };

  return (
    <div className="chat-page">
      <div className="workspace-header">
        <div className="workspace-identity">
          <span className="workspace-repository">{session.repositoryName}</span>
          <span className="workspace-separator">/</span>
          <Folder size={14} />
          <span>{worktreeLabel(session.worktree)}</span>
          {session.worktree.dirty && (
            <span className="changed-label">{t("changed")}</span>
          )}
          {mode === "git" && (
            <span className="workspace-change-count" title={gitStatusTitle}>
              {t("changedFilesCount", { count: changedFileCount })}
            </span>
          )}
        </div>
        <div className="workspace-tools">
          {mode === "git" && (
            <>
              <button
                type="button"
                className="icon-button"
                onClick={() => void gitChanges.refetch()}
                title={t("refreshChanges")}
                aria-label={t("refreshChanges")}
              >
                <RefreshCw
                  size={14}
                  className={gitChanges.isFetching ? "spin" : undefined}
                />
              </button>
              <button
                type="button"
                className="workspace-action-button"
                disabled={Boolean(pullUnavailableReason)}
                onClick={() => pullMutation.mutate()}
                title={pullUnavailableReason ?? t("pullChanges")}
              >
                {pullMutation.isPending ? (
                  <LoaderCircle size={14} className="spin" />
                ) : (
                  <Download size={14} />
                )}
                <span>
                  {pullMutation.isPending ? t("pulling") : t("pullChanges")}
                </span>
              </button>
              <button
                type="button"
                className="workspace-action-button"
                disabled={running || sending || changedFileCount === 0}
                onClick={() => setCommitOpen(true)}
                title={
                  running || sending
                    ? t("gitActionUnavailableWhileRunning")
                    : t("commitChangesTitle")
                }
              >
                <ListChecks size={14} />
                <span>{t("commitChanges")}</span>
              </button>
              <button
                type="button"
                className="workspace-action-button"
                disabled={running || sending || session.worktree.detached}
                onClick={() => setMergeOpen(true)}
                title={
                  running || sending
                    ? t("mergeUnavailableWhileRunning")
                    : t("mergeWorktreeTitle")
                }
              >
                <GitMerge size={14} />
                <span>{t("merge")}</span>
              </button>
            </>
          )}
          <button
            className={`workspace-action-button workspace-mode-button ${
              mode === "git" ? "workspace-mode-button-compact" : ""
            }`}
            onClick={() =>
              {
                if (mode === "git") setGitPullNotice(null);
                onModeChange(mode === "git" ? "conversation" : "git");
              }
            }
            aria-label={mode === "git" ? t("backToConversation") : t("gitMode")}
            title={mode === "git" ? t("backToConversation") : t("gitMode")}
          >
            <span className="workspace-mode-icon">
              {mode === "git" ? (
                <Undo2 size={15} strokeWidth={1.8} />
              ) : (
                <GitBranch size={14} strokeWidth={1.8} />
              )}
            </span>
            {mode !== "git" && <span>{t("gitMode")}</span>}
            {mode === "conversation" && changedFileCount > 0 && (
              <span className="git-count-badge">{changedFileCount}</span>
            )}
          </button>
          {mode === "conversation" && (
            <div
              className="workspace-conversation-control"
              ref={conversationMenuRef}
            >
              <button
                type="button"
                className="workspace-action-button workspace-new-conversation-action"
                disabled={startingNewConversation}
                onClick={() => {
                  setLayoutMenuOpen(false);
                  setConversationMenuOpen((current) => !current);
                }}
                aria-label={t("conversationMenu")}
                aria-haspopup="menu"
                aria-expanded={conversationMenuOpen}
                title={t("conversationMenu")}
              >
                <span className="workspace-mode-icon">
                  {startingNewConversation ? (
                    <LoaderCircle size={14} strokeWidth={1.8} className="spin" />
                  ) : (
                    <MessageSquare size={14} strokeWidth={1.8} />
                  )}
                </span>
              </button>
              {conversationMenuOpen && (
                <div
                  className="workspace-conversation-menu"
                  role="menu"
                  aria-label={t("conversationMenu")}
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="workspace-conversation-menu-new"
                    onClick={() => {
                      setConversationMenuOpen(false);
                      void requestNewConversation();
                    }}
                  >
                    <Plus size={14} />
                    <span>{t("newConversation")}</span>
                  </button>
                  <div
                    className="workspace-conversation-menu-separator"
                    role="separator"
                  />
                  <div className="workspace-conversation-menu-heading">
                    {t("recentConversations")}
                  </div>
                  <div className="workspace-conversation-menu-list">
                    {conversationHistory.isLoading ? (
                      <div className="workspace-conversation-menu-status">
                        <LoaderCircle size={14} className="spin" />
                        {t("loading")}
                      </div>
                    ) : conversationHistory.data?.length ? (
                      conversationHistory.data
                        .slice(0, 20)
                        .map((historyConversation) => {
                          const active =
                            historyConversation.id ===
                            (conversation?.id ?? session.conversationId);
                          return (
                            <div
                              className="workspace-conversation-menu-row"
                              key={historyConversation.id}
                            >
                              <button
                                type="button"
                                role="menuitem"
                                className={`workspace-conversation-menu-item ${
                                  active
                                    ? "workspace-conversation-menu-item-active"
                                    : ""
                                }`}
                                aria-current={active ? "true" : undefined}
                                disabled={
                                  selectingConversationId !== null &&
                                  selectingConversationId !==
                                    historyConversation.id
                                }
                                onClick={() =>
                                  void selectHistoryConversation(
                                    historyConversation,
                                  )
                                }
                              >
                                <span className="workspace-conversation-menu-main">
                                  <strong>
                                    {historyConversation.title ||
                                      t("newConversation")}
                                  </strong>
                                  <span>
                                    {formatDateTime(
                                      historyConversation.updatedAt,
                                    )}
                                  </span>
                                </span>
                                {selectingConversationId ===
                                  historyConversation.id && (
                                  <LoaderCircle
                                    size={13}
                                    className="spin"
                                  />
                                )}
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                className="workspace-conversation-menu-archive"
                                disabled={
                                  historyConversation.status === "running" ||
                                  selectingConversationId !== null
                                }
                                onClick={() =>
                                  archiveHistoryConversation(
                                    historyConversation,
                                  )
                                }
                                title={
                                  historyConversation.status === "running"
                                    ? t("archiveConversationRunning")
                                    : t("archiveConversation")
                                }
                                aria-label={t("archiveConversationIn", {
                                  title:
                                    historyConversation.title ||
                                    t("newConversation"),
                                })}
                              >
                                <Archive size={13} />
                              </button>
                            </div>
                          );
                        })
                    ) : (
                      <div className="workspace-conversation-menu-status">
                        {t("noConversationHistory")}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
          {mode === "conversation" && isDesktop && isFocused && (
            <div className="workspace-layout-control" ref={layoutControlRef}>
              <button
                type="button"
                className="workspace-action-button workspace-split-action"
                onClick={() => {
                  setConversationMenuOpen(false);
                  setLayoutMenuOpen((current) => !current);
                }}
                aria-label={t("workspaceLayout")}
                aria-haspopup="menu"
                aria-expanded={layoutMenuOpen}
                title={t("workspaceLayout")}
              >
                {workspaceLayout === "single" ? (
                  <Columns2 size={14} />
                ) : (
                  renderLayoutIcon(workspaceLayout)
                )}
              </button>
              {layoutMenuOpen && (
                <div className="workspace-layout-menu" role="menu">
                  {layoutOptions.map((option) => (
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={workspaceLayout === option.value}
                      className={`workspace-layout-option ${
                        workspaceLayout === option.value
                          ? "workspace-layout-option-active"
                          : ""
                      }`}
                      key={option.value}
                      onClick={() => {
                        onLayoutChange(option.value);
                        setLayoutMenuOpen(false);
                      }}
                    >
                      {renderLayoutIcon(option.value)}
                      <span>{option.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {isDesktop && workspaceLayout !== "single" && (
            <button
              type="button"
              className="icon-button"
              onClick={onClosePane}
              aria-label={t("closePane")}
              title={t("closePane")}
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {mode === "git" ? (
        <div className="git-mode-content">
          {gitPullNotice && (
            <div
              className={`git-action-notice git-action-notice-${gitPullNotice.level}`}
            >
              {gitPullNotice.level === "success" ? (
                <Check size={14} />
              ) : (
                <AlertCircle size={14} />
              )}
              <span>{gitPullNotice.message}</span>
              <button
                type="button"
                onClick={() => setGitPullNotice(null)}
                aria-label={t("close")}
                title={t("close")}
              >
                <X size={13} />
              </button>
            </div>
          )}
          <GitWorkspaceView
            repositoryId={session.repositoryId}
            worktree={session.worktree}
            changes={gitChanges.data}
            changesLoading={gitChanges.isLoading}
            changesError={gitChanges.error}
            selection={gitSelection}
            onSelectionChange={setGitSelection}
          />
        </div>
      ) : (
        <div className="conversation-area">
          <div className="conversation-transcript">
            <div
              className="conversation-scroll"
              ref={scrollRef}
              onScroll={handleConversationScroll}
            >
              <div
                className={`conversation-column ${
                  view.timeline.length === 0 && !running
                    ? "conversation-column-empty"
                    : ""
                } ${hasMoreHistory ? "conversation-column-has-history" : ""} ${
                  view.timeline.length > 0 || running
                    ? "conversation-column-populated"
                    : ""
                }`}
              >
          {hasMoreHistory && (
            <div className="history-page-control">
              {loadingOlderHistory ? (
                <>
                  <LoaderCircle size={14} className="spin" />
                  <span>{t("loadingEarlierHistory")}</span>
                </>
              ) : (
                <button type="button" onClick={() => void loadOlderHistory()}>
                  {olderHistoryError
                    ? t("retryEarlierHistory")
                    : t("loadEarlierHistory")}
                </button>
              )}
              {olderHistoryError && !loadingOlderHistory && (
                <span className="history-page-error">{olderHistoryError}</span>
              )}
            </div>
          )}
          {view.timeline.length === 0 && !running && (
            <div className="empty-conversation">
              <div className="empty-icon">
                <MessageSquare size={22} />
              </div>
              <h2>{t("startInWorktree")}</h2>
            </div>
          )}

          {view.timeline.map((item) => {
            const showStandaloneTurnStatus =
              item.type === "userMessage" &&
              !turnsWithAgentMessages.has(item.turnId) &&
              (item.turnStatus === "failed" ||
                item.turnStatus === "interrupted");
            const showStandaloneExecutionProcess =
              item.type === "userMessage" &&
              !turnsWithAgentMessages.has(item.turnId) &&
              item.summaryOnly === true;
            return (
              <Fragment key={item.id}>
                <TimelineItemView
                  item={item}
                  conversationId={
                    conversation?.id ?? session.conversationId ?? null
                  }
                  repositoryId={session.repositoryId}
                  showTurnStatus={
                    item.type !== "agentMessage" ||
                    statusAgentMessageByTurn.get(item.turnId) === item.id
                  }
                  showMessageFooter={
                    item.type !== "agentMessage" ||
                    finalAgentMessageByTurn.get(item.turnId) === item.id
                  }
                  isFinalAgentMessage={
                    item.type === "agentMessage" &&
                    finalAgentMessageByTurn.get(item.turnId) === item.id
                  }
                  showStreamCaret={
                    item.type === "agentMessage" &&
                    streamingAgentMessageByTurn.get(item.turnId) === item.id
                  }
                />
                {(showStandaloneExecutionProcess ||
                  showStandaloneTurnStatus) && (
                  <article className="message message-assistant message-turn-status">
                    <div className="message-body">
                      {showStandaloneExecutionProcess && (
                        <ExecutionProcessView
                          conversationId={
                            conversation?.id ??
                            session.conversationId ??
                            null
                          }
                          turnId={item.turnId}
                          excludeItemId={item.id}
                          repositoryId={session.repositoryId}
                        />
                      )}
                      {showStandaloneTurnStatus && (
                        <TurnStatusNotice item={item} />
                      )}
                    </div>
                  </article>
                )}
              </Fragment>
            );
          })}

          {view.turnDiff && (
            <details className="timeline-card diff-card">
              <summary>
                <FileDiff size={15} />
                <span>{t("fileChanges")}</span>
              </summary>
              <pre>{view.turnDiff || t("noDiff")}</pre>
            </details>
          )}

          {view.notices.map((notice) => (
            <div
              className={`timeline-notice notice-${notice.level}`}
              key={notice.id}
            >
              <AlertCircle size={15} />
              <span>{notice.message}</span>
            </div>
          ))}

          {view.approvals.map((approval) => (
            <div className="approval-card" key={approval.requestId}>
              <div className="approval-title">
                <AlertCircle size={17} />
                {t("approvalTitle")}
              </div>
              <p>{approval.reason ?? t("approvalFallback")}</p>
              {approval.command && (
                <pre className="approval-command">{approval.command}</pre>
              )}
              {approval.cwd && <div className="approval-cwd">{approval.cwd}</div>}
              <div className="approval-actions">
                <button
                  className="secondary-button"
                  onClick={() => void respondToApproval(approval.requestId, "decline")}
                >
                  {t("decline")}
                </button>
                <button
                  className="primary-button compact"
                  onClick={() => void respondToApproval(approval.requestId, "accept")}
                >
                  {t("allowOnce")}
                </button>
              </div>
            </div>
          ))}

            {running && !view.visibleActivity && (
              <div className="thinking-row">
                <LoaderCircle size={15} className="spin" />
                {t("thinking")}
              </div>
            )}
              </div>
            </div>
            {userQuestions.length >= 2 && (
              <nav
                className="question-rail"
                aria-label={t("userQuestionNavigation")}
                onPointerEnter={openQuestionRail}
                onPointerLeave={scheduleQuestionRailClose}
                onFocusCapture={openQuestionRail}
                onBlurCapture={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) {
                    scheduleQuestionRailClose();
                  }
                }}
              >
                <div className="question-rail-track" ref={questionRailRef}>
                  {userQuestions.map((question, index) => {
                    const active = question.id === activeQuestionId;
                    return (
                      <button
                        type="button"
                        className={`question-rail-mark ${
                          active ? "question-rail-mark-active" : ""
                        }`}
                        key={question.id}
                        data-question-id={question.id}
                        aria-current={active ? "location" : undefined}
                        aria-label={t("jumpToQuestion", {
                          number: index + 1,
                        })}
                        onClick={() => scrollToQuestion(question)}
                      >
                        <span />
                      </button>
                    );
                  })}
                </div>
                {questionRailOpen && (
                  <div
                    className="question-rail-menu"
                    aria-label={t("userQuestionNavigation")}
                    onPointerEnter={openQuestionRail}
                    onPointerLeave={scheduleQuestionRailClose}
                  >
                    <div className="question-rail-menu-heading">
                      <span>{t("userQuestionNavigation")}</span>
                      <span>{userQuestions.length}</span>
                    </div>
                    <div
                      className="question-rail-menu-list"
                      ref={questionMenuListRef}
                    >
                      {userQuestions.map((question, index) => {
                        const active = question.id === activeQuestionId;
                        return (
                          <button
                            type="button"
                            className={`question-rail-menu-item ${
                              active ? "question-rail-menu-item-active" : ""
                            }`}
                            key={question.id}
                            data-menu-question-id={question.id}
                            aria-current={active ? "location" : undefined}
                            onClick={() => scrollToQuestion(question)}
                          >
                            <span className="question-rail-menu-number">
                              {String(index + 1).padStart(2, "0")}
                            </span>
                            <span className="question-rail-menu-text">
                              {question.text}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </nav>
            )}
          </div>
        </div>
      )}

      {mode === "conversation" && <div className="composer-area">
        <div className="composer-column">
          {(voiceStatus !== "idle" || voiceError) && (
            <div className={`voice-status voice-status-${voiceStatus}`}>
              {voiceStatus === "connecting" && (
                <LoaderCircle size={15} className="spin" />
              )}
              {voiceStatus === "recording" && <span className="voice-dot" />}
              {voiceStatus === "stopping" && (
                <LoaderCircle size={15} className="spin" />
              )}
              <div className="voice-status-copy">
                <strong>
                  {voiceStatus === "connecting"
                    ? t("voiceConnecting")
                    : voiceStatus === "recording"
                      ? t("voiceListening")
                      : voiceStatus === "stopping"
                        ? t("voiceTranscribing")
                        : t("voiceError")}
                </strong>
                {voiceError && <span>{voiceError}</span>}
              </div>
              {voiceStatus === "recording" && (
                <button
                  type="button"
                  className="voice-cancel"
                  onClick={() => {
                    speechRef.current?.cancel();
                    speechRef.current = null;
                    setVoiceStatus("idle");
                  }}
                >
                  {t("cancel")}
                </button>
              )}
            </div>
          )}
          {submitError && (
            <div className="inline-error">
              <AlertCircle size={15} />
              {submitError}
            </div>
          )}
          <div className="composer">
            <textarea
              ref={composerRef}
              aria-label={t("messageAgent")}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={running ? t("steerIn") : t("askIn")}
              rows={1}
              disabled={sending || startingNewConversation}
            />
            <div className="composer-actions">
              <button
                type="button"
                className={`voice-button ${
                  voiceStatus === "recording" ? "voice-button-active" : ""
                }`}
                onClick={() => {
                  if (voiceStatus === "idle") void startVoiceInput();
                  else if (voiceStatus === "recording") void stopVoiceInput();
                }}
                disabled={
                  voiceStatus === "connecting" || voiceStatus === "stopping"
                }
                aria-pressed={voiceStatus === "recording"}
                title={
                  voiceStatus === "recording"
                    ? t("stopVoiceInput")
                    : t("startVoiceInput")
                }
                aria-label={
                  voiceStatus === "recording"
                    ? t("stopVoiceInput")
                    : t("startVoiceInput")
                }
              >
                {voiceStatus === "connecting" || voiceStatus === "stopping" ? (
                  <LoaderCircle size={15} className="spin" />
                ) : voiceStatus === "recording" ? (
                  <Square size={13} fill="currentColor" />
                ) : (
                  <Mic size={17} />
                )}
              </button>
              <button
                className="send-button"
                onClick={() => void submit()}
                disabled={!input.trim() || sending || startingNewConversation}
                title={running ? t("steerMessage") : t("sendMessage")}
                aria-label={running ? t("steerMessage") : t("sendMessage")}
              >
                {sending ? (
                  <LoaderCircle size={17} className="spin" />
                ) : (
                  <ArrowUp size={18} />
                )}
              </button>
            </div>
            {(showScrollToBottom || running) && (
              <div className="composer-floating-actions">
                {running && (
                  <button
                    type="button"
                    className="run-stop-button"
                    onClick={() => void interrupt()}
                    title={t("stopConversation")}
                    aria-label={t("stopConversation")}
                  >
                    <Square size={12} fill="currentColor" />
                  </button>
                )}
                {showScrollToBottom && (
                  <button
                    type="button"
                    className="scroll-to-bottom-button"
                    onClick={scrollToLatest}
                    title={t("scrollToLatest")}
                    aria-label={t("scrollToLatest")}
                  >
                    <ChevronDown size={18} />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>}

      {mergeOpen && (
        <MergeWorktreeDialog
          repositoryId={session.repositoryId}
          repositoryName={session.repositoryName}
          worktree={session.worktree}
          onClose={() => setMergeOpen(false)}
          onConfirm={requestMerge}
        />
      )}
      {commitOpen && (
        <CommitChangesDialog
          changes={gitChanges.data}
          changesLoading={gitChanges.isLoading}
          changesError={gitChanges.error}
          busy={running || sending}
          onClose={() => setCommitOpen(false)}
          onConfirm={requestCommit}
        />
      )}
      {archiveTarget && (
        <ArchiveConversationDialog
          conversation={archiveTarget}
          repositoryId={session.repositoryId}
          worktreePath={session.worktree.path}
          onClose={() => setArchiveTarget(null)}
          onArchived={(state) => {
            setArchiveTarget(null);
            void conversationHistory.refetch();
            onConversationArchived(state);
          }}
        />
      )}
    </div>
  );
}

interface PendingApproval {
  requestId: string;
  command?: string;
  cwd?: string;
  reason?: string;
}

interface TimelineNotice {
  id: string;
  level: "warning" | "error";
  message: string;
}

function buildConversationView(
  events: CanopyStudioEvent[],
  t: ReturnType<typeof useI18n>["t"],
) {
  const items = new Map<string, TimelineItem>();
  const order: string[] = [];
  const approvals = new Map<string, PendingApproval>();
  const notices = new Map<string, TimelineNotice>();
  let activeTurnId: string | null = null;
  let turnDiff: string | null = null;

  const upsert = (item: TimelineItem) => {
    if (!items.has(item.id)) order.push(item.id);
    items.set(item.id, item);
  };

  const ensureItem = (
    itemId: string,
    turnId: string,
    timestamp: string,
  ): TimelineItem => {
    const existing = items.get(itemId);
    if (existing) return existing;
    const item: TimelineItem = {
      id: itemId,
      turnId,
      type: "activity",
      label: "Agent",
      startedAt: timestamp,
      status: "inProgress",
    };
    upsert(item);
    return item;
  };

  for (const event of events) {
    if (event.type === "timeline.item") {
      upsert(event.payload.item);
    }
    if (event.type === "timeline.delta") {
      const item = ensureItem(
        event.payload.itemId,
        event.payload.turnId,
        event.timestamp,
      );
      if (event.payload.kind === "agentMessage") {
        items.set(item.id, {
          ...item,
          type: "agentMessage",
          text: `${item.type === "agentMessage" ? item.text : ""}${event.payload.delta}`,
          status: "inProgress",
        });
      } else if (event.payload.kind === "commandOutput") {
        items.set(item.id, {
          ...item,
          type: "commandExecution",
          command: item.type === "commandExecution" ? item.command : "",
          cwd: item.type === "commandExecution" ? item.cwd : "",
          output: `${item.type === "commandExecution" ? item.output : ""}${event.payload.delta}`,
          exitCode: item.type === "commandExecution" ? item.exitCode : null,
          durationMs: item.type === "commandExecution" ? item.durationMs : null,
          status: "inProgress",
        });
      } else if (event.payload.kind === "plan") {
        items.set(item.id, {
          ...item,
          type: "plan",
          text: `${item.type === "plan" ? item.text : ""}${event.payload.delta}`,
          status: "inProgress",
        });
      } else if (
        event.payload.kind === "reasoningSummary" ||
        event.payload.kind === "reasoningContent"
      ) {
        const reasoning =
          item.type === "reasoning"
            ? item
            : {
                ...item,
                type: "reasoning" as const,
                summary: "",
                content: "",
                status: "inProgress",
              };
        items.set(item.id, {
          ...reasoning,
          summary:
            reasoning.summary +
            (event.payload.kind === "reasoningSummary"
              ? event.payload.delta
              : ""),
          content:
            reasoning.content +
            (event.payload.kind === "reasoningContent"
              ? event.payload.delta
              : ""),
        });
      } else if (event.payload.kind === "toolProgress") {
        items.set(item.id, {
          ...item,
          type: "activity",
          label: item.type === "activity" ? item.label : "Tool",
          detail: event.payload.delta,
          status: "inProgress",
        });
      }
    }
    if (event.type === "timeline.fileChanges") {
      const item = ensureItem(
        event.payload.itemId,
        event.payload.turnId,
        event.timestamp,
      );
      items.set(item.id, {
        ...item,
        type: "fileChange",
        changes: event.payload.changes,
        status: "inProgress",
        detailLoaded: false,
      });
    }
    if (event.type === "timeline.plan") {
      upsert({
        id: `turn-plan:${event.payload.turnId}`,
        turnId: event.payload.turnId,
        type: "plan",
        text: event.payload.text,
        startedAt: event.timestamp,
        status: "inProgress",
      });
    }
    if (event.type === "timeline.progress") {
      const item = ensureItem(
        event.payload.itemId,
        event.payload.turnId,
        event.timestamp,
      );
      if (item.type === "toolCall") {
        items.set(item.id, {
          ...item,
          detail: event.payload.message,
          status: "inProgress",
        });
      } else if (item.type === "activity") {
        items.set(item.id, {
          ...item,
          detail: event.payload.message,
          status: "inProgress",
        });
      }
    }
    if (event.type === "turn.started") {
      activeTurnId = event.payload.turnId;
    }
    if (event.type === "turn.completed") {
      if (activeTurnId === event.payload.turnId) activeTurnId = null;
      const turnStatus =
        event.payload.status === "failed"
          ? "failed"
          : event.payload.status === "interrupted"
            ? "interrupted"
            : "completed";
      const turnError = event.payload.error
        ? {
            message: event.payload.error,
            codexErrorInfo: event.payload.codexErrorInfo,
            additionalDetails: event.payload.additionalDetails,
          }
        : undefined;
      const turnItems = [...items.entries()].filter(
        ([, item]) => item.turnId === event.payload.turnId,
      );
      const statusTarget =
        [...turnItems]
          .reverse()
          .find(([, item]) => item.type === "agentMessage") ??
        [...turnItems]
          .reverse()
          .find(([, item]) => item.type === "userMessage");
      for (const [id, item] of items) {
        if (item.turnId !== event.payload.turnId) continue;
        const updated =
          item.status === "inProgress"
            ? {
                ...item,
                status: turnStatus,
                completedAt: event.timestamp,
              }
            : item;
        if (updated !== item) {
          items.set(id, updated);
        }
      }
      if (statusTarget) {
        const [id] = statusTarget;
        items.set(id, {
          ...items.get(id)!,
          turnStatus,
          ...(turnError ? { turnError } : {}),
        });
      }
      if (
        !statusTarget &&
        (turnStatus === "failed" || turnStatus === "interrupted")
      ) {
        notices.set(`turn-error:${event.payload.turnId}`, {
          id: `turn-error:${event.payload.turnId}`,
          level: turnStatus === "failed" ? "error" : "warning",
          message:
            event.payload.error ??
            (turnStatus === "failed"
              ? t("executionFailed")
              : t("executionInterrupted")),
        });
      }
    }
    if (event.type === "turn.diff") turnDiff = event.payload.diff;
    if (event.type === "approval.requested") {
      approvals.set(event.payload.requestId, event.payload);
    }
    if (event.type === "approval.resolved") {
      approvals.delete(event.payload.requestId);
    }
    if (event.type === "error") {
      notices.set(`error:${event.seq}`, {
        id: `error:${event.seq}`,
        level: "error",
        message: event.payload.message,
      });
    }
    if (event.type === "warning") {
      notices.set(`warning:${event.seq}`, {
        id: `warning:${event.seq}`,
        level: "warning",
        message: event.payload.message,
      });
    }
  }

  const timeline = order
    .map((id) => items.get(id))
    .filter((item): item is TimelineItem => Boolean(item));
  const visibleActivity = timeline.some(
    (item) =>
      item.status === "inProgress" &&
      ["agentMessage", "reasoning", "commandExecution", "toolCall", "plan"].includes(
        item.type,
      ),
  );

  return {
    timeline,
    approvals: [...approvals.values()],
    notices: [...notices.values()],
    activeTurnId,
    turnDiff,
    visibleActivity,
  };
}

function statusLabel(
  status: string,
  t: ReturnType<typeof useI18n>["t"],
): string {
  if (status === "inProgress") return t("inProgress");
  if (status === "completed") return t("completed");
  if (status === "failed") return t("failed");
  if (status === "declined") return t("declined");
  if (status === "interrupted") return t("interrupted");
  return status;
}

function activityLabel(
  label: string,
  t: ReturnType<typeof useI18n>["t"],
): string {
  if (label === "Review started") return t("reviewStarted");
  if (label === "Review completed") return t("reviewCompleted");
  if (label === "Context compacted") return t("contextCompacted");
  if (label === "Viewed image") return t("viewedImage");
  if (label === "Generated image") return t("generatedImage");
  if (label.startsWith("Sub-agent:")) return t("subAgent");
  return label;
}

function formatDiagnosticValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function TurnStatusNotice({ item }: { item: TimelineItem }) {
  const { t } = useI18n();
  if (item.turnStatus !== "interrupted" && item.turnStatus !== "failed") {
    return null;
  }
  const errorMessage = item.turnError?.message?.trim() ?? "";
  const codexErrorInfo = formatDiagnosticValue(
    item.turnError?.codexErrorInfo,
  );
  const additionalDetails =
    item.turnError?.additionalDetails?.trim() ?? "";
  const showDetails = Boolean(codexErrorInfo || additionalDetails);
  const failed = item.turnStatus === "failed";

  return (
    <div
      className={`turn-status-notice ${
        failed ? "turn-status-failed" : "turn-status-interrupted"
      }`}
      role={failed ? "alert" : "status"}
    >
      <AlertCircle size={15} />
      <div className="turn-status-copy">
        <strong>
          {failed ? t("executionFailed") : t("executionInterrupted")}
        </strong>
        {errorMessage && <span>{errorMessage}</span>}
        {showDetails && (
          <details className="turn-status-details">
            <summary>{t("errorDetails")}</summary>
            {codexErrorInfo && (
              <>
                <strong>{t("codexErrorInfo")}</strong>
                <pre>{codexErrorInfo}</pre>
              </>
            )}
            {additionalDetails && <pre>{additionalDetails}</pre>}
          </details>
        )}
      </div>
    </div>
  );
}

function MessageFooter({
  text,
  timestamp,
}: {
  text?: string;
  timestamp?: string;
}) {
  const { t, language, formatDateTime } = useI18n();
  const [copied, setCopied] = useState(false);
  const resetTimerRef = useRef<number | undefined>(undefined);
  const date = timestamp ? new Date(timestamp) : null;
  const validDate = date && !Number.isNaN(date.getTime()) ? date : null;
  const shortTimestamp = validDate
    ? new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en-US", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(validDate)
    : null;

  useEffect(() => {
    setCopied(false);
    if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
  }, [text]);

  useEffect(
    () => () => {
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
    },
    [],
  );

  const copy = async () => {
    if (!text || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = window.setTimeout(() => setCopied(false), 1_500);
    } catch {
      // Clipboard access may be unavailable in non-secure contexts.
    }
  };

  if (!shortTimestamp && !text) return null;
  return (
    <div className="message-footer">
      {validDate && shortTimestamp && (
        <time
          className="message-timestamp"
          dateTime={validDate.toISOString()}
          title={formatDateTime(validDate)}
        >
          {shortTimestamp}
        </time>
      )}
      {text && (
        <button
          type="button"
          className={`message-copy-button ${copied ? "message-copy-button-copied" : ""}`}
          onClick={() => void copy()}
          title={copied ? t("copiedMessage") : t("copyMessage")}
          aria-label={copied ? t("copiedMessage") : t("copyMessage")}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </button>
      )}
    </div>
  );
}

function ReasoningSummaryView({ items }: { items: TimelineItem[] }) {
  const { t } = useI18n();
  return (
    <>
      {items.map((item) => {
        if (item.type !== "reasoning") return null;
        const textParts = [item.summary.trim(), item.content.trim()].filter(
          (text) => text.length > 0,
        );
        const detailText = [...new Set(textParts)].join("\n\n");
        const displayText = detailText || t("thinking");
        return (
          <details
            className="timeline-card reasoning-card reasoning-card-inline"
            key={item.id}
          >
            <summary>
              <Brain size={15} />
              <span className="reasoning-preview" title={displayText}>
                {displayText}
              </span>
              <ChevronDown size={14} className="summary-chevron" />
            </summary>
          </details>
        );
      })}
    </>
  );
}

function ExecutionProcessView({
  conversationId,
  turnId,
  excludeItemId,
  repositoryId,
  statusNotice,
}: {
  conversationId: string | null;
  turnId: string;
  excludeItemId: string;
  repositoryId: string;
  statusNotice?: ReactNode;
}) {
  const { t } = useI18n();
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setItems([]);
    setOpen(false);
    setLoaded(false);
    setLoading(false);
    setError(null);
  }, [conversationId, turnId, excludeItemId]);

  const keepScrollPosition = (update: () => void) => {
    const scroll = toggleRef.current?.closest<HTMLElement>(
      ".conversation-scroll",
    );
    const scrollTop = scroll?.scrollTop;
    const previousOverflowAnchor = scroll?.style.overflowAnchor;
    if (scroll) scroll.style.overflowAnchor = "none";
    update();
    if (!scroll || scrollTop === undefined) return;
    requestAnimationFrame(() => {
      scroll.scrollTop = scrollTop;
      requestAnimationFrame(() => {
        scroll.style.overflowAnchor = previousOverflowAnchor ?? "";
      });
    });
  };

  const load = async () => {
    if (!conversationId || loading || loaded) return;
    setLoading(true);
    setError(null);
    try {
      const processItems = new Map<string, TimelineItem>();
      const seenCursors = new Set<string>();
      let cursor: string | null = null;
      do {
        const page = await api.conversationTurnProcess(
          conversationId,
          turnId,
          { cursor, limit: 100 },
        );
        for (const processItem of page.timeline) {
          if (
            processItem.id === excludeItemId ||
            processItem.type === "userMessage"
          ) {
            continue;
          }
          processItems.set(processItem.id, processItem);
        }
        cursor = page.nextCursor;
        if (cursor && seenCursors.has(cursor)) break;
        if (cursor) seenCursors.add(cursor);
      } while (cursor);

      keepScrollPosition(() => {
        setItems([...processItems.values()]);
        setLoaded(true);
        setOpen(true);
      });
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : t("loadConversationError"),
      );
    } finally {
      setLoading(false);
    }
  };

  const toggle = () => {
    if (loading) return;
    if (open) {
      keepScrollPosition(() => setOpen(false));
      return;
    }
    if (loaded) {
      keepScrollPosition(() => setOpen(true));
      return;
    }
    void load();
  };

  return (
    <div className="execution-process-control">
      <button
        type="button"
        className="execution-process-toggle"
        ref={toggleRef}
        onClick={toggle}
        disabled={loading}
        aria-expanded={open}
      >
        <Brain size={13} />
        <span>
          {loading
            ? t("loadingExecutionProcess")
            : open
              ? t("collapseExecutionProcess")
              : t("viewExecutionProcess")}
        </span>
        {loading ? (
          <LoaderCircle size={12} className="spin" />
        ) : (
          <ChevronDown size={13} className="execution-process-chevron" />
        )}
      </button>
      {statusNotice}
      {error && (
        <div className="timeline-detail-state timeline-detail-error">
          {error}
        </div>
      )}
      {open && !loading && (
        <div className="execution-process">
          {items.length ? (
            items.map((processItem) => (
              <TimelineItemView
                item={processItem}
                key={processItem.id}
                conversationId={conversationId}
                repositoryId={repositoryId}
                showProcessToggle={false}
              />
            ))
          ) : (
            <div className="execution-process-empty">
              {t("noExecutionProcess")}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function TimelineItemView({
  item,
  conversationId,
  repositoryId,
  showTurnStatus = true,
  showMessageFooter = true,
  isFinalAgentMessage = false,
  showStreamCaret = false,
  showProcessToggle = true,
}: {
  item: TimelineItem;
  conversationId: string | null;
  repositoryId: string;
  showTurnStatus?: boolean;
  showMessageFooter?: boolean;
  isFinalAgentMessage?: boolean;
  showStreamCaret?: boolean;
  showProcessToggle?: boolean;
}) {
  const { t } = useI18n();
  const [detailItem, setDetailItem] = useState<TimelineItem | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  useEffect(() => {
    setDetailItem(null);
    setLoadingDetail(false);
    setDetailError(null);
  }, [item.id]);

  const loadDetails = async () => {
    if (
      !conversationId ||
      item.detailLoaded !== false ||
      loadingDetail ||
      detailItem?.id === item.id
    ) {
      return;
    }
    setLoadingDetail(true);
    setDetailError(null);
    try {
      setDetailItem(
        await api.conversationItem(conversationId, item.turnId, item.id),
      );
    } catch (error) {
      setDetailError(
        error instanceof Error ? error.message : t("loadConversationError"),
      );
    } finally {
      setLoadingDetail(false);
    }
  };

  if (item.type === "userMessage") {
    return (
      <article
        className="message message-user"
        id={`question-${item.id}`}
        data-timeline-id={item.id}
        aria-label={t("you")}
      >
        <div className="message-body">
          {item.text && <div className="user-message">{item.text}</div>}
          <TimelineAssets assets={item.assets} compact />
          <MessageFooter
            text={item.text}
            timestamp={item.completedAt ?? item.startedAt}
          />
        </div>
      </article>
    );
  }

  if (item.type === "agentMessage") {
    const canShowExecutionProcess =
      showProcessToggle &&
      isFinalAgentMessage &&
      item.summaryOnly === true;
    return (
      <article
        className={`message message-assistant ${
          isFinalAgentMessage
            ? "message-agent-final"
            : "message-agent-process"
        }`}
        aria-label={t("canopyStudio")}
      >
        <div className="message-body">
          {canShowExecutionProcess && (
            <ExecutionProcessView
              conversationId={conversationId}
              turnId={item.turnId}
              excludeItemId={item.id}
              repositoryId={repositoryId}
            />
          )}
          <div className="markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {item.text}
            </ReactMarkdown>
          </div>
          <TimelineAssets assets={item.assets} />
          {showStreamCaret && item.status === "inProgress" && (
            <span className="stream-caret" aria-label={t("running")} />
          )}
          {showTurnStatus && <TurnStatusNotice item={item} />}
          {showMessageFooter && (
            <MessageFooter
              text={item.text}
              timestamp={item.completedAt ?? item.startedAt}
            />
          )}
        </div>
      </article>
    );
  }

  if (item.type === "reasoning") {
    return (
      <article
        className="message message-assistant message-agent-process"
        aria-label={t("canopyStudio")}
      >
        <div className="message-body">
          <ReasoningSummaryView items={[item]} />
        </div>
      </article>
    );
  }

  if (item.type === "plan") {
    return (
      <details className="timeline-card plan-card" open>
        <summary>
          <ListChecks size={15} />
          <span>{t("plan")}</span>
          <span className="timeline-status">{statusLabel(item.status, t)}</span>
        </summary>
        <div className="markdown compact-markdown">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {item.text}
          </ReactMarkdown>
        </div>
      </details>
    );
  }

  if (item.type === "commandExecution") {
    const commandItem =
      detailItem?.id === item.id &&
      detailItem.type === "commandExecution"
        ? detailItem
        : item;
    return (
      <details
        className="timeline-card command-card"
        onToggle={(event) => {
          if (event.currentTarget.open) void loadDetails();
        }}
      >
        <summary>
          <Terminal size={15} />
          <span
            className="tool-title"
            title={commandItem.command || t("command")}
          >
            {commandItem.command || t("command")}
          </span>
          <span className={`timeline-status status-${commandItem.status}`}>
            {statusLabel(commandItem.status, t)}
          </span>
          <ChevronDown size={14} className="summary-chevron" />
        </summary>
        <div className="command-meta">
          <code>{commandItem.cwd}</code>
          {commandItem.exitCode !== null && (
            <span>{t("exitCode")}: {commandItem.exitCode}</span>
          )}
          {commandItem.durationMs !== null && (
            <span>{t("duration")}: {commandItem.durationMs} ms</span>
          )}
        </div>
        {loadingDetail && (
          <div className="timeline-detail-state">
            <LoaderCircle size={13} className="spin" />
            {t("loadingDetail")}
          </div>
        )}
        {detailError && (
          <div className="timeline-detail-state timeline-detail-error">
            {detailError}
          </div>
        )}
        <div className="timeline-subtitle">{t("output")}</div>
        {!loadingDetail && (
          <pre className="command-output">
            {commandItem.output || t("noOutput")}
          </pre>
        )}
      </details>
    );
  }

  if (item.type === "fileChange") {
    const fileItem =
      detailItem?.id === item.id && detailItem.type === "fileChange"
        ? detailItem
        : item;
    return (
      <details
        className="timeline-card file-card"
        onToggle={(event) => {
          if (event.currentTarget.open) void loadDetails();
        }}
      >
        <summary>
          <FileDiff size={15} />
          <span>{t("fileChanges")}</span>
          <span className="timeline-status">
            {statusLabel(fileItem.status, t)}
          </span>
          <ChevronDown size={14} className="summary-chevron" />
        </summary>
        {loadingDetail && (
          <div className="timeline-detail-state">
            <LoaderCircle size={13} className="spin" />
            {t("loadingDetail")}
          </div>
        )}
        {detailError && (
          <div className="timeline-detail-state timeline-detail-error">
            {detailError}
          </div>
        )}
        {fileItem.changes.map((change) => (
          <div className="file-diff" key={`${change.path}:${change.kind}`}>
            <div className="file-diff-title">
              <span>{change.path}</span>
              <span>{change.kind}</span>
            </div>
            {!loadingDetail && (
              <pre>{change.diff || t("noDiff")}</pre>
            )}
          </div>
        ))}
      </details>
    );
  }

  if (item.type === "toolCall") {
    const toolItem =
      detailItem?.id === item.id && detailItem.type === "toolCall"
        ? detailItem
        : item;
    return (
      <details
        className="timeline-card tool-card"
        onToggle={(event) => {
          if (event.currentTarget.open) void loadDetails();
        }}
      >
        <summary>
          <Wrench size={15} />
          <span className="tool-title">{toolItem.name}</span>
          <span className="timeline-status">
            {statusLabel(toolItem.status, t)}
          </span>
          <ChevronDown size={14} className="summary-chevron" />
        </summary>
        <p>{toolItem.detail}</p>
        {toolItem.arguments && (
          <>
            <div className="timeline-subtitle">{t("arguments")}</div>
            <pre>{toolItem.arguments}</pre>
          </>
        )}
        {loadingDetail && (
          <div className="timeline-detail-state">
            <LoaderCircle size={13} className="spin" />
            {t("loadingDetail")}
          </div>
        )}
        {detailError && (
          <div className="timeline-detail-state timeline-detail-error">
            {detailError}
          </div>
        )}
        {!loadingDetail && toolItem.result && (
          <>
            <div className="timeline-subtitle">{t("output")}</div>
            <pre>{toolItem.result}</pre>
          </>
        )}
        <TimelineAssets assets={toolItem.assets} compact />
      </details>
    );
  }

  if (item.type === "webSearch") {
    return (
      <details className="timeline-card tool-card">
        <summary>
          <Globe2 size={15} />
          <span>{t("webSearch")}</span>
          <ChevronDown size={14} className="summary-chevron" />
        </summary>
        <pre>{item.detail}</pre>
      </details>
    );
  }

  if (item.type === "imageGeneration") {
    return (
      <article className="message message-assistant">
        <div className="message-avatar">
          <div className="mini-parallel-mark"><ParallelMark /></div>
        </div>
        <div className="message-body">
          <div className="message-role">{t("generatedImage")}</div>
          {item.prompt && <p className="generated-image-prompt">{item.prompt}</p>}
          <TimelineAssets assets={item.assets} />
          {!item.assets.length && (
            <div className="generated-image-unavailable">
              {item.failure ? `${t("generatedImageUnavailable")}: ${item.failure}` : t("generatedImageUnavailable")}
            </div>
          )}
        </div>
      </article>
    );
  }

  return (
    <details className="timeline-card activity-card">
      <summary>
        <Circle size={8} fill="currentColor" />
        <span>{item.label ? activityLabel(item.label, t) : t("activity")}</span>
        <span className="timeline-status">{statusLabel(item.status, t)}</span>
        <ChevronDown size={14} className="summary-chevron" />
      </summary>
      {item.detail && <pre>{item.detail}</pre>}
    </details>
  );
}

interface ChangeSelection {
  filePath: string;
  scope: "staged" | "unstaged" | "untracked";
}

function changeSelections(changes: GitChangesSummary): ChangeSelection[] {
  const entries: ChangeSelection[] = [];
  for (const file of changes.files) {
    if (file.untracked) {
      entries.push({ filePath: file.path, scope: "untracked" });
      continue;
    }
    if (file.staged) {
      entries.push({ filePath: file.path, scope: "staged" });
    }
    if (file.worktreeStatus !== ".") {
      entries.push({ filePath: file.path, scope: "unstaged" });
    }
  }
  return entries;
}

function GitWorkspaceView({
  repositoryId,
  worktree,
  changes,
  changesLoading,
  changesError,
  selection,
  onSelectionChange,
}: {
  repositoryId: string;
  worktree: WorktreeSummary;
  changes: GitChangesSummary | undefined;
  changesLoading: boolean;
  changesError: Error | null;
  selection: ChangeSelection | null;
  onSelectionChange: (selection: ChangeSelection | null) => void;
}) {
  const { t } = useI18n();
  const entries = changes ? changeSelections(changes) : [];

  useEffect(() => {
    if (!entries.length) {
      if (selection) onSelectionChange(null);
      return;
    }
    if (
      !selection ||
      !entries.some(
        (entry) =>
          entry.filePath === selection.filePath &&
          entry.scope === selection.scope,
      )
    ) {
      onSelectionChange(entries[0]);
    }
  }, [entries, onSelectionChange, selection]);

  const diff = useQuery({
    queryKey: [
      "git-diff",
      repositoryId,
      worktree.path,
      selection?.filePath,
      selection?.scope,
    ],
    queryFn: () =>
      api.gitDiff(
        repositoryId,
        worktree.path,
        selection!.filePath,
        selection!.scope,
      ),
    enabled: Boolean(selection),
  });

  return (
    <section className="git-workspace">
      <div className="git-workspace-body">
        <aside className="git-file-pane">
          <div className="git-file-list">
            {changesLoading ? (
              <div className="dialog-loading">
                <LoaderCircle size={15} className="spin" />
                {t("loading")}
              </div>
            ) : changesError ? (
              <div className="inline-error">{changesError.message}</div>
            ) : entries.length === 0 ? (
              <div className="git-file-empty">{t("noWorktreeChanges")}</div>
            ) : (
              entries.map((entry) => (
                <button
                  type="button"
                  key={`${entry.scope}:${entry.filePath}`}
                  className={`change-file ${
                    selection?.filePath === entry.filePath &&
                    selection.scope === entry.scope
                      ? "change-file-active"
                      : ""
                  }`}
                  onClick={() => onSelectionChange(entry)}
                  title={entry.filePath}
                >
                  <span className="change-file-path">{entry.filePath}</span>
                  <span className={`change-scope scope-${entry.scope}`}>
                    {t(entry.scope)}
                  </span>
                </button>
              ))
            )}
          </div>
        </aside>

        <div className="diff-panel git-diff-pane">
          {!selection ? (
            <div className="dialog-empty git-diff-empty">
              {changesLoading ? t("loading") : t("selectChangedFile")}
            </div>
          ) : (
            <>
              <div className="diff-file-header">
                <span>{selection.filePath}</span>
                <span className={`change-scope scope-${selection.scope}`}>
                  {t(selection.scope)}
                </span>
              </div>
              {diff.isLoading ? (
                <div className="dialog-loading git-diff-empty">
                  <LoaderCircle size={16} className="spin" />
                  {t("loading")}
                </div>
              ) : diff.error ? (
                <div className="inline-error">{diff.error.message}</div>
              ) : (
                <DiffView diff={diff.data?.diff ?? ""} />
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function CommitChangesDialog({
  changes,
  changesLoading,
  changesError,
  busy,
  onClose,
  onConfirm,
}: {
  changes: GitChangesSummary | undefined;
  changesLoading: boolean;
  changesError: Error | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: (files: string[], instruction: string) => void;
}) {
  const { t } = useI18n();
  const files = useMemo(
    () =>
      Array.from(
        new Map(
          (changes?.files ?? []).map((file) => [file.path, file]),
        ).values(),
      ),
    [changes?.files],
  );
  const initialized = useRef(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [instruction, setInstruction] = useState("");

  useEffect(() => {
    if (initialized.current || files.length === 0) return;
    initialized.current = true;
    setSelected(new Set(files.map((file) => file.path)));
  }, [files]);

  const toggleFile = (filePath: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  };

  return (
    <Modal title={t("commitChangesTitle")} onClose={onClose}>
      <p className="modal-copy">{t("commitChangesDescription")}</p>
      <div className="commit-file-heading">
        <span>{t("selectCommitFiles")}</span>
        <span>
          {selected.size}/{files.length}
        </span>
      </div>
      <div className="commit-file-list">
        {changesLoading ? (
          <div className="dialog-loading">
            <LoaderCircle size={15} className="spin" />
            {t("loading")}
          </div>
        ) : changesError ? (
          <div className="inline-error">{changesError.message}</div>
        ) : files.length === 0 ? (
          <div className="dialog-empty">{t("noWorktreeChanges")}</div>
        ) : (
          files.map((file) => (
            <label className="commit-file-option" key={file.path}>
              <input
                type="checkbox"
                checked={selected.has(file.path)}
                onChange={() => toggleFile(file.path)}
              />
              <span className="commit-file-path" title={file.path}>
                {file.path}
              </span>
              <span
                className={`change-scope ${
                  file.untracked
                    ? "scope-untracked"
                    : file.staged
                      ? "scope-staged"
                      : "scope-unstaged"
                }`}
              >
                {
                  t(
                    file.untracked
                      ? "untracked"
                      : file.staged
                        ? "staged"
                        : "unstaged",
                  )
                }
              </span>
            </label>
          ))
        )}
      </div>
      <label className="field-label" htmlFor="commit-instruction">
        {t("commitInstruction")}
      </label>
      <textarea
        id="commit-instruction"
        className="text-field commit-instruction"
        value={instruction}
        onChange={(event) => setInstruction(event.target.value)}
        placeholder={t("commitInstructionPlaceholder")}
        rows={3}
      />
      {busy && (
        <div className="inline-error">{t("gitActionUnavailableWhileRunning")}</div>
      )}
      <div className="modal-actions">
        <button type="button" className="secondary-button" onClick={onClose}>
          {t("cancel")}
        </button>
        <button
          type="button"
          className="primary-button compact"
          disabled={busy || selected.size === 0}
          onClick={() => onConfirm([...selected], instruction)}
        >
          {t("commitNow")}
        </button>
      </div>
    </Modal>
  );
}

interface DiffLine {
  oldLine: number | null;
  newLine: number | null;
  marker: string;
  text: string;
  kind: "context" | "added" | "removed" | "hunk" | "meta";
}

function DiffView({ diff }: { diff: string }) {
  const { t } = useI18n();
  const lines = useMemo<DiffLine[]>(() => {
    if (!diff) return [];
    let oldLine = 0;
    let newLine = 0;
    return diff.replace(/\r\n/g, "\n").split("\n").map((line) => {
      const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (hunk) {
        oldLine = Number(hunk[1]);
        newLine = Number(hunk[2]);
        return {
          oldLine: null,
          newLine: null,
          marker: "",
          text: line,
          kind: "hunk",
        };
      }
      if (line.startsWith("+") && !line.startsWith("+++")) {
        const result = {
          oldLine: null,
          newLine,
          marker: "+",
          text: line.slice(1),
          kind: "added" as const,
        };
        newLine += 1;
        return result;
      }
      if (line.startsWith("-") && !line.startsWith("---")) {
        const result = {
          oldLine,
          newLine: null,
          marker: "-",
          text: line.slice(1),
          kind: "removed" as const,
        };
        oldLine += 1;
        return result;
      }
      if (line.startsWith(" ")) {
        const result = {
          oldLine,
          newLine,
          marker: " ",
          text: line.slice(1),
          kind: "context" as const,
        };
        oldLine += 1;
        newLine += 1;
        return result;
      }
      return {
        oldLine: null,
        newLine: null,
        marker: "",
        text: line,
        kind: "meta" as const,
      };
    });
  }, [diff]);

  if (!lines.length) {
    return <div className="dialog-empty">{t("noDiff")}</div>;
  }

  return (
    <div className="diff-view">
      {lines.map((line, index) => (
        <div
          className={`diff-line diff-${line.kind}`}
          key={`${index}:${line.text}`}
        >
          <span className="diff-line-number">
            {line.oldLine ?? ""}
          </span>
          <span className="diff-line-number">
            {line.newLine ?? ""}
          </span>
          <span className="diff-marker">{line.marker}</span>
          <span className="diff-text">{line.text}</span>
        </div>
      ))}
    </div>
  );
}

function ArchiveConversationDialog({
  conversation,
  repositoryId,
  worktreePath,
  onClose,
  onArchived,
}: {
  conversation: ConversationSummary;
  repositoryId: string;
  worktreePath: string;
  onClose: () => void;
  onArchived: (state: WorktreeConversationState) => void;
}) {
  const { t } = useI18n();
  const mutation = useMutation({
    mutationFn: () =>
      api.archiveConversation(
        conversation.id,
        repositoryId,
        worktreePath,
      ),
    onSuccess: onArchived,
  });

  return (
    <Modal title={t("archiveConversation")} onClose={onClose}>
      <p className="modal-copy">{t("archiveConversationConfirm")}</p>
      <div className="merge-row">
        <span>{t("conversationHistory")}</span>
        <strong
          className="archive-conversation-title"
          title={conversation.title}
        >
          {conversation.title || t("newConversation")}
        </strong>
      </div>
      {mutation.error && (
        <div className="inline-error">
          <AlertCircle size={15} />
          {mutation.error.message || t("archiveConversationError")}
        </div>
      )}
      <div className="modal-actions">
        <button type="button" className="secondary-button" onClick={onClose}>
          {t("cancel")}
        </button>
        <button
          type="button"
          className="primary-button compact"
          disabled={mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          {mutation.isPending ? (
            <LoaderCircle size={13} className="spin" />
          ) : (
            <Archive size={13} />
          )}
          {t("archiveConversation")}
        </button>
      </div>
    </Modal>
  );
}

function RenameRepositoryDialog({
  repository,
  onClose,
  onRenamed,
}: {
  repository: RepositorySummary;
  onClose: () => void;
  onRenamed: (repository: RepositorySummary) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(repository.name);
  const mutation = useMutation({
    mutationFn: () => api.renameRepository(repository.id, name.trim()),
    onSuccess: onRenamed,
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!mutation.isPending && name.trim()) mutation.mutate();
  };

  return (
    <Modal title={t("renameRepositoryTitle")} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="modal-copy">{t("renameRepositoryDescription")}</p>
        <div className="merge-row">
          <span>{t("repositoryRootPath")}</span>
          <code className="rename-repository-path">
            {repository.rootPath}
          </code>
        </div>
        <label className="field-label" htmlFor="repository-display-name">
          {t("repositoryName")}
        </label>
        <input
          id="repository-display-name"
          className="text-field"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t("repositoryNamePlaceholder")}
          maxLength={120}
          autoFocus
        />
        {mutation.error && (
          <div className="inline-error">
            <AlertCircle size={15} />
            {mutation.error.message || t("renameRepositoryError")}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={onClose}>
            {t("cancel")}
          </button>
          <button
            type="submit"
            className="primary-button compact"
            disabled={mutation.isPending || !name.trim()}
          >
            {mutation.isPending && (
              <LoaderCircle size={13} className="spin" />
            )}
            {t("saveName")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function SwitchWorktreeBranchDialog({
  repository,
  worktree,
  onClose,
  onSwitched,
}: {
  repository: RepositorySummary;
  worktree: WorktreeSummary;
  onClose: () => void;
  onSwitched: (result: {
    worktree: WorktreeSummary;
    conversationState: WorktreeConversationState;
  }) => void;
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [selectedBranch, setSelectedBranch] = useState("");
  const branches = useQuery({
    queryKey: ["repository-branches", repository.id],
    queryFn: () => api.branches(repository.id),
  });
  const occupiedPaths = useMemo(
    () =>
      new Map(
        repository.worktrees.flatMap((candidate) =>
          candidate.path === worktree.path
            ? []
            : [[candidate.branchName, candidate.path] as const],
        ),
      ),
    [repository.worktrees, worktree.path],
  );
  const currentBranch = branchLabel(worktree);
  const candidates = useMemo(
    () => branches.data?.branches ?? [],
    [branches.data?.branches],
  );
  const visibleCandidates = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query
      ? candidates.filter((branch) => branch.toLowerCase().includes(query))
      : candidates;
  }, [candidates, search]);

  useEffect(() => {
    if (
      selectedBranch &&
      candidates.includes(selectedBranch) &&
      !occupiedPaths.has(selectedBranch)
    ) {
      return;
    }
    setSelectedBranch(
      candidates.find(
        (branch) =>
          branch !== currentBranch && !occupiedPaths.has(branch),
      ) ?? "",
    );
  }, [candidates, currentBranch, occupiedPaths, selectedBranch]);

  const mutation = useMutation({
    mutationFn: () =>
      api.switchWorktreeBranch(
        repository.id,
        worktree.path,
        selectedBranch,
      ),
    onSuccess: onSwitched,
  });

  return (
    <Modal title={t("switchBranchTitle")} onClose={onClose}>
      <p className="modal-copy">{t("switchBranchDescription")}</p>
      <div className="merge-row">
        <span>{t("project")}</span>
        <span>{repository.name}</span>
      </div>
      <div className="merge-row">
        <span>{t("switchBranchCurrent")}</span>
        <code>{branchLabel(worktree)}</code>
      </div>
      <label className="field-label" htmlFor="switch-branch-search">
        {t("switchBranchSearch")}
      </label>
      <input
        id="switch-branch-search"
        className="text-field"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t("switchBranchSearch")}
      />
      <div className="branch-switch-list" role="listbox">
        {branches.isLoading ? (
          <div className="workspace-conversation-menu-status">
            <LoaderCircle size={13} className="spin" />
            {t("loadingBranches")}
          </div>
        ) : visibleCandidates.length ? (
          visibleCandidates.map((branch) => {
            const occupiedPath = occupiedPaths.get(branch);
            const selected = selectedBranch === branch;
            const current = branch === currentBranch;
            return (
              <button
                type="button"
                role="option"
                aria-selected={selected}
                className={`branch-switch-option ${
                  selected ? "branch-switch-option-selected" : ""
                }`}
                key={branch}
                disabled={current || Boolean(occupiedPath)}
                onClick={() => setSelectedBranch(branch)}
              >
                <span>
                  <GitBranch size={13} />
                  <strong>{branch}</strong>
                </span>
                {occupiedPath ? (
                  <small>
                    {t("switchBranchCheckedOutAt", {
                      path: occupiedPath,
                    })}
                  </small>
                ) : current ? (
                  <small>{t("switchBranchCurrent")}</small>
                ) : selected ? (
                  <Check size={13} />
                ) : null}
              </button>
            );
          })
        ) : (
          <div className="workspace-conversation-menu-status">
            {t("noBranchesFound")}
          </div>
        )}
      </div>

      {worktree.dirty && (
        <div className="inline-error">
          <AlertCircle size={15} />
          {t("switchBranchDirty")}
        </div>
      )}
      {branches.error && (
        <div className="inline-error">
          <AlertCircle size={15} />
          {branches.error.message}
        </div>
      )}
      {mutation.error && (
        <div className="inline-error">
          <AlertCircle size={15} />
          {mutation.error.message || t("switchBranchError")}
        </div>
      )}

      <div className="modal-actions">
        <button type="button" className="secondary-button" onClick={onClose}>
          {t("cancel")}
        </button>
        <button
          type="button"
          className="primary-button compact"
          disabled={
            worktree.dirty ||
            !selectedBranch ||
            occupiedPaths.has(selectedBranch) ||
            branches.isLoading ||
            mutation.isPending
          }
          onClick={() => mutation.mutate()}
        >
          {mutation.isPending && (
            <LoaderCircle size={13} className="spin" />
          )}
          {mutation.isPending
            ? t("switchBranchSwitching")
            : t("switchBranchAction")}
        </button>
      </div>
    </Modal>
  );
}

function DeleteWorktreeDialog({
  repositoryId,
  repositoryName,
  worktree,
  onClose,
  onDeleted,
}: {
  repositoryId: string;
  repositoryName: string;
  worktree: WorktreeSummary;
  onClose: () => void;
  onDeleted: (result: RemoveWorktreeResult) => void;
}) {
  const { t } = useI18n();
  const [deleteBranch, setDeleteBranch] = useState(true);
  const [force, setForce] = useState(false);
  const mutation = useMutation({
    mutationFn: () =>
      api.removeWorktree(repositoryId, {
        repositoryId,
        worktreePath: worktree.path,
        deleteBranch: worktree.detached ? false : deleteBranch,
        force,
      }),
    onSuccess: onDeleted,
  });
  const blockedByChanges = worktree.dirty && !force;
  const blockedByLock = worktree.locked;

  return (
    <Modal title={t("deleteWorktreeTitle")} onClose={onClose}>
      <p className="modal-copy">{t("deleteWorktreeDescription")}</p>
      <div className="merge-row">
        <span>{t("project")}</span>
        <span>{repositoryName}</span>
      </div>
      <div className="merge-row">
        <span>{t("sourceBranch")}</span>
        <code title={worktree.branchName}>{worktreeLabel(worktree)}</code>
      </div>
      <div className="merge-row">
        <span>{t("worktreePathLabel")}</span>
        <code title={worktree.path}>{worktree.path}</code>
      </div>

      {!worktree.detached && (
        <label className="settings-toggle delete-worktree-option">
          <input
            type="checkbox"
            checked={deleteBranch}
            onChange={(event) => setDeleteBranch(event.target.checked)}
          />
          <span>
            <strong>{t("deleteWorktreeBranch")}</strong>
            <small>{t("deleteWorktreeBranchHint")}</small>
          </span>
        </label>
      )}

      {worktree.dirty && (
        <label className="settings-toggle delete-worktree-option delete-worktree-danger">
          <input
            type="checkbox"
            checked={force}
            onChange={(event) => setForce(event.target.checked)}
          />
          <span>
            <strong>{t("deleteWorktreeForce")}</strong>
            <small>{t("deleteWorktreeForceHint")}</small>
          </span>
        </label>
      )}

      {blockedByLock && (
        <div className="inline-error">
          <AlertCircle size={15} />
          {t("worktreeLockedRemove")}
        </div>
      )}
      {mutation.error && (
        <div className="inline-error">
          <AlertCircle size={15} />
          {mutation.error.message || t("deleteWorktreeError")}
        </div>
      )}

      <div className="modal-actions">
        <button type="button" className="secondary-button" onClick={onClose}>
          {t("cancel")}
        </button>
        <button
          type="button"
          className="danger-button compact"
          disabled={blockedByChanges || blockedByLock || mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          {mutation.isPending && (
            <LoaderCircle size={13} className="spin" />
          )}
          {mutation.isPending
            ? t("deleteWorktreeDeleting")
            : t("deleteWorktreeConfirm")}
        </button>
      </div>
    </Modal>
  );
}

function MergeWorktreeDialog({
  repositoryId,
  repositoryName,
  worktree,
  onClose,
  onConfirm,
}: {
  repositoryId: string;
  repositoryName: string;
  worktree: WorktreeSummary;
  onClose: () => void;
  onConfirm: (targetBranch: string) => void;
}) {
  const { t } = useI18n();
  const [targetBranch, setTargetBranch] = useState("");
  const branches = useQuery({
    queryKey: ["repository-branches", repositoryId],
    queryFn: () => api.branches(repositoryId),
  });
  const candidates =
    branches.data?.branches.filter(
      (branch) => branch !== worktree.branchName,
    ) ?? [];

  useEffect(() => {
    if (targetBranch || !branches.data) return;
    const preferred =
      branches.data.currentBranch &&
      branches.data.currentBranch !== worktree.branchName
        ? branches.data.currentBranch
        : candidates[0];
    if (preferred) setTargetBranch(preferred);
  }, [branches.data, candidates, targetBranch, worktree.branchName]);

  return (
    <Modal
      title={t("mergeWorktreeTitle")}
      onClose={onClose}
      wide={false}
    >
      <p className="modal-copy">{t("mergeDescription")}</p>
      <div className="merge-row">
        <span>{t("sourceBranch")}</span>
        <code title={worktree.branchName}>{worktreeLabel(worktree)}</code>
      </div>
      <div className="merge-row">
        <span>{t("project")}</span>
        <span>{repositoryName}</span>
      </div>
      <label className="field-label" htmlFor="merge-target">
        {t("targetBranch")}
      </label>
      <select
        id="merge-target"
        className="text-field"
        value={targetBranch}
        onChange={(event) => {
          setTargetBranch(event.target.value);
        }}
        disabled={branches.isLoading || candidates.length === 0}
      >
        {candidates.map((branch) => (
          <option key={branch} value={branch}>
            {branch}
          </option>
        ))}
      </select>
      <div className="field-hint">{t("mergeOnlyCommitted")}</div>

      {worktree.detached ? (
        <div className="inline-error">
          <AlertCircle size={15} />
          {t("detachedCannotMerge")}
        </div>
      ) : null}
      {branches.error && (
        <div className="inline-error">
          <AlertCircle size={15} />
          {branches.error.message}
        </div>
      )}

      <div className="modal-actions">
        <button type="button" className="secondary-button" onClick={onClose}>
          {t("cancel")}
        </button>
        <button
          type="button"
          className="primary-button compact"
          disabled={
            Boolean(worktree.detached) ||
            !targetBranch ||
            branches.isLoading
          }
          onClick={() => onConfirm(targetBranch)}
        >
          {t("mergeNow")}
        </button>
      </div>
    </Modal>
  );
}

function Modal({
  title,
  children,
  onClose,
  wide = false,
  panelClassName = "",
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  panelClassName?: string;
}) {
  const { t } = useI18n();
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <div
        className={`modal ${wide ? "modal-wide" : ""} ${panelClassName}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-heading">
          <h2>{title}</h2>
          <button
            className="icon-button"
            onClick={onClose}
            title={t("close")}
            aria-label={t("close")}
          >
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ImportRepositoryDialog({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: () => void;
}) {
  const { t } = useI18n();
  const [path, setPath] = useState("");
  const [directoryPickerOpen, setDirectoryPickerOpen] = useState(false);
  const mutation = useMutation({
    mutationFn: api.importRepository,
    onSuccess: onImported,
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (path.trim()) mutation.mutate(path.trim());
  };

  return (
    <>
      <Modal title={t("addRepositoryTitle")} onClose={onClose}>
        <form onSubmit={submit}>
          <p className="modal-copy">{t("addRepositoryDescription")}</p>
          <label className="field-label" htmlFor="repository-path">
            {t("repositoryPath")}
          </label>
          <div className="path-input-row">
            <input
              id="repository-path"
              autoFocus
              className="text-field"
              value={path}
              onChange={(event) => setPath(event.target.value)}
              placeholder="D:\git\your-project"
            />
            <button
              type="button"
              className="secondary-button folder-picker"
              onClick={() => {
                mutation.reset();
                setDirectoryPickerOpen(true);
              }}
            >
              <FolderSearch size={14} />
              {t("browseDirectory")}
            </button>
          </div>
          {mutation.error && (
            <div className="inline-error">
              <AlertCircle size={15} />
              {mutation.error.message}
            </div>
          )}
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={onClose}>
              {t("cancel")}
            </button>
            <button
              className="primary-button compact"
              disabled={!path.trim() || mutation.isPending}
            >
              {mutation.isPending && <LoaderCircle size={15} className="spin" />}
              {t("addRepository")}
            </button>
          </div>
        </form>
      </Modal>
      {directoryPickerOpen && (
        <DirectoryPickerDialog
          initialPath={path.trim()}
          onClose={() => setDirectoryPickerOpen(false)}
          onSelect={(selectedPath) => {
            setPath(selectedPath);
            setDirectoryPickerOpen(false);
          }}
        />
      )}
    </>
  );
}

function DirectoryPickerDialog({
  initialPath,
  onClose,
  onSelect,
}: {
  initialPath: string;
  onClose: () => void;
  onSelect: (path: string) => void;
}) {
  const { t } = useI18n();
  const [currentPath, setCurrentPath] = useState(initialPath);
  const [showHidden, setShowHidden] = useState(false);
  const roots = useQuery({
    queryKey: ["system-directory-roots"],
    queryFn: api.directoryRoots,
  });
  const listing = useQuery({
    queryKey: ["system-directories", currentPath],
    queryFn: () => api.directories(currentPath || undefined),
    retry: false,
  });

  useEffect(() => {
    if (!currentPath && listing.data?.path) {
      setCurrentPath(listing.data.path);
    }
  }, [currentPath, listing.data?.path]);

  const entries =
    listing.data?.directories.filter(
      (entry) => showHidden || !entry.hidden,
    ) ?? [];
  const selectableRoots =
    roots.data?.filter((root) => root.kind !== "home") ?? [];
  const selectedRoot =
    selectableRoots
      .filter((root) => {
        const rootPath = root.path.replace(/[\\/]+$/, "");
        return (
          currentPath === rootPath ||
          currentPath.startsWith(`${rootPath}${pathSeparator(currentPath)}`)
        );
      })
      .sort((left, right) => right.path.length - left.path.length)[0]?.path ??
    "";

  return (
    <Modal
      title={t("directoryPickerTitle")}
      onClose={onClose}
      panelClassName="directory-picker-modal"
    >
      <p className="modal-copy">{t("directoryPickerDescription")}</p>
      <div className="directory-picker-navigation">
        <button
          type="button"
          className="icon-button directory-parent-button"
          disabled={!listing.data?.parent}
          onClick={() => {
            if (listing.data?.parent) setCurrentPath(listing.data.parent);
          }}
          title={t("parentDirectory")}
          aria-label={t("parentDirectory")}
        >
          <ArrowUp size={15} />
        </button>
        <div className="directory-current-path" title={listing.data?.path}>
          <Folder size={14} />
          <span>{listing.data?.path ?? currentPath}</span>
        </div>
        <select
          className="text-field directory-drive-select"
          value={selectedRoot}
          onChange={(event) => {
            if (event.target.value) setCurrentPath(event.target.value);
          }}
          aria-label={t("directoryRoots")}
          title={t("directoryRoots")}
        >
          <option value="">{t("directoryRoots")}</option>
          {selectableRoots.map((root) => (
            <option key={root.path} value={root.path}>
              {root.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="icon-button"
          onClick={() => void listing.refetch()}
          title={t("refreshDirectories")}
          aria-label={t("refreshDirectories")}
        >
          <RefreshCw
            size={14}
            className={listing.isFetching ? "spin" : undefined}
          />
        </button>
      </div>
      <div className="directory-picker-toolbar">
        <label className="directory-hidden-toggle">
          <input
            type="checkbox"
            checked={showHidden}
            onChange={(event) => setShowHidden(event.target.checked)}
          />
          {t("showHiddenDirectories")}
        </label>
        <span>{t("directoryCount", { count: entries.length })}</span>
      </div>
      <div className="directory-picker-list">
        {listing.isLoading ? (
          <div className="dialog-loading">
            <LoaderCircle size={16} className="spin" />
            {t("loading")}
          </div>
        ) : listing.error ? (
          <div className="inline-error">
            <AlertCircle size={15} />
            {listing.error.message}
          </div>
        ) : entries.length === 0 ? (
          <div className="dialog-empty">{t("noChildDirectories")}</div>
        ) : (
          entries.map((entry) => (
            <button
              type="button"
              className="directory-option"
              key={entry.path}
              onClick={() => setCurrentPath(entry.path)}
              title={entry.path}
            >
              {entry.isGitRepository ? (
                <FolderGit2 size={16} />
              ) : (
                <Folder size={16} />
              )}
              <span>{entry.name}</span>
              {entry.isGitRepository && (
                <span className="git-repository-label">
                  {t("gitRepository")}
                </span>
              )}
            </button>
          ))
        )}
        {listing.data?.truncated && (
          <div className="directory-truncated">
            {t("directoryListTruncated")}
          </div>
        )}
      </div>
      <div className="modal-actions">
        <button type="button" className="secondary-button" onClick={onClose}>
          {t("cancel")}
        </button>
        <button
          type="button"
          className="primary-button compact"
          disabled={!listing.data?.path}
          onClick={() => {
            if (listing.data?.path) onSelect(listing.data.path);
          }}
        >
          {t("chooseCurrentDirectory")}
        </button>
      </div>
    </Modal>
  );
}

function pathSeparator(value: string) {
  return value.includes("\\") ? "\\" : "/";
}

function generatedFeatureBranch(name: string, suffix: string) {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 42)
    .replace(/-+$/g, "");
  return slug ? `feature/${slug}-${suffix}` : `feature/${suffix}`;
}

function CreateFeatureDialog({
  repository,
  onClose,
  onCreated,
}: {
  repository: RepositorySummary;
  onClose: () => void;
  onCreated: (worktree: WorktreeSummary) => void;
}) {
  const { t } = useI18n();
  const [featureName, setFeatureName] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [branch, setBranch] = useState("");
  const [baseRef, setBaseRef] = useState("");
  const [targetPath, setTargetPath] = useState("");
  const generatedSuffix = useRef(
    Date.now().toString(36).slice(-6),
  ).current;
  const generatedBranch = useMemo(
    () => generatedFeatureBranch(featureName, generatedSuffix),
    [featureName, generatedSuffix],
  );
  const resolvedBranch = branch.trim() || generatedBranch;
  const generatedPath = defaultWorktreePath(repository, resolvedBranch);
  const resolvedPath = targetPath.trim() || generatedPath;
  const branches = useQuery({
    queryKey: ["repository-branches", repository.id],
    queryFn: () => api.branches(repository.id),
  });
  const mutation = useMutation({
    mutationFn: api.createWorktree,
    onSuccess: (result) => {
      const normalizedPath = (value: string) =>
        value.replace(/\\/g, "/").toLowerCase();
      const created = result.worktrees.find(
        (worktree) =>
          normalizedPath(worktree.path) === normalizedPath(resolvedPath),
      );
      if (created) onCreated(created);
    },
  });

  useEffect(() => {
    if (baseRef || !branches.data) return;
    const preferred =
      branches.data.currentBranch ?? branches.data.branches[0] ?? "";
    setBaseRef(preferred);
  }, [baseRef, branches.data]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    mutation.mutate({
      repositoryId: repository.id,
      path: resolvedPath,
      branch: resolvedBranch,
      baseRef,
      displayName: featureName.trim(),
    });
  };

  return (
    <Modal title={t("createFeatureTitle")} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="modal-copy">{t("createFeatureDescription")}</p>
        <label className="field-label" htmlFor="feature-name">
          {t("featureName")}
        </label>
        <input
          id="feature-name"
          autoFocus
          className="text-field"
          value={featureName}
          onChange={(event) => setFeatureName(event.target.value)}
          placeholder={t("featureNamePlaceholder")}
          maxLength={120}
        />
        <div className="field-hint">{t("featureNameHint")}</div>

        <div className="feature-base-row">
          <span>{t("startingVersion")}</span>
          <strong>
            {baseRef ||
              (branches.isLoading
                ? t("loadingBranches")
                : t("currentVersion"))}
          </strong>
          <button
            type="button"
            className="feature-advanced-toggle"
            onClick={() => setAdvancedOpen((current) => !current)}
            aria-expanded={advancedOpen}
          >
            {t("changeSettings")}
            <ChevronDown
              size={13}
              className={advancedOpen ? "summary-chevron-open" : undefined}
            />
          </button>
        </div>
        {branches.error && (
          <div className="inline-error">
            <AlertCircle size={15} />
            {branches.error.message}
          </div>
        )}

        {advancedOpen && (
          <div className="feature-advanced-settings">
            <label className="field-label" htmlFor="base-branch">
              {t("startingVersion")}
            </label>
            <select
              id="base-branch"
              className="text-field"
              value={baseRef}
              onChange={(event) => setBaseRef(event.target.value)}
              disabled={branches.isLoading || !branches.data?.branches.length}
            >
              {!baseRef && (
                <option value="">
                  {branches.isLoading
                    ? t("loadingBranches")
                    : t("startingVersion")}
                </option>
              )}
              {branches.data?.branches.map((branchName) => (
                <option key={branchName} value={branchName}>
                  {branchName}
                  {branchName === branches.data.currentBranch
                    ? ` (${t("currentVersion")})`
                    : ""}
                </option>
              ))}
            </select>

            <label className="field-label" htmlFor="branch-name">
              {t("internalIdentifier")}
            </label>
            <input
              id="branch-name"
              className="text-field"
              value={branch}
              onChange={(event) => setBranch(event.target.value)}
              placeholder={generatedBranch}
            />

            <label className="field-label" htmlFor="target-path">
              {t("saveLocation")}
            </label>
            <input
              id="target-path"
              className="text-field"
              value={targetPath}
              onChange={(event) => setTargetPath(event.target.value)}
              placeholder={generatedPath}
            />
            <div className="feature-technical-preview" title={resolvedPath}>
              {t("technicalInfo")}: {resolvedBranch}
            </div>
          </div>
        )}
        {mutation.error && (
          <div className="inline-error" title={mutation.error.message}>
            <AlertCircle size={15} />
            {t("featureCreateError")}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={onClose}>
            {t("cancel")}
          </button>
          <button
            className="primary-button compact"
            disabled={
              !baseRef ||
              !featureName.trim() ||
              branches.isLoading ||
              mutation.isPending
            }
          >
            {mutation.isPending && <LoaderCircle size={15} className="spin" />}
            {t("createAndStart")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
