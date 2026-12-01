import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import {
  listDirectoriesQuerySchema,
  selectDirectoryInputSchema,
  type SelectDirectoryInput,
  type DirectoryEntry,
  type DirectoryRoot,
} from "@canopy-studio/contracts";

const runFile = promisify(execFile);
let directoryPickerOpen = false;
const MAX_DIRECTORY_ENTRIES = 500;

async function pathExists(value: string): Promise<boolean> {
  try {
    await fs.access(value);
    return true;
  } catch {
    return false;
  }
}

async function windowsHiddenDirectoryNames(
  directoryPath: string,
): Promise<Set<string>> {
  if (process.platform !== "win32") return new Set();
  const script = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "Get-ChildItem -LiteralPath $env:CANOPY_STUDIO_DIRECTORY_PATH -Directory -Force | ForEach-Object { [PSCustomObject]@{ Name = $_.Name; Hidden = (($_.Attributes -band [IO.FileAttributes]::Hidden) -ne 0) } } | ConvertTo-Json -Compress",
  ].join("; ");
  try {
    const { stdout } = await runFile(
      "powershell.exe",
      ["-NoProfile", "-Command", script],
      {
        env: {
          ...process.env,
          CANOPY_STUDIO_DIRECTORY_PATH: directoryPath,
        },
        windowsHide: true,
        timeout: 15_000,
      },
    );
    if (!stdout.trim()) return new Set();
    const entries = JSON.parse(stdout) as
      | { Name?: string; Hidden?: boolean }
      | Array<{ Name?: string; Hidden?: boolean }>;
    return new Set(
      (Array.isArray(entries) ? entries : [entries])
        .filter((entry) => entry.Hidden && entry.Name)
        .map((entry) => entry.Name!),
    );
  } catch {
    return new Set();
  }
}

async function directoryRoots(): Promise<DirectoryRoot[]> {
  const home = path.resolve(os.homedir());
  const roots: DirectoryRoot[] = [
    { path: home, label: home, kind: "home" },
  ];

  if (process.platform === "win32") {
    const driveLetters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
    const drives = await Promise.all(
      driveLetters.map(async (letter) => {
        const rootPath = `${letter}:\\`;
        return (await pathExists(rootPath))
          ? {
              path: rootPath,
              label: `${letter}:`,
              kind: "drive" as const,
            }
          : null;
      }),
    );
    for (const drive of drives) {
      if (drive) roots.push(drive);
    }
  } else {
    roots.push({ path: "/", label: "/", kind: "volume" });
    if (process.platform === "darwin" && (await pathExists("/Volumes"))) {
      roots.push({ path: "/Volumes", label: "Volumes", kind: "volume" });
    }
  }

  return roots.filter(
    (root, index, values) =>
      values.findIndex((candidate) => candidate.path === root.path) === index,
  );
}

async function listDirectories(requestedPath?: string) {
  const resolvedPath = path.resolve(requestedPath?.trim() || os.homedir());
  const stat = await fs.stat(resolvedPath);
  if (!stat.isDirectory()) {
    const error = new Error("The selected path is not a directory.");
    Object.assign(error, { code: "ENOTDIR" });
    throw error;
  }

  const [entries, hiddenNames] = await Promise.all([
    fs.readdir(resolvedPath, { withFileTypes: true }),
    windowsHiddenDirectoryNames(resolvedPath),
  ]);
  const candidates = (
    await Promise.all(
      entries.map(async (entry): Promise<DirectoryEntry | null> => {
        const entryPath = path.join(resolvedPath, entry.name);
        let isDirectory = entry.isDirectory();
        if (entry.isSymbolicLink()) {
          isDirectory = await fs
            .stat(entryPath)
            .then((target) => target.isDirectory())
            .catch(() => false);
        }
        if (!isDirectory) return null;
        return {
          name: entry.name,
          path: entryPath,
          hidden: entry.name.startsWith(".") || hiddenNames.has(entry.name),
          isGitRepository: await pathExists(path.join(entryPath, ".git")),
        };
      }),
    )
  ).filter((entry): entry is DirectoryEntry => entry !== null);

  candidates.sort((left, right) => {
    if (left.isGitRepository !== right.isGitRepository) {
      return left.isGitRepository ? -1 : 1;
    }
    return left.name.localeCompare(right.name, undefined, {
      sensitivity: "base",
    });
  });

  const parent =
    path.dirname(resolvedPath) === resolvedPath
      ? null
      : path.dirname(resolvedPath);
  return {
    path: resolvedPath,
    parent,
    directories: candidates.slice(0, MAX_DIRECTORY_ENTRIES),
    truncated: candidates.length > MAX_DIRECTORY_ENTRIES,
  };
}

