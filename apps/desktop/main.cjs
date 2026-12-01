"use strict";

const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { spawn } = require("node:child_process");
const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  net: electronNet,
  shell,
} = require("electron");
const { UpdateManager } = require("./update-manager.cjs");

app.setName("Canopy Studio");
app.setAppUserModelId("com.canopy.studio");

const localAppData =
  process.env.LOCALAPPDATA ||
  path.join(process.env.USERPROFILE || process.cwd(), "AppData", "Local");
// Keep the legacy directory name so existing user data remains discoverable.
const userDirectory = path.join(localAppData, "Canopy Studio");
const dataDirectory = path.join(userDirectory, "data");
const configDirectory = path.join(userDirectory, "config");
const configPath = path.join(configDirectory, "canopy-studio.env");
const logDirectory = path.join(userDirectory, "logs");
const backupDirectory = path.join(userDirectory, "backups");
const environmentCheckPath = path.join(
  configDirectory,
  "environment-check.json",
);

app.setPath("userData", userDirectory);

let mainWindow = null;
let agentProcess = null;
let agentUrl = null;
let updateManager = null;
let quitAfterAgentStop = false;
let agentStopping = false;
let lastLoggedUpdateState = null;

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
}

function ensureUserDirectories() {
  for (const directory of [
    userDirectory,
    dataDirectory,
    configDirectory,
    logDirectory,
    backupDirectory,
  ]) {
    fs.mkdirSync(directory, { recursive: true });
  }
  if (!fs.existsSync(configPath)) {
    fs.writeFileSync(
      configPath,
      [
        "# Canopy Studio local configuration",
        "# Set these values on this computer. Do not copy another user's secrets.",
        "#",
        "# CANOPY_STUDIO_ALIYUN_APP_KEY=",
        "# CANOPY_STUDIO_ALIYUN_ACCESS_KEY_ID=",
        "# CANOPY_STUDIO_ALIYUN_ACCESS_KEY_SECRET=",
        "# CANOPY_STUDIO_ALIYUN_NLS_REGION=cn-shanghai",
        "#",
        "# Stable Windows update feed:",
        "# CANOPY_STUDIO_UPDATE_URL=https://updates.example.com/canopy-studio/stable/",
        "",
      ].join("\n"),
      "utf8",
    );
  }
}

