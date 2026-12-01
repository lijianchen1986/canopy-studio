import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";

const directory = fs.mkdtempSync(
  path.join(os.tmpdir(), "canopy-studio-settings-smoke-"),
);
const configPath = path.join(directory, "canopy-studio.env");
const port = 54331;
fs.writeFileSync(
  configPath,
  [
    "# keep this comment",
    "CANOPY_STUDIO_HOST=127.0.0.1",
    `CANOPY_STUDIO_PORT=${port}`,
    `CANOPY_STUDIO_DATA_DIR=${directory}`,
    "CANOPY_STUDIO_ALIYUN_APP_KEY=app-secret",
    "CANOPY_STUDIO_ALIYUN_ACCESS_KEY_ID=id-secret",
    "CANOPY_STUDIO_ALIYUN_ACCESS_KEY_SECRET=access-secret",
    "CUSTOM_VALUE=keep-me",
    "",
  ].join("\n"),
);

const child = spawn(process.execPath, ["apps/agentd/dist/index.js"], {
  cwd: path.resolve("."),
  env: {
    ...process.env,
    CANOPY_STUDIO_CONFIG_FILE: configPath,
    CANOPY_STUDIO_DATA_DIR: directory,
    CANOPY_STUDIO_WEB_ROOT: path.resolve("apps/web/dist"),
    CANOPY_STUDIO_HOST: "127.0.0.1",
    CANOPY_STUDIO_PORT: String(port),
    CANOPY_STUDIO_MANAGED: "true",
  },
  stdio: ["ignore", "pipe", "pipe"],
  windowsHide: true,
});
let stderr = "";
child.stderr.on("data", (chunk) => {
  stderr += chunk;
});

try {
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      // Wait for agentd to start.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (!ready) throw new Error(`agentd did not start.\n${stderr}`);

  const beforeResponse = await fetch(`http://127.0.0.1:${port}/api/settings`);
  const before = await beforeResponse.json();
  if (!beforeResponse.ok) throw new Error(JSON.stringify(before));
  if (JSON.stringify(before).includes("app-secret")) {
    throw new Error("Settings response exposed a secret.");
  }

  const saveResponse = await fetch(`http://127.0.0.1:${port}/api/settings`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      runtime: {
        codexYolo: false,
        updateUrl: "https://updates.example.com/canopy-studio/stable/",
      },
      aliyun: { region: "cn-shanghai" },
      secrets: { accessKeySecret: "new-secret" },
      clearSecrets: ["appKey"],
    }),
  });
  if (!saveResponse.ok) throw new Error(await saveResponse.text());

  const saved = fs.readFileSync(configPath, "utf8");
  if (
    !saved.includes("CUSTOM_VALUE=keep-me") ||
    !saved.includes("CANOPY_STUDIO_ALIYUN_APP_KEY=") ||
    !saved.includes("new-secret")
  ) {
    throw new Error("The environment file was not updated as expected.");
  }

  const deepRoute = await fetch(
    `http://127.0.0.1:${port}/worktrees/demo?path=${encodeURIComponent("C:\\work\\demo")}`,
  );
  const html = await deepRoute.text();
  if (deepRoute.status !== 200 || !html.includes('<div id="root">')) {
    throw new Error("Deep worktree route did not return the web application.");
  }

  console.log(
    JSON.stringify({
      managedByDesktop: before.managedByDesktop,
      appKeyConfigured: before.aliyun.credentialsConfigured.appKey,
      accessKeySecretConfigured:
        before.aliyun.credentialsConfigured.accessKeySecret,
      deepRouteStatus: deepRoute.status,
      unknownSettingPreserved: true,
    }),
  );
} finally {
  child.kill();
  setTimeout(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  }, 300);
}
