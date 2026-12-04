import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it } from "vitest";
import { CanopyStudioStore } from "../src";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe("CanopyStudioStore", () => {
  it("stores only Canopy Studio workspace metadata", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "canopy-studio-store-"));
    directories.push(directory);
    const store = new CanopyStudioStore(directory);
    const repository = store.saveRepository({
      name: "demo",
      rootPath: directory,
      commonDir: path.join(directory, ".git"),
    });
    store.saveWorktreePreference({
      worktreePath: directory,
      displayName: "Demo feature",
      lastThreadId: "thread-1",
      launchProfile: "standard",
      model: "gpt-test",
      sandbox: "workspace-write",
      approvalPolicy: "on-request",
    });
    store.setSetting("activeWorktree", directory);

    expect(store.listRepositories()).toHaveLength(1);
    expect(repository.name).toBe("demo");
    expect(store.getWorktreePreference(directory)?.lastThreadId).toBe(
      "thread-1",
    );
    expect(store.getWorktreePreference(directory)?.displayName).toBe(
      "Demo feature",
    );
    store.deleteWorktreePreference(directory);
    expect(store.getWorktreePreference(directory)).toBeNull();
    expect(store.getSetting("activeWorktree")).toBe(directory);
    store.close();
  });

  it("archives the old transcript tables during migration", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "canopy-studio-migrate-"));
    directories.push(directory);
    const require = createRequire(import.meta.url);
    const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");
    const legacy = new DatabaseSync(path.join(directory, "canopy-studio.db"));
    legacy.exec(`
      CREATE TABLE conversations (id TEXT PRIMARY KEY);
      CREATE TABLE events (seq INTEGER PRIMARY KEY);
    `);
    legacy.close();

    const store = new CanopyStudioStore(directory);
    store.close();

    const migrated = new DatabaseSync(path.join(directory, "canopy-studio.db"), {
      readOnly: true,
    });
    const names = migrated
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      )
      .all()
      .map((row) => (row as { name: string }).name);
    expect(names).toContain("legacy_conversations_v0");
    expect(names).toContain("legacy_events_v0");
    expect(names).not.toContain("conversations");
    expect(names).not.toContain("events");
    migrated.close();
  });

  it("adds feature names to existing worktree preferences", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "canopy-studio-store-"));
    directories.push(directory);
    const require = createRequire(import.meta.url);
    const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");
    const legacy = new DatabaseSync(path.join(directory, "canopy-studio.db"));
    legacy.exec(`
      CREATE TABLE worktree_preferences (
        worktree_path TEXT PRIMARY KEY,
        last_thread_id TEXT,
        launch_profile TEXT,
        model TEXT,
        sandbox TEXT,
        approval_policy TEXT,
        updated_at TEXT NOT NULL
      );
      PRAGMA user_version = 1;
    `);
    legacy.close();

    const store = new CanopyStudioStore(directory);
    store.saveWorktreePreference({
      worktreePath: directory,
      displayName: "Parallel feature",
      lastThreadId: null,
      launchProfile: null,
      model: null,
      sandbox: null,
      approvalPolicy: null,
    });

    expect(store.getWorktreePreference(directory)?.displayName).toBe(
      "Parallel feature",
    );
    store.close();
  });

  it("stores conversation read markers", async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "canopy-studio-read-"),
    );
    directories.push(directory);
    const store = new CanopyStudioStore(directory);

    expect(store.getConversationReadState("thread-1")).toBeNull();
    const readAt = "2026-12-04T06:00:00.000Z";
    store.markConversationRead("thread-1", readAt);

    expect(store.getConversationReadState("thread-1")).toMatchObject({
      conversationId: "thread-1",
      lastReadAt: readAt,
    });
    store.close();
  });
});
