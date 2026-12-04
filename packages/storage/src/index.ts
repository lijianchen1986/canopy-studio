import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";

const nodeRequire = createRequire(import.meta.url);
const { DatabaseSync } = nodeRequire("node:sqlite") as typeof import("node:sqlite");

interface RepositoryRow {
  id: string;
  name: string;
  root_path: string;
  common_dir: string;
  created_at: string;
}

interface WorktreePreferenceRow {
  worktree_path: string;
  display_name: string | null;
  last_thread_id: string | null;
  launch_profile: string | null;
  model: string | null;
  sandbox: string | null;
  approval_policy: string | null;
  updated_at: string;
}

interface ConversationReadStateRow {
  conversation_id: string;
  last_read_at: string;
  updated_at: string;
}

export interface StoredRepository {
  id: string;
  name: string;
  rootPath: string;
  commonDir: string;
  createdAt: string;
}

export interface WorktreePreference {
  worktreePath: string;
  displayName: string | null;
  lastThreadId: string | null;
  launchProfile: string | null;
  model: string | null;
  sandbox: string | null;
  approvalPolicy: string | null;
  updatedAt: string;
}

export interface ConversationReadState {
  conversationId: string;
  lastReadAt: string;
  updatedAt: string;
}

const schemaVersion = 3;

export class CanopyStudioStore {
  private readonly database: DatabaseSyncType;

  constructor(dataDirectory: string) {
    fs.mkdirSync(dataDirectory, { recursive: true });
    this.database = new DatabaseSync(path.join(dataDirectory, "canopy-studio.db"));
    this.database.exec("PRAGMA journal_mode = WAL;");
    this.database.exec("PRAGMA foreign_keys = ON;");
    this.migrate();
  }

  close(): void {
    this.database.close();
  }