async function showWindowsDirectoryPicker(
  input: SelectDirectoryInput,
): Promise<string | null> {
  const script = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "Add-Type -AssemblyName System.Windows.Forms",
    "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
    `$dialog.Description = '${input.language === "en" ? "Select a Git repository" : "选择 Git 仓库"}'`,
    "$dialog.UseDescriptionForTitle = $true",
    "if ($env:CANOPY_STUDIO_PICKER_DEFAULT_PATH) { $dialog.SelectedPath = $env:CANOPY_STUDIO_PICKER_DEFAULT_PATH }",
    "if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }",
  ].join("; ");
  const { stdout } = await runFile(
    "powershell.exe",
    ["-NoProfile", "-STA", "-Command", script],
    {
      env: {
        ...process.env,
        CANOPY_STUDIO_PICKER_DEFAULT_PATH: input.defaultPath ?? "",
      },
      windowsHide: true,
      timeout: 5 * 60_000,
    },
  );
  return stdout.trim() || null;
}

async function showMacDirectoryPicker(
  input: SelectDirectoryInput,
): Promise<string | null> {
  const prompt =
    input.language === "en" ? "Select a Git repository" : "选择 Git 仓库";
  const { stdout } = await runFile(
    "osascript",
    ["-e", `POSIX path of (choose folder with prompt "${prompt}")`],
    { timeout: 5 * 60_000 },
  );
  return stdout.trim() || null;
}

async function showLinuxDirectoryPicker(
  input: SelectDirectoryInput,
): Promise<string | null> {
  const title =
    input.language === "en" ? "Select a Git repository" : "选择 Git 仓库";
  const args = ["--file-selection", "--directory", `--title=${title}`];
  if (input.defaultPath) args.push(`--filename=${input.defaultPath}/`);
  try {
    const { stdout } = await runFile("zenity", args, {
      timeout: 5 * 60_000,
    });
    return stdout.trim() || null;
  } catch (error) {
    if ((error as { code?: number }).code === 1) return null;
    throw error;
  }
}

export function registerSystemRoutes(app: FastifyInstance): void {
  app.get("/api/system/roots", async () => directoryRoots());

  app.get("/api/system/directories", async (request, reply) => {
    const parsed = listDirectoriesQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ message: "Invalid directory path." });
    }
    try {
      return await listDirectories(parsed.data.path);
    } catch (error) {
      const code = (error as { code?: string }).code;
      const status =
        code === "ENOENT" || code === "ENOTDIR"
          ? 404
          : code === "EACCES" || code === "EPERM"
            ? 403
            : 500;
      return reply.code(status).send({
        message:
          status === 404
            ? "The selected directory does not exist."
            : status === 403
              ? "Canopy Studio does not have permission to read this directory."
              : "Unable to read the selected directory.",
      });
    }
  });

  app.post("/api/system/select-directory", async (request, reply) => {
    if (directoryPickerOpen) {
      return reply.code(409).send({
        message: "A directory picker is already open.",
      });
    }

    const parsed = selectDirectoryInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        message: "Invalid directory picker options.",
      });
    }
    const input = parsed.data;
    directoryPickerOpen = true;
    try {
      const path =
        process.platform === "win32"
          ? await showWindowsDirectoryPicker(input)
          : process.platform === "darwin"
            ? await showMacDirectoryPicker(input)
            : await showLinuxDirectoryPicker(input);
      return { path };
    } catch (error) {
      request.log.error(error);
      return reply.code(501).send({
        message:
          "Unable to open a native directory picker on the Canopy Studio host. Enter the repository path manually.",
      });
    } finally {
      directoryPickerOpen = false;
    }
  });
}
