import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";
import type {
  GitChangesSummary,
  GitDiffScope,
  GitPullResult,
  GitStatusFile,
  MergeWorktreeResult,
  RemoveWorktreeResult,
  WorktreeSummary,
} from "@canopy-studio/contracts";

export interface RepositoryInspection {
  name: string;
  rootPath: string;
  commonDir: string;
  worktrees: WorktreeSummary[];
}

interface ParsedWorktree {
  path: string;
  head: string;
  branch: string | null;
  detached: boolean;
  bare: boolean;
  locked: boolean;
  prunable: boolean;
}

async function git(cwd: string, args: string[]) {
  return execa("git", ["-C", cwd, ...args], {
    cwd,
    shell: false,
    windowsHide: true,
  });
}

export function parseWorktreeList(output: string): ParsedWorktree[] {
  const entries: ParsedWorktree[] = [];
  const tokens = output.split("\0");
  let current: Partial<ParsedWorktree> | null = null;

  const finish = () => {
    if (current?.path && current.head) {
      entries.push({
        path: current.path,
        head: current.head,
        branch: current.branch ?? null,
        detached: current.detached ?? false,
        bare: current.bare ?? false,
        locked: current.locked ?? false,
        prunable: current.prunable ?? false,
      });
    }
    current = null;
  };

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token) {
      finish();
      continue;
    }

    current ??= {};
    const separator = token.indexOf(" ");
    const key = separator === -1 ? token : token.slice(0, separator);
    const value = separator === -1 ? "" : token.slice(separator + 1);
    if (key === "worktree") current.path = value;
    if (key === "HEAD") current.head = value;
    if (key === "branch") current.branch = value;
    if (key === "detached") current.detached = true;
    if (key === "bare") current.bare = true;
    if (key === "locked") {
      current.locked = true;
    }
    if (key === "prunable") {
      current.prunable = true;
    }
  }

  finish();
  return entries;
}

async function readDirty(worktreePath: string): Promise<boolean> {
  try {
    const { stdout } = await git(worktreePath, [
      "status",
      "--porcelain=v2",
      "--branch",
      "-z",
    ]);
    return stdout
      .split("\0")
      .some((token) => token.length > 0 && !token.startsWith("#"));
  } catch {
    return false;
  }
}

