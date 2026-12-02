import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import readline from "node:readline";
import { pathToFileURL } from "node:url";
import type { CodexV2 } from "@canopy-studio/codex-protocol";

interface JsonRpcResponse {
  id: string | number;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface CodexNotification {
  method: string;
  params?: unknown;
}

export interface CodexServerRequest extends CodexNotification {
  id: string | number;
}

export interface CodexClientOptions {
  codexBin?: string;
  yolo?: boolean;
  onNotification?: (notification: CodexNotification) => void;
  onServerRequest?: (request: CodexServerRequest) => void;
  onStderr?: (line: string) => void;
}

interface LaunchCommand {
  file: string;
  args: string[];
  executablePath: string;
}

interface NativeCodexTarget {
  packageName: string;
  targetTriple: string;
  executableName: string;
}

function findOnPath(command: string): string | null {
  const lookup = process.platform === "win32" ? "where.exe" : "which";
  const result = spawnSync(lookup, [command], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.status !== 0) return null;
  return result.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? null;
}

function nativeCodexTarget(): NativeCodexTarget | null {
  const targets: Record<string, NativeCodexTarget> = {
    "linux:x64": {
      packageName: "@openai/codex-linux-x64",
      targetTriple: "x86_64-unknown-linux-musl",
      executableName: "codex",
    },
    "linux:arm64": {
      packageName: "@openai/codex-linux-arm64",
      targetTriple: "aarch64-unknown-linux-musl",
      executableName: "codex",
    },
    "android:x64": {
      packageName: "@openai/codex-linux-x64",
      targetTriple: "x86_64-unknown-linux-musl",
      executableName: "codex",
    },
    "android:arm64": {
      packageName: "@openai/codex-linux-arm64",
      targetTriple: "aarch64-unknown-linux-musl",
      executableName: "codex",
    },
    "darwin:x64": {
      packageName: "@openai/codex-darwin-x64",
      targetTriple: "x86_64-apple-darwin",
      executableName: "codex",
    },
    "darwin:arm64": {
      packageName: "@openai/codex-darwin-arm64",
      targetTriple: "aarch64-apple-darwin",
      executableName: "codex",
    },
    "win32:x64": {
      packageName: "@openai/codex-win32-x64",
      targetTriple: "x86_64-pc-windows-msvc",
      executableName: "codex.exe",
    },
    "win32:arm64": {
      packageName: "@openai/codex-win32-arm64",
      targetTriple: "aarch64-pc-windows-msvc",
      executableName: "codex.exe",
    },
  };
  return targets[`${process.platform}:${process.arch}`] ?? null;
}

function findNativeCodex(wrapperPath: string): string | null {
  const target = nativeCodexTarget();
  if (!target) return null;
  const wrapperRequire = createRequire(pathToFileURL(wrapperPath));
  try {
    const packageJsonPath = wrapperRequire.resolve(
      `${target.packageName}/package.json`,
    );
    const executablePath = path.join(
      path.dirname(packageJsonPath),
      "vendor",
      target.targetTriple,
      "bin",
      target.executableName,
    );
    return fs.existsSync(executablePath) ? executablePath : null;
  } catch {
    return null;
  }
}

function nativeCodexCommand(
  executablePath: string,
  yolo: boolean,
): LaunchCommand {
  return {
    file: executablePath,
    args: [
      ...(yolo ? ["--dangerously-bypass-approvals-and-sandbox"] : []),
      "app-server",
      "--listen",
      "stdio://",
    ],
    executablePath,
  };
}

function commandForWrapper(
  wrapperPath: string,
  yolo: boolean,
): LaunchCommand | null {
  const candidate = path.join(
    path.dirname(wrapperPath),
    "node_modules",
    "@openai",
    "codex",
    "bin",
    "codex.js",
  );
  if (!fs.existsSync(candidate)) return null;
  const nativeExecutable = findNativeCodex(candidate);
  if (nativeExecutable) return nativeCodexCommand(nativeExecutable, yolo);
  return {
    file: process.execPath,
    args: [
      candidate,
      ...(yolo ? ["--dangerously-bypass-approvals-and-sandbox"] : []),
      "app-server",
      "--listen",
      "stdio://",
    ],
    executablePath: candidate,
  };
}

function resolveCommandPath(command: string): string {
  if (path.isAbsolute(command)) return command;
  if (command.includes("/") || command.includes("\\")) {
    return path.resolve(command);
  }
  return findOnPath(command) ?? command;
}

export function resolveCodexLaunch(
  codexBin?: string,
  yolo = false,
): LaunchCommand {
  const configured = codexBin ?? process.env.CANOPY_STUDIO_CODEX_BIN;
  if (configured) {
    if (/\.(?:c|m)?js$/.test(configured)) {
      const nativeExecutable = findNativeCodex(configured);
      if (nativeExecutable) {
        return nativeCodexCommand(nativeExecutable, yolo);
      }
      return {
        file: process.execPath,
        args: [
          configured,
          ...(yolo ? ["--dangerously-bypass-approvals-and-sandbox"] : []),
          "app-server",
          "--listen",
          "stdio://",
        ],
        executablePath: configured,
      };
    }
    if (process.platform === "win32" && configured.endsWith(".cmd")) {
      const wrapper = commandForWrapper(configured, yolo);
      if (wrapper) return wrapper;
    }
    return {
      file: configured,
      args: [
        ...(yolo ? ["--dangerously-bypass-approvals-and-sandbox"] : []),
        "app-server",
        "--listen",
        "stdio://",
      ],
      executablePath: resolveCommandPath(configured),
    };
  }

  if (process.platform === "win32") {
    const wrapperPath = findOnPath("codex.cmd");
    if (wrapperPath) {
      const wrapper = commandForWrapper(wrapperPath, yolo);
      if (wrapper) return wrapper;
    }
  }

  const executablePath = findOnPath("codex") ?? "codex";
  return {
    file: executablePath,
    args: [
      ...(yolo ? ["--dangerously-bypass-approvals-and-sandbox"] : []),
      "app-server",
      "--listen",
      "stdio://",
    ],
    executablePath,
  };
}

export class CodexAppServerClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private starting: Promise<void> | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    {
      resolve: (value: unknown) => void;
      reject: (reason: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();

  constructor(private readonly options: CodexClientOptions = {}) {}

  async startThread(
    params: CodexV2.ThreadStartParams,
  ): Promise<CodexV2.ThreadStartResponse> {
    return this.request<CodexV2.ThreadStartResponse>("thread/start", params);
  }

  async listThreads(
    params: CodexV2.ThreadListParams,
  ): Promise<CodexV2.ThreadListResponse> {
    return this.request<CodexV2.ThreadListResponse>("thread/list", params);
  }

  async readThread(
    params: CodexV2.ThreadReadParams,
  ): Promise<CodexV2.ThreadReadResponse> {
    return this.request<CodexV2.ThreadReadResponse>("thread/read", params);
  }

  async archiveThread(
    params: CodexV2.ThreadArchiveParams,
  ): Promise<CodexV2.ThreadArchiveResponse> {
    return this.request<CodexV2.ThreadArchiveResponse>(
      "thread/archive",
      params,
    );
  }

  async listThreadItems(
    params: CodexV2.ThreadItemsListParams,
  ): Promise<CodexV2.ThreadItemsListResponse> {
    return this.request<CodexV2.ThreadItemsListResponse>(
      "thread/items/list",
      params,
    );
  }

  async listThreadTurns(
    params: CodexV2.ThreadTurnsListParams,
  ): Promise<CodexV2.ThreadTurnsListResponse> {
    return this.request<CodexV2.ThreadTurnsListResponse>(
      "thread/turns/list",
      params,
    );
  }

  async readThreadItems(
    params: CodexV2.ThreadItemsReadParams,
  ): Promise<CodexV2.ThreadItemsReadResponse> {
    return this.request<CodexV2.ThreadItemsReadResponse>(
      "thread/items/read",
      params,
    );
  }

  async resumeThread(
    params: CodexV2.ThreadResumeParams,
  ): Promise<CodexV2.ThreadResumeResponse> {
    return this.request<CodexV2.ThreadResumeResponse>("thread/resume", params);
  }

  async startTurn(
    params: CodexV2.TurnStartParams,
  ): Promise<CodexV2.TurnStartResponse> {
    return this.request<CodexV2.TurnStartResponse>("turn/start", params);
  }

  async steerTurn(
    params: CodexV2.TurnSteerParams,
  ): Promise<CodexV2.TurnSteerResponse> {
    return this.request<CodexV2.TurnSteerResponse>("turn/steer", params);
  }

  async interruptTurn(
    params: CodexV2.TurnInterruptParams,
  ): Promise<CodexV2.TurnInterruptResponse> {
    return this.request<CodexV2.TurnInterruptResponse>("turn/interrupt", params);
  }

  async ensureStarted(): Promise<void> {
    if (this.child && !this.child.killed) return;
    if (this.starting) return this.starting;

    this.starting = this.launch();
    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
  }

  respond(id: string | number, result: unknown): void {
    this.write({
      id,
      result,
    });
  }

  respondError(id: string | number, message: string): void {
    this.write({
      id,
      error: {
        code: -32601,
        message,
      },
    });
  }

  async stop(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child || child.killed) return;
    if (process.platform === "win32" && child.pid) {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } else {
      child.stdin.end();
      child.kill("SIGTERM");
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1_000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private async launch(): Promise<void> {
    const launch = resolveCodexLaunch(
      this.options.codexBin,
      this.options.yolo,
    );
    const child = spawn(launch.file, launch.args, {
      cwd: process.cwd(),
      env: {
        ...process.env,
        RUST_LOG: process.env.RUST_LOG ?? "error",
      },
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child = child;

    const lines = readline.createInterface({ input: child.stdout });
    lines.on("line", (line) => this.handleLine(line));

    const stderr = readline.createInterface({ input: child.stderr });
    stderr.on("line", (line) => this.options.onStderr?.(line));

    child.once("error", (error) => {
      this.rejectAll(error);
      this.child = null;
    });

    child.once("exit", (code, signal) => {
      const message = `Codex app-server exited (code=${code ?? "null"}, signal=${signal ?? "null"}).`;
      this.rejectAll(new Error(message));
      this.child = null;
    });

    const response = await this.request<{
      userAgent: string;
      codexHome: string;
      platformFamily: string;
      platformOs: string;
    }>("initialize", {
      clientInfo: {
        name: "canopy-studio",
        title: "Canopy Studio",
        version: "0.1.0",
      },
      capabilities: {
        experimentalApi: true,
        requestAttestation: false,
      },
    });
    if (!response.userAgent) {
      throw new Error("Codex app-server did not return a user agent.");
    }
    this.write({ method: "initialized" });
  }

  private request<T>(method: string, params?: unknown): Promise<T> {
    if (!this.child) {
      if (method === "initialize") {
        // The child is assigned before initialize is sent in launch().
      } else {
        throw new Error("Codex app-server is not running.");
      }
    }

    const id = this.nextId;
    this.nextId += 1;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex request timed out: ${method}`));
      }, 60_000);
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      try {
        this.write({ id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private write(message: unknown): void {
    if (!this.child || !this.child.stdin.writable) {
      throw new Error("Codex app-server stdin is not available.");
    }
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private handleLine(line: string): void {
    if (!line.trim()) return;
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line) as Record<string, unknown>;
    } catch {
      this.options.onStderr?.(line);
      return;
    }

    if (
      typeof message.id === "number" &&
      ("result" in message || "error" in message)
    ) {
      this.handleResponse(message as unknown as JsonRpcResponse);
      return;
    }

    if (typeof message.method !== "string") return;
    if ("id" in message) {
      this.options.onServerRequest?.({
        id: message.id as string | number,
        method: message.method,
        params: message.params,
      });
      return;
    }

    this.options.onNotification?.({
      method: message.method,
      params: message.params,
    });
  }

  private handleResponse(response: JsonRpcResponse): void {
    if (typeof response.id !== "number") return;
    const pending = this.pending.get(response.id);
    if (!pending) return;
    this.pending.delete(response.id);
    clearTimeout(pending.timer);
    if (response.error) {
      pending.reject(
        new Error(
          `${response.error.message} (${response.error.code})${
            response.error.data ? `: ${JSON.stringify(response.error.data)}` : ""
          }`,
        ),
      );
      return;
    }
    pending.resolve(response.result);
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}
