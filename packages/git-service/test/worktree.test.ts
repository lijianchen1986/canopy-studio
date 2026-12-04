import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { execa } from "execa";
import {
  createWorktree,
  getGitChanges,
  getGitDiff,
  inspectRepository,
  listLocalBranches,
  mergeWorktree,
  parseWorktreeList,
  pullWorktree,
  removeWorktree,
  switchWorktreeBranch,
} from "../src/index";

const temporaryDirectories: string[] = [];

async function createRepository() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "canopy-studio-git-"));
  temporaryDirectories.push(root);
  await execa("git", ["-C", root, "init", "--quiet"]);
  await execa("git", [
    "-C",
    root,
    "-c",
    "user.name=Canopy Studio",
    "-c",
    "user.email=canopy-studio@example.invalid",
    "commit",
    "--allow-empty",
    "-m",
    "init",
    "--quiet",
  ]);
  return root;
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe("git worktree service", () => {
  it("parses porcelain records terminated by NUL bytes", () => {
    const parsed = parseWorktreeList(
      "worktree C:/repo\0HEAD abc\0branch refs/heads/main\0\0" +
        "worktree C:/repo-wt\0HEAD def\0detached\0\0",
    );
    expect(parsed).toHaveLength(2);
    expect(parsed[1]).toMatchObject({
      path: "C:/repo-wt",
      head: "def",
      detached: true,
    });
  });

  it("finds the primary checkout and linked worktrees", async () => {
    const root = await createRepository();
    const linked = `${root}-feature`;
    await execa("git", [
      "-C",
      root,
      "worktree",
      "add",
      "--detach",
      linked,
      "HEAD",
    ]);

    const repository = await inspectRepository(root);
    expect(repository.rootPath).toBe(path.resolve(root));
    expect(repository.worktrees).toHaveLength(2);
    expect(repository.worktrees.some((worktree) => worktree.primary)).toBe(true);
    expect(
      repository.worktrees.some(
        (worktree) => path.resolve(worktree.path) === path.resolve(linked),
      ),
    ).toBe(true);
  });

  it("creates a worktree on a new branch", async () => {
    const root = await createRepository();
    const linked = `${root}-created`;
    const worktrees = await createWorktree({
      repositoryPath: root,
      path: linked,
      branch: "feature/canopy-studio",
      baseRef: "HEAD",
    });

    expect(worktrees).toHaveLength(2);
    expect(worktrees.some((worktree) => worktree.branchName === "feature/canopy-studio")).toBe(
      true,
    );
  });

  it("lists local branches and the current branch", async () => {
    const root = await createRepository();
    await execa("git", ["-C", root, "branch", "feature/list"]);
    const result = await listLocalBranches(root);
    expect(result.currentBranch).toBe("master");
    expect(result.branches).toEqual(
      expect.arrayContaining(["master", "feature/list"]),
    );
  });

  it("reports changed files and their unstaged diff", async () => {
    const root = await createRepository();
    const filePath = path.join(root, "notes.txt");
    await fs.writeFile(filePath, "before\n", "utf8");
    await execa("git", ["-C", root, "add", "notes.txt"]);
    await execa("git", [
      "-C",
      root,
      "-c",
      "user.name=Canopy Studio",
      "-c",
      "user.email=canopy-studio@example.invalid",
      "commit",
      "-m",
      "add notes",
      "--quiet",
    ]);
    await fs.writeFile(filePath, "after\n", "utf8");
    await fs.writeFile(path.join(root, "new.txt"), "new\n", "utf8");

    const changes = await getGitChanges(root);
    expect(changes.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "notes.txt", worktreeStatus: "M" }),
        expect.objectContaining({ path: "new.txt", untracked: true }),
      ]),
    );
    const diff = await getGitDiff({
      worktreePath: root,
      filePath: "notes.txt",
      scope: "unstaged",
    });
    expect(diff).toContain("-before");
    expect(diff).toContain("+after");
  });

  it("merges a source worktree branch into a target branch", async () => {
    const root = await createRepository();
    const featurePath = `${root}-feature`;
    await createWorktree({
      repositoryPath: root,
      path: featurePath,
      branch: "feature/merge",
      baseRef: "HEAD",
    });
    await fs.writeFile(path.join(featurePath, "feature.txt"), "merged\n", "utf8");
    await execa("git", ["-C", featurePath, "add", "feature.txt"]);
    await execa("git", [
      "-C",
      featurePath,
      "-c",
      "user.name=Canopy Studio",
      "-c",
      "user.email=canopy-studio@example.invalid",
      "commit",
      "-m",
      "feature",
      "--quiet",
    ]);

    const result = await mergeWorktree({
      repositoryPath: root,
      sourceWorktreePath: featurePath,
      targetBranch: "master",
    });
    expect(result.sourceBranch).toBe("feature/merge");
    expect(result.targetBranch).toBe("master");
    expect(result.alreadyUpToDate).toBe(false);
    const mergedContent = await fs.readFile(
      path.join(root, "feature.txt"),
      "utf8",
    );
    expect(mergedContent.replace(/\r\n/g, "\n")).toBe("merged\n");
  });

  it("pulls fast-forward changes from the upstream branch", async () => {
    const root = await createRepository();
    const remote = `${root}-remote.git`;
    const clone = `${root}-clone`;
    temporaryDirectories.push(remote, clone);
    await execa("git", ["init", "--bare", "--quiet", remote]);
    await execa("git", ["-C", root, "remote", "add", "origin", remote]);
    const { stdout: branchOutput } = await execa("git", [
      "-C",
      root,
      "branch",
      "--show-current",
    ]);
    const branch = branchOutput.trim();
    await execa("git", ["-C", root, "push", "-u", "origin", branch]);
    await execa("git", ["clone", "--quiet", remote, clone]);
    await fs.writeFile(path.join(clone, "upstream.txt"), "pulled\n", "utf8");
    await execa("git", ["-C", clone, "add", "upstream.txt"]);
    await execa("git", [
      "-C",
      clone,
      "-c",
      "user.name=Canopy Studio",
      "-c",
      "user.email=canopy-studio@example.invalid",
      "commit",
      "-m",
      "upstream change",
      "--quiet",
    ]);
    await execa("git", ["-C", clone, "push", "--quiet"]);

    const result = await pullWorktree(root);

    expect(result).toMatchObject({
      branch,
      upstream: `origin/${branch}`,
      alreadyUpToDate: false,
    });
    const pulledContent = await fs.readFile(
      path.join(root, "upstream.txt"),
      "utf8",
    );
    expect(pulledContent.replace(/\r\n/g, "\n")).toBe("pulled\n");
  });

  it("blocks pulling when the worktree has uncommitted changes", async () => {
    const root = await createRepository();
    await fs.writeFile(path.join(root, "dirty.txt"), "dirty\n", "utf8");

    await expect(pullWorktree(root)).rejects.toThrow("请先提交或清理");
  });

  it("removes a merged worktree and deletes its local branch", async () => {
    const root = await createRepository();
    const featurePath = `${root}-remove-merged`;
    await createWorktree({
      repositoryPath: root,
      path: featurePath,
      branch: "feature/remove-merged",
      baseRef: "HEAD",
    });

    const result = await removeWorktree({
      repositoryPath: root,
      worktreePath: featurePath,
      deleteBranch: true,
    });

    expect(result).toMatchObject({
      branchName: "feature/remove-merged",
      branchDeleted: true,
    });
    await expect(fs.access(featurePath)).rejects.toThrow();
    const branches = await listLocalBranches(root);
    expect(branches.branches).not.toContain("feature/remove-merged");
  });

  it("blocks branch deletion when the worktree has unmerged commits", async () => {
    const root = await createRepository();
    const featurePath = `${root}-remove-unmerged`;
    await createWorktree({
      repositoryPath: root,
      path: featurePath,
      branch: "feature/remove-unmerged",
      baseRef: "HEAD",
    });
    await fs.writeFile(path.join(featurePath, "pending.txt"), "pending\n", "utf8");
    await execa("git", ["-C", featurePath, "add", "pending.txt"]);
    await execa("git", [
      "-C",
      featurePath,
      "-c",
      "user.name=Canopy Studio",
      "-c",
      "user.email=canopy-studio@example.invalid",
      "commit",
      "-m",
      "pending",
      "--quiet",
    ]);

    await expect(
      removeWorktree({
        repositoryPath: root,
        worktreePath: featurePath,
        deleteBranch: true,
      }),
    ).rejects.toThrow("还有未合并");
    await expect(fs.access(featurePath)).resolves.toBeUndefined();
  });

  it("requires force to remove a dirty worktree", async () => {
    const root = await createRepository();
    const featurePath = `${root}-remove-dirty`;
    await createWorktree({
      repositoryPath: root,
      path: featurePath,
      branch: "feature/remove-dirty",
      baseRef: "HEAD",
    });
    await fs.writeFile(path.join(featurePath, "untracked.txt"), "dirty\n", "utf8");

    await expect(
      removeWorktree({
        repositoryPath: root,
        worktreePath: featurePath,
        deleteBranch: true,
      }),
    ).rejects.toThrow("未提交");

    await expect(
      removeWorktree({
        repositoryPath: root,
        worktreePath: featurePath,
        deleteBranch: true,
        force: true,
      }),
    ).resolves.toMatchObject({ branchDeleted: true });
    await expect(fs.access(featurePath)).rejects.toThrow();
  });

  it("switches the primary worktree to another clean local branch", async () => {
    const root = await createRepository();
    await execa("git", ["-C", root, "branch", "feature/switch"]);

    const switched = await switchWorktreeBranch({
      repositoryPath: root,
      worktreePath: root,
      branch: "feature/switch",
    });

    expect(switched.branchName).toBe("feature/switch");
    const branches = await listLocalBranches(root);
    expect(branches.currentBranch).toBe("feature/switch");
  });

  it("blocks branch switching when the primary worktree is dirty or the branch is occupied", async () => {
    const root = await createRepository();
    await execa("git", ["-C", root, "branch", "feature/switch-clean"]);
    await execa("git", ["-C", root, "branch", "feature/occupied"]);
    await createWorktree({
      repositoryPath: root,
      path: `${root}-occupied`,
      branch: "feature/worktree-occupied",
      baseRef: "feature/occupied",
    });
    await fs.writeFile(path.join(root, "dirty.txt"), "dirty\n", "utf8");

    await expect(
      switchWorktreeBranch({
        repositoryPath: root,
        worktreePath: root,
        branch: "feature/switch-clean",
      }),
    ).rejects.toThrow("未提交");

    await fs.rm(path.join(root, "dirty.txt"));
    await execa("git", [
      "-C",
      root,
      "worktree",
      "remove",
      `${root}-occupied`,
    ]);
    await execa("git", [
      "-C",
      root,
      "worktree",
      "add",
      `${root}-occupied-again`,
      "feature/occupied",
    ]);

    await expect(
      switchWorktreeBranch({
        repositoryPath: root,
        worktreePath: root,
        branch: "feature/occupied",
      }),
    ).rejects.toThrow("已在工作区");
  });
});