export async function listWorktrees(
  repositoryPath: string,
): Promise<WorktreeSummary[]> {
  const { stdout } = await git(repositoryPath, [
    "worktree",
    "list",
    "--porcelain",
    "-z",
  ]);
  const parsed = parseWorktreeList(stdout);

  return Promise.all(
    parsed.map(async (entry, index) => {
      const branchName = entry.branch
        ? entry.branch.replace(/^refs\/heads\//, "")
        : "HEAD";
      return {
        ...entry,
        path: path.normalize(entry.path),
        branchName,
        primary: index === 0,
        dirty: await readDirty(entry.path),
      };
    }),
  );
}

export async function inspectRepository(
  inputPath: string,
): Promise<RepositoryInspection> {
  const absolutePath = path.resolve(inputPath);
  await fs.access(absolutePath);

  const [{ stdout: topLevel }, { stdout: commonDir }] = await Promise.all([
    git(absolutePath, ["rev-parse", "--show-toplevel"]),
    git(absolutePath, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
  ]);

  const worktrees = await listWorktrees(topLevel.trim());
  const primary = worktrees.find((worktree) => worktree.primary);
  if (!primary) {
    throw new Error("Git did not return a primary worktree.");
  }

  return {
    name: path.basename(primary.path),
    rootPath: primary.path,
    commonDir: path.resolve(commonDir.trim()),
    worktrees,
  };
}

export async function createWorktree(input: {
  repositoryPath: string;
  path: string;
  branch: string;
  baseRef: string;
}): Promise<WorktreeSummary[]> {
  const targetPath = path.resolve(input.path);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await git(input.repositoryPath, [
    "worktree",
    "add",
    "-b",
    input.branch,
    targetPath,
    input.baseRef,
  ]);
  return listWorktrees(input.repositoryPath);
}

async function isBranchMerged(
  repositoryPath: string,
  branchName: string,
  targetBranch: string,
): Promise<boolean> {
  const result = await execa(
    "git",
    [
      "-C",
      repositoryPath,
      "merge-base",
      "--is-ancestor",
      branchName,
      targetBranch,
    ],
    {
      cwd: repositoryPath,
      shell: false,
      windowsHide: true,
      reject: false,
    },
  );
  if (result.exitCode === 0) return true;
  if (result.exitCode === 1) return false;
  throw new Error(
    result.stderr.trim() || "Unable to verify whether the branch is merged.",
  );
}

export async function removeWorktree(input: {
  repositoryPath: string;
  worktreePath: string;
  deleteBranch?: boolean;
  force?: boolean;
}): Promise<RemoveWorktreeResult> {
  const worktreePath = path.resolve(input.worktreePath);
  const worktrees = await listWorktrees(input.repositoryPath);
  const worktree = worktrees.find(
    (candidate) => path.resolve(candidate.path) === worktreePath,
  );
  if (!worktree) {
    throw new Error("Worktree not found.");
  }
  if (worktree.primary) {
    throw new Error("主工作区不能删除。");
  }
  if (worktree.locked) {
    throw new Error("工作区已锁定，请先在 Git 中解锁。");
  }
  if (worktree.dirty && !input.force) {
    throw new Error("工作区有未提交的修改，请先提交或检查强制删除选项。");
  }

  const branchName = worktree.detached ? null : worktree.branchName;
  const primaryWorktree = worktrees.find((candidate) => candidate.primary);
  const deleteBranch = input.deleteBranch !== false && Boolean(branchName);
  if (deleteBranch && branchName && primaryWorktree) {
    const anotherWorktree = worktrees.find(
      (candidate) =>
        candidate !== worktree && candidate.branchName === branchName,
    );
    if (anotherWorktree) {
      throw new Error("该分支正被另一个工作区检出，不能删除。");
    }
    const merged = await isBranchMerged(
      input.repositoryPath,
      branchName,
      primaryWorktree.branchName,
    );
    if (!merged) {
      throw new Error(
        `分支 ${branchName} 还有未合并到 ${primaryWorktree.branchName} 的提交。请先合并，或取消“同时删除分支”后只删除工作区。`,
      );
    }
  }

  await git(input.repositoryPath, [
    "worktree",
    "remove",
    ...(input.force ? ["--force"] : []),
    worktreePath,
  ]);

  let branchDeleted = false;
  if (deleteBranch && branchName) {
    await git(input.repositoryPath, ["branch", "-d", branchName]);
    branchDeleted = true;
  }

  return {
    worktreePath,
    branchName,
    branchDeleted,
  };
}

export async function switchWorktreeBranch(input: {
  repositoryPath: string;
  worktreePath: string;
  branch: string;
}): Promise<WorktreeSummary> {
  const worktreePath = path.resolve(input.worktreePath);
  const worktrees = await listWorktrees(input.repositoryPath);
  const worktree = worktrees.find(
    (candidate) => path.resolve(candidate.path) === worktreePath,
  );
  if (!worktree) {
    throw new Error("Worktree not found.");
  }
  if (!worktree.primary) {
    throw new Error("只有主工作区可以切换分支。");
  }
  if (worktree.dirty) {
    throw new Error("主工作区有未提交的修改，请先提交、暂存或清理。");
  }
  if (!worktree.detached && worktree.branchName === input.branch) {
    return worktree;
  }
  const occupied = worktrees.find(
    (candidate) =>
      path.resolve(candidate.path) !== worktreePath &&
      candidate.branchName === input.branch,
  );
  if (occupied) {
    throw new Error(`该分支已在工作区 ${occupied.path} 中检出。`);
  }
  await git(input.repositoryPath, [
    "show-ref",
    "--verify",
    "--quiet",
    `refs/heads/${input.branch}`,
  ]);
  await git(worktreePath, ["switch", input.branch]);
  const updated = (await listWorktrees(input.repositoryPath)).find(
    (candidate) => path.resolve(candidate.path) === worktreePath,
  );
  if (!updated) {
    throw new Error("Unable to reload the switched worktree.");
  }
  return updated;
}

export async function listLocalBranches(
  repositoryPath: string,
): Promise<{ currentBranch: string | null; branches: string[] }> {
  const [{ stdout: branchOutput }, current] = await Promise.all([
    git(repositoryPath, [
      "for-each-ref",
      "--sort=-committerdate",
      "--format=%(refname:short)",
      "refs/heads",
    ]),
    git(repositoryPath, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(
      () => ({ stdout: "" }),
    ),
  ]);

  return {
    currentBranch: current.stdout.trim() || null,
    branches: branchOutput
      .split(/\r?\n/)
      .map((branch) => branch.trim())
      .filter(Boolean),
  };
}

function statusFileFromXY(
  indexStatus: string,
  worktreeStatus: string,
  filePath: string,
  renamedFrom?: string,
): GitStatusFile {
  return {
    path: filePath,
    indexStatus,
    worktreeStatus,
    staged: indexStatus !== "." && indexStatus !== "?",
    untracked: indexStatus === "?",
    ...(renamedFrom ? { renamedFrom } : {}),
  };
}

export function parseGitStatus(output: string): GitChangesSummary {
  let branch: string | null = null;
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;
  const files: GitStatusFile[] = [];
  const tokens = output.split("\0");

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token) continue;
    if (token.startsWith("# branch.head ")) {
      const value = token.slice("# branch.head ".length);
      branch = value === "(detached)" ? null : value;
      continue;
    }
    if (token.startsWith("# branch.upstream ")) {
      upstream = token.slice("# branch.upstream ".length);
      continue;
    }
    if (token.startsWith("# branch.ab ")) {
      const match = token.match(/\+(\d+)\s+-(\d+)/);
      if (match) {
        ahead = Number(match[1]);
        behind = Number(match[2]);
      }
      continue;
    }
    if (token.startsWith("? ")) {
      files.push(statusFileFromXY("?", "?", token.slice(2)));
      continue;
    }
    if (token.startsWith("1 ")) {
      const parts = token.split(" ");
      const xy = parts[1] ?? "..";
      files.push(
        statusFileFromXY(
          xy[0] ?? ".",
          xy[1] ?? ".",
          parts.slice(8).join(" "),
        ),
      );
      continue;
    }
    if (token.startsWith("2 ")) {
      const parts = token.split(" ");
      const xy = parts[1] ?? "..";
      const filePath = parts.slice(9).join(" ");
      const renamedFrom = tokens[index + 1] || undefined;
      if (renamedFrom) index += 1;
      files.push(
        statusFileFromXY(
          xy[0] ?? ".",
          xy[1] ?? ".",
          filePath,
          renamedFrom,
        ),
      );
      continue;
    }
    if (token.startsWith("u ")) {
      const parts = token.split(" ");
      const xy = parts[1] ?? "UU";
      files.push(
        statusFileFromXY(
          xy[0] ?? "U",
          xy[1] ?? "U",
          parts.slice(10).join(" "),
        ),
      );
    }
  }

  return { branch, upstream, ahead, behind, files };
}

export async function getGitChanges(
  worktreePath: string,
): Promise<GitChangesSummary> {
  const { stdout } = await git(worktreePath, [
    "status",
    "--porcelain=v2",
    "--branch",
    "-z",
  ]);
  return parseGitStatus(stdout);
}

export async function pullWorktree(
  worktreePath: string,
): Promise<GitPullResult> {
  const changes = await getGitChanges(worktreePath);
  if (changes.files.length > 0) {
    throw new Error("拉取前请先提交或清理当前修改。");
  }
  if (!changes.branch) {
    throw new Error("Detached HEAD 工作树不能拉取。");
  }
  if (!changes.upstream) {
    throw new Error("当前分支没有配置上游分支。");
  }

  const { stdout: headBefore } = await git(worktreePath, [
    "rev-parse",
    "HEAD",
  ]);
  const result = await execa(
    "git",
    ["-C", worktreePath, "pull", "--ff-only"],
    {
      cwd: worktreePath,
      shell: false,
      windowsHide: true,
      reject: false,
      timeout: 120_000,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0",
      },
    },
  );
  const output = [result.stdout, result.stderr].filter(Boolean).join("\n");
  if (result.exitCode !== 0) {
    throw new Error(output || "Unable to pull from the upstream branch.");
  }
  const { stdout: headAfter } = await git(worktreePath, [
    "rev-parse",
    "HEAD",
  ]);

  return {
    branch: changes.branch,
    upstream: changes.upstream,
    alreadyUpToDate: headBefore.trim() === headAfter.trim(),
    output,
  };
}