function loadUserConfiguration() {
  if (!fs.existsSync(configPath)) return;
  try {
    process.loadEnvFile(configPath);
  } catch (error) {
    appendLog(
      "error",
      `Unable to load ${configPath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

function readBakedUpdateUrl() {
  const configFile = path.join(process.resourcesPath, "update-config.json");
  try {
    const baked = JSON.parse(fs.readFileSync(configFile, "utf8"));
    return typeof baked?.updateUrl === "string" ? baked.updateUrl : null;
  } catch {
    return null;
  }
}

function appendLog(level, message) {
  const line = `${new Date().toISOString()} ${level.toUpperCase()} ${message}\n`;
  try {
    fs.mkdirSync(logDirectory, { recursive: true });
    const logPath = path.join(logDirectory, "desktop.log");
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > 5 * 1024 * 1024) {
      fs.rmSync(`${logPath}.1`, { force: true });
      fs.renameSync(logPath, `${logPath}.1`);
    }
    fs.appendFileSync(logPath, line, "utf8");
  } catch {
    // Logging must never prevent Canopy Studio from starting.
  }
}

function pipeAgentOutput(stream, level) {
  let pending = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    pending += chunk;
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim()) appendLog(level, line);
    }
  });
  stream.on("end", () => {
    if (pending.trim()) appendLog(level, pending);
  });
}

function commandAvailable(command) {
  return new Promise((resolve) => {
    const child = spawn("where.exe", [command], {
      stdio: "ignore",
      windowsHide: true,
    });
    child.once("error", () => resolve(false));
    child.once("exit", (code) => resolve(code === 0));
  });
}

async function checkExternalTools() {
  if (process.platform !== "win32") return;
  const [gitAvailable, codexAvailable] = await Promise.all([
    commandAvailable("git"),
    commandAvailable("codex"),
  ]);
  if (gitAvailable && codexAvailable) return;
  try {
    const previous = JSON.parse(
      fs.existsSync(environmentCheckPath)
        ? fs.readFileSync(environmentCheckPath, "utf8")
        : "null",
    );
    if (
      previous?.warnedAt &&
      Date.now() - Date.parse(previous.warnedAt) < 24 * 60 * 60 * 1_000
    ) {
      return;
    }
  } catch {
    // A damaged marker should not prevent the environment warning.
  }
  fs.writeFileSync(
    environmentCheckPath,
    `${JSON.stringify({ warnedAt: new Date().toISOString() }, null, 2)}\n`,
    "utf8",
  );
  const missing = [
    !gitAvailable ? "Git" : null,
    !codexAvailable ? "Codex CLI" : null,
  ].filter(Boolean);
  const warningOptions = {
    type: "warning",
    title: "Canopy Studio 缺少必要工具",
    message: `未找到 ${missing.join(" 和 ")}。`,
    detail:
      "安装并加入 PATH 后重新启动 Canopy Studio。Canopy Studio 使用本机 Git 和 Codex CLI，不会打包用户的登录信息。",
    buttons: ["知道了", "打开配置目录"],
    defaultId: 0,
    cancelId: 0,
  };
  const result = mainWindow
    ? await dialog.showMessageBox(mainWindow, warningOptions)
    : await dialog.showMessageBox(warningOptions);
  if (result.response === 1) void shell.openPath(configDirectory);
}

async function findAvailablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Unable to allocate a local Canopy Studio port."));
        return;
      }
      const { port } = address;
      server.close((error) => {
        if (error) reject(error);
        else resolve(port);
      });
    });
  });
}

async function waitForHealth(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${url}/api/health`, {
        cache: "no-store",
        signal: AbortSignal.timeout(2_000),
      });
      if (response.ok) return response.json();
      lastError = new Error(`Health check returned ${response.status}.`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(
    `Canopy Studio agentd did not become ready: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`,
  );
}

async function startAgentd() {
  agentStopping = false;
  const entryPoint = path.join(process.resourcesPath, "agent", "index.js");
  if (!fs.existsSync(entryPoint)) {
    throw new Error(`Bundled Canopy Studio agent is missing: ${entryPoint}`);
  }
  const port = await findAvailablePort();
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [entryPoint], {
    cwd: process.resourcesPath,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      CANOPY_STUDIO_APP_VERSION: app.getVersion(),
      CANOPY_STUDIO_CONFIG_FILE: configPath,
      CANOPY_STUDIO_DATA_DIR: dataDirectory,
      CANOPY_STUDIO_HOST: "127.0.0.1",
      CANOPY_STUDIO_MANAGED: "true",
      CANOPY_STUDIO_PORT: String(port),
      CANOPY_STUDIO_WEB_ROOT: path.join(process.resourcesPath, "web"),
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  agentProcess = child;
  pipeAgentOutput(child.stdout, "info");
  pipeAgentOutput(child.stderr, "error");
  child.once("exit", (code, signal) => {
    appendLog(
      "warn",
      `agentd exited (code=${code ?? "null"}, signal=${signal ?? "null"}).`,
    );
    if (agentProcess === child) agentProcess = null;
    if (mainWindow && !agentStopping && !quitAfterAgentStop) {
      void dialog.showMessageBox(mainWindow, {
        type: "error",
        title: "Canopy Studio 后端已停止",
        message: "Canopy Studio 本地服务已意外停止。",
        detail: `请查看日志：${path.join(logDirectory, "desktop.log")}`,
        buttons: ["退出", "重新打开"],
        defaultId: 0,
        cancelId: 0,
      }).then((result) => {
        if (result.response === 1) app.relaunch();
        app.quit();
      });
    }
  });
  try {
    await waitForHealth(url);
  } catch (error) {
    child.kill();
    agentProcess = null;
    throw error;
  }
  agentUrl = url;
  appendLog("info", `agentd ready at ${url}`);
}

async function stopAgentd() {
  const child = agentProcess;
  if (!child) return;
  agentStopping = true;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGTERM");
  const timeout = new Promise((resolve) => setTimeout(resolve, 10_000));
  await Promise.race([exited, timeout]);
  if (agentProcess === child) {
    child.kill();
    agentProcess = null;
  }
}

async function readRuntimeHealth() {
  if (!agentUrl) throw new Error("Canopy Studio agentd is not running.");
  const response = await fetch(`${agentUrl}/api/health`, {
    cache: "no-store",
    signal: AbortSignal.timeout(3_000),
  });
  if (!response.ok) throw new Error(`Health check returned ${response.status}.`);
  return response.json();
}

async function isSafeToRestart() {
  try {
    const health = await readRuntimeHealth();
    return Number(health.activeTurnCount ?? 0) === 0;
  } catch (error) {
    appendLog(
      "warn",
      `Unable to confirm update safety: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return false;
  }
}

async function backupUserData(version) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const target = path.join(backupDirectory, `pre-update-${version}-${stamp}`);
  await fs.promises.cp(dataDirectory, path.join(target, "data"), {
    recursive: true,
    force: true,
  });
  await fs.promises.cp(configDirectory, path.join(target, "config"), {
    recursive: true,
    force: true,
  });
  await fs.promises.writeFile(
    path.join(target, "backup.json"),
    `${JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        previousVersion: version,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  const backups = (await fs.promises.readdir(backupDirectory, {
    withFileTypes: true,
  }))
    .filter(
      (entry) => entry.isDirectory() && entry.name.startsWith("pre-update-"),
    )
    .map((entry) => entry.name)
    .sort()
    .reverse();
  for (const oldBackup of backups.slice(5)) {
    await fs.promises.rm(path.join(backupDirectory, oldBackup), {
      recursive: true,
      force: true,
    });
  }
  return target;
}

async function prepareForUpdateInstall() {
  agentStopping = true;
  await stopAgentd();
  try {
    const backup = await backupUserData(app.getVersion());
    appendLog("info", `Pre-update backup created at ${backup}`);
  } catch (error) {
    await startAgentd();
    throw error;
  }
}

function updateText(status) {
  const chinese = app.getLocale().toLowerCase().startsWith("zh");
  return {
    title: chinese
      ? "Canopy Studio 更新已就绪"
      : "Canopy Studio update is ready",
    message: chinese
      ? `Canopy Studio ${status.availableVersion} 已下载并验证。`
      : `Canopy Studio ${status.availableVersion} has been downloaded and verified.`,
    detail: chinese
      ? "重启 Canopy Studio 完成安装。当前没有运行中的 Agent 任务，升级前会备份本地数据。"
      : "Restart Canopy Studio to install it. No agent tasks are running, and local data will be backed up before upgrading.",
    later: chinese ? "稍后" : "Later",
    install: chinese ? "重启并更新" : "Restart and update",
  };
}

async function showUpdateReadyDialog(status) {
  if (process.env.CANOPY_STUDIO_HEADLESS === "1") {
    appendLog("info", `update ready version=${status.availableVersion}`);
    return;
  }
  const text = updateText(status);
  const options = {
    type: "info",
    title: text.title,
    message: text.message,
    detail: text.detail,
    buttons: [text.later, text.install],
    defaultId: 1,
    cancelId: 0,
    noLink: true,
  };
  const result = mainWindow
    ? await dialog.showMessageBox(mainWindow, options)
    : await dialog.showMessageBox(options);
  if (result.response === 1) {
    try {
      await updateManager.install();
    } catch (error) {
      const errorOptions = {
        type: "error",
        title: text.title,
        message: "无法安装更新。",
        detail: error instanceof Error ? error.message : String(error),
      };
      if (mainWindow) await dialog.showMessageBox(mainWindow, errorOptions);
      else await dialog.showMessageBox(errorOptions);
    }
  }
}

function broadcastUpdateStatus(status) {
  const statusKey = `${status.state}:${status.availableVersion ?? ""}`;
  if (statusKey !== lastLoggedUpdateState) {
    lastLoggedUpdateState = statusKey;
    appendLog(
      status.state === "error" ? "error" : "info",
      `update state=${status.state} version=${
        status.availableVersion ?? status.currentVersion
      }${status.message ? ` message=${status.message}` : ""}`,
    );
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("canopy-studio:updates:status", status);
  }
}

function configureUpdateManager() {
  updateManager = new UpdateManager({
    currentVersion: app.getVersion(),
    baseUrl:
      process.env.CANOPY_STUDIO_UPDATE_URL?.trim() || readBakedUpdateUrl(),
    publicKeyPath: path.join(process.resourcesPath, "update-public-key.pub"),
    onStatus: broadcastUpdateStatus,
    onReady: (status) => void showUpdateReadyDialog(status),
    isSafeToRestart,
    prepareForInstall: prepareForUpdateInstall,
    fetch: (url) => electronNet.fetch(url, { cache: "no-store" }),
    initialDelayMs:
      Number(process.env.CANOPY_STUDIO_UPDATE_INITIAL_DELAY_MS) || undefined,
    onLog: appendLog,
  });
}

function registerIpcHandlers() {
  ipcMain.handle("canopy-studio:select-directory", async (_event, options = {}) => {
    const safeOptions =
      options && typeof options === "object" ? options : {};
    const result = await dialog.showOpenDialog(mainWindow, {
      title:
        safeOptions.language === "en"
          ? "Select a Git repository"
          : "选择 Git 仓库",
      defaultPath:
        typeof safeOptions.defaultPath === "string" && safeOptions.defaultPath
          ? safeOptions.defaultPath
          : undefined,
      properties: ["openDirectory"],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  ipcMain.handle(
    "canopy-studio:updates:get-status",
    () => updateManager?.getStatus() ?? null,
  );
  ipcMain.handle(
    "canopy-studio:updates:check",
    async () => updateManager?.check(true) ?? null,
  );
  ipcMain.handle("canopy-studio:updates:install", async () => {
    try {
      await updateManager?.install();
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  });
  ipcMain.handle("canopy-studio:app:restart", (_event, requestedRoute) => {
    const safeRoute =
      typeof requestedRoute === "string" &&
      requestedRoute.startsWith("/") &&
      !requestedRoute.startsWith("//")
        ? requestedRoute
        : "/";
    const args = process.argv
      .slice(1)
      .filter((argument) => !argument.startsWith("--canopy-studio-route="));
    args.push(`--canopy-studio-route=${encodeURIComponent(safeRoute)}`);
    app.relaunch({ args });
    app.quit();
    return true;
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: "#0b0f0e",
    title: "Canopy Studio",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });

  mainWindow.once("ready-to-show", () => {
    if (process.env.CANOPY_STUDIO_HEADLESS !== "1") mainWindow?.show();
  });
  mainWindow.webContents.session.setPermissionRequestHandler(
    (_webContents, permission, callback, details) => {
      const audioRequested =
        permission === "media" &&
        Array.isArray(details.mediaTypes) &&
        details.mediaTypes.includes("audio");
      callback(audioRequested);
    },
  );
  mainWindow.webContents.session.setPermissionCheckHandler(
    (_webContents, permission, _origin, details) =>
      permission === "media" && details.mediaType === "audio",
  );
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http://") || url.startsWith("https://")) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });
  const requestedRoute = process.argv
    .filter((argument) => argument.startsWith("--canopy-studio-route="))
    .map((argument) => {
      try {
        return decodeURIComponent(argument.slice("--canopy-studio-route=".length));
      } catch {
        return "";
      }
    })
    .findLast(
      (route) =>
        typeof route === "string" &&
        route.startsWith("/") &&
        !route.startsWith("//"),
    );
  void mainWindow.loadURL(`${agentUrl}${requestedRoute ?? ""}`);
}

async function bootstrap() {
  ensureUserDirectories();
  loadUserConfiguration();
  if (app.isPackaged) {
    await startAgentd();
  } else {
    agentUrl = process.env.CANOPY_STUDIO_WEB_URL ?? "http://127.0.0.1:4310";
  }
  configureUpdateManager();
  registerIpcHandlers();
  createWindow();
  updateManager.start();
  setTimeout(() => void checkExternalTools(), 5_000).unref?.();
}

if (hasSingleInstanceLock) {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.whenReady().then(bootstrap).catch(async (error) => {
    appendLog(
      "error",
      `Unable to start Canopy Studio: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    await dialog.showMessageBox({
      type: "error",
      title: "Canopy Studio 启动失败",
      message: "无法启动 Canopy Studio 本地服务。",
      detail: error instanceof Error ? error.message : String(error),
    });
    app.quit();
  });
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0 && agentUrl) createWindow();
  });
  app.on("before-quit", (event) => {
    if (!agentProcess || quitAfterAgentStop) return;
    event.preventDefault();
    quitAfterAgentStop = true;
    void stopAgentd().finally(() => app.quit());
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