  saveRepository(input: {
    name: string;
    rootPath: string;
    commonDir: string;
  }): StoredRepository {
    const existing = this.database
      .prepare("SELECT * FROM repositories WHERE common_dir = ?")
      .get(input.commonDir) as RepositoryRow | undefined;

    if (existing) {
      this.database
        .prepare(
          "UPDATE repositories SET name = ?, root_path = ? WHERE id = ?",
        )
        .run(input.name, input.rootPath, existing.id);
      return this.mapRepository({
        ...existing,
        name: input.name,
        root_path: input.rootPath,
      });
    }

    const row: RepositoryRow = {
      id: randomUUID(),
      name: input.name,
      root_path: input.rootPath,
      common_dir: input.commonDir,
      created_at: new Date().toISOString(),
    };
    this.database
      .prepare(
        `INSERT INTO repositories
          (id, name, root_path, common_dir, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.name, row.root_path, row.common_dir, row.created_at);
    return this.mapRepository(row);
  }

  listRepositories(): StoredRepository[] {
    const rows = this.database
      .prepare("SELECT * FROM repositories ORDER BY created_at ASC")
      .all() as unknown as RepositoryRow[];
    return rows.map((row) => this.mapRepository(row));
  }

  getRepository(id: string): StoredRepository | null {
    const row = this.database
      .prepare("SELECT * FROM repositories WHERE id = ?")
      .get(id) as RepositoryRow | undefined;
    return row ? this.mapRepository(row) : null;
  }

  renameRepository(id: string, name: string): StoredRepository | null {
    const existing = this.getRepository(id);
    if (!existing) return null;
    this.database
      .prepare("UPDATE repositories SET name = ? WHERE id = ?")
      .run(name, id);
    return { ...existing, name };
  }

  deleteRepository(id: string): void {
    this.database.prepare("DELETE FROM repositories WHERE id = ?").run(id);
  }

  getSetting(key: string): string | null {
    const row = this.database
      .prepare("SELECT value FROM settings WHERE key = ?")
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setSetting(key: string, value: string): void {
    this.database
      .prepare(
        `INSERT INTO settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           updated_at = excluded.updated_at`,
      )
      .run(key, value, new Date().toISOString());
  }

  getWorktreePreference(worktreePath: string): WorktreePreference | null {
    const row = this.database
      .prepare("SELECT * FROM worktree_preferences WHERE worktree_path = ?")
      .get(worktreePath) as WorktreePreferenceRow | undefined;
    return row ? this.mapWorktreePreference(row) : null;
  }

  saveWorktreePreference(
    input: Omit<WorktreePreference, "updatedAt">,
  ): WorktreePreference {
    const updatedAt = new Date().toISOString();
    this.database
      .prepare(
        `INSERT INTO worktree_preferences
          (worktree_path, display_name, last_thread_id, launch_profile, model, sandbox, approval_policy, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(worktree_path) DO UPDATE SET
           display_name = excluded.display_name,
           last_thread_id = excluded.last_thread_id,
           launch_profile = excluded.launch_profile,
           model = excluded.model,
           sandbox = excluded.sandbox,
           approval_policy = excluded.approval_policy,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.worktreePath,
        input.displayName,
        input.lastThreadId,
        input.launchProfile,
        input.model,
        input.sandbox,
        input.approvalPolicy,
        updatedAt,
      );
    return { ...input, updatedAt };
  }

  deleteWorktreePreference(worktreePath: string): void {
    this.database
      .prepare("DELETE FROM worktree_preferences WHERE worktree_path = ?")
      .run(worktreePath);
  }

  getConversationReadState(
    conversationId: string,
  ): ConversationReadState | null {
    const row = this.database
      .prepare(
        "SELECT * FROM conversation_read_state WHERE conversation_id = ?",
      )
      .get(conversationId) as ConversationReadStateRow | undefined;
    return row
      ? {
          conversationId: row.conversation_id,
          lastReadAt: row.last_read_at,
          updatedAt: row.updated_at,
        }
      : null;
  }

  markConversationRead(
    conversationId: string,
    lastReadAt = new Date().toISOString(),
  ): ConversationReadState {
    const updatedAt = new Date().toISOString();
    this.database
      .prepare(
        `INSERT INTO conversation_read_state
          (conversation_id, last_read_at, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(conversation_id) DO UPDATE SET
           last_read_at = excluded.last_read_at,
           updated_at = excluded.updated_at`,
      )
      .run(conversationId, lastReadAt, updatedAt);
    return { conversationId, lastReadAt, updatedAt };
  }

  private migrate(): void {
    const current = Number(
      (
        this.database.prepare("PRAGMA user_version").get() as {
          user_version: number;
        }
      ).user_version,
    );
    if (current >= schemaVersion) return;

    this.database.exec("BEGIN IMMEDIATE;");
    try {
      this.database.exec(`
        CREATE TABLE IF NOT EXISTS _canopy_studio_migrations (
          version INTEGER PRIMARY KEY,
          applied_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS repositories (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          root_path TEXT NOT NULL,
          common_dir TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS worktree_preferences (
          worktree_path TEXT PRIMARY KEY,
          display_name TEXT,
          last_thread_id TEXT,
          launch_profile TEXT,
          model TEXT,
          sandbox TEXT,
          approval_policy TEXT,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS conversation_read_state (
          conversation_id TEXT PRIMARY KEY,
          last_read_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS devices (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          public_key TEXT,
          scopes TEXT NOT NULL,
          created_at TEXT NOT NULL,
          last_seen_at TEXT,
          revoked_at TEXT
        );

        CREATE TABLE IF NOT EXISTS pairing_sessions (
          id TEXT PRIMARY KEY,
          code_hash TEXT NOT NULL UNIQUE,
          expires_at TEXT NOT NULL,
          consumed_at TEXT,
          created_at TEXT NOT NULL
        );
      `);

      const preferenceColumns = this.database
        .prepare("PRAGMA table_info(worktree_preferences)")
        .all() as unknown as Array<{ name: string }>;
      if (!preferenceColumns.some((column) => column.name === "display_name")) {
        this.database.exec(
          "ALTER TABLE worktree_preferences ADD COLUMN display_name TEXT;",
        );
      }

      // The v0 transcript/event tables are no longer authoritative. Preserve
      // them under legacy names for recovery instead of deleting user data.
      if (
        this.tableExists("events") &&
        !this.tableExists("legacy_events_v0")
      ) {
        this.database.exec("ALTER TABLE events RENAME TO legacy_events_v0;");
      }
      if (
        this.tableExists("conversations") &&
        !this.tableExists("legacy_conversations_v0")
      ) {
        this.database.exec(
          "ALTER TABLE conversations RENAME TO legacy_conversations_v0;",
        );
      }

      this.database
        .prepare(
          "INSERT OR REPLACE INTO _canopy_studio_migrations (version, applied_at) VALUES (?, ?)",
        )
        .run(schemaVersion, new Date().toISOString());
      this.database.exec(`PRAGMA user_version = ${schemaVersion};`);
      this.database.exec("COMMIT;");
    } catch (error) {
      this.database.exec("ROLLBACK;");
      throw error;
    }
  }

  private tableExists(name: string): boolean {
    return Boolean(
      this.database
        .prepare(
          "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?",
        )
        .get(name),
    );
  }

  private mapRepository(row: RepositoryRow): StoredRepository {
    return {
      id: row.id,
      name: row.name,
      rootPath: row.root_path,
      commonDir: row.common_dir,
      createdAt: row.created_at,
    };
  }

  private mapWorktreePreference(row: WorktreePreferenceRow): WorktreePreference {
    return {
      worktreePath: row.worktree_path,
      displayName: row.display_name,
      lastThreadId: row.last_thread_id,
      launchProfile: row.launch_profile,
      model: row.model,
      sandbox: row.sandbox,
      approvalPolicy: row.approval_policy,
      updatedAt: row.updated_at,
    };
  }
}