async function resolveWorktreeFile(
  worktreePath: string,
  filePath: string,
): Promise<{ root: string; absolutePath: string; relativePath: string }> {
  const root = await fs.realpath(worktreePath);
  const absolutePath = path.resolve(root, filePath);
  const relativePath = path.relative(root, absolutePath);
  if (
    relativePath.startsWith("..") ||
    path.isAbsolute(relativePath)
  ) {
    throw new Error("File path is outside the selected worktree.");
  }
  return {
    root,
    absolutePath,
    relativePath: relativePath.split(path.sep).join("/"),
  };
}

export async function getGitDiff(input: {
  worktreePath: string;
  filePath: string;
  scope: GitDiffScope;
}): Promise<string> {
  const { absolutePath, relativePath } = await resolveWorktreeFile(
    input.worktreePath,
    input.filePath,
  );
  if (input.scope === "untracked") {
    const stat = await fs.stat(absolutePath);
    if (!stat.isFile()) return "";
    if (stat.size > 1_000_000) return "[File is too large to preview.]";
    const buffer = await fs.readFile(absolutePath);
    if (buffer.includes(0)) return "[Binary file]";
    const text = buffer.toString("utf8");
    return [
      `--- /dev/null`,
      `+++ b/${relativePath}`,
      ...text.split(/\r?\n/).map((line) => `+${line}`),
    ].join("\n");
  }

  const args =
    input.scope === "staged"
      ? ["diff", "--cached", "--no-color", "--no-ext-diff", "--", relativePath]
      : ["diff", "--no-color", "--no-ext-diff", "--", relativePath];
  const { stdout } = await git(input.worktreePath, args);
  return stdout.slice(0, 1_500_000);
}

async function assertCleanWorktree(worktreePath: string, label: string) {
  const changes = await getGitChanges(worktreePath);
  if (changes.files.length > 0) {
    throw new Error(`${label}有未提交的修改，请先提交或清理后再合并。`);
  }
}

export async function mergeWorktree(input: {
  repositoryPath: string;
  sourceWorktreePath: string;
  targetBranch: string;
}): Promise<MergeWorktreeResult> {
  const sourcePath = path.resolve(input.sourceWorktreePath);
  const { stdout: sourceBranchOutput } = await git(sourcePath, [
    "rev-parse",
    "--abbrev-ref",
    "HEAD",
  ]);
  const sourceBranch = sourceBranchOutput.trim();
  if (!sourceBranch || sourceBranch === "HEAD") {
    throw new Error("Detached HEAD 工作树不能直接合并。");
  }
  if (sourceBranch === input.targetBranch) {
    throw new Error("源分支和目标分支不能相同。");
  }
  await git(input.repositoryPath, [
    "show-ref",
    "--verify",
    "--quiet",
    `refs/heads/${input.targetBranch}`,
  ]);

  const worktrees = await listWorktrees(input.repositoryPath);
  const sourceWorktree = worktrees.find(
    (worktree) => path.resolve(worktree.path) === sourcePath,
  );
  if (!sourceWorktree) {
    throw new Error("源工作树不属于当前仓库。");
  }
  const targetWorktree = worktrees.find(
    (worktree) => worktree.branchName === input.targetBranch,
  );

  await assertCleanWorktree(sourcePath, "源工作树");
  if (targetWorktree) {
    await assertCleanWorktree(targetWorktree.path, `目标分支 ${input.targetBranch}`);
  }

  let mergePath = targetWorktree?.path;
  let temporaryRoot: string | null = null;
  if (!mergePath) {
    temporaryRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "canopy-studio-merge-"),
    );
    mergePath = path.join(temporaryRoot, "worktree");
    await git(input.repositoryPath, [
      "worktree",
      "add",
      mergePath,
      input.targetBranch,
    ]);
  }

  try {
    try {
      const result = await git(mergePath, [
        "merge",
        "--no-edit",
        sourceBranch,
      ]);
      const output = [result.stdout, result.stderr].filter(Boolean).join("\n");
      return {
        sourceBranch,
        targetBranch: input.targetBranch,
        targetWorktreePath: mergePath,
        alreadyUpToDate: /Already up to date/i.test(output),
        output,
      };
    } catch (error) {
      const conflictResult = await git(mergePath, ["status", "--short"]).catch(
        () => ({ stdout: "" }),
      );
      await git(mergePath, ["merge", "--abort"]).catch(() => undefined);
      throw new Error(
        `合并失败，已自动取消合并。${
          conflictResult.stdout.trim()
            ? `\n${conflictResult.stdout.trim()}`
            : ""
        }`,
      );
    }
  } finally {
    if (temporaryRoot && mergePath) {
      await git(input.repositoryPath, [
        "worktree",
        "remove",
        mergePath,
      ]).catch(() => undefined);
      await fs.rm(temporaryRoot, { recursive: true, force: true });
    }
  }
}
