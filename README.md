# Canopy Studio

Canopy Studio is the AI coding editor for parallel branches. Its guiding
principle is **Parallel work, without parallel chaos.**

It discovers Git worktrees and organizes Codex threads without manually opening
a terminal for each worktree.

## Design documents

- [Product design](./docs/product-design.md)
- [Local and cloud deployment boundary](./docs/deployment-boundary.md)
- [Storage architecture](./docs/storage-architecture.md)
- [Windows deployment and updates](./docs/windows-deployment.md)

## Repository layout

- `apps/agentd`: local Fastify service, Codex orchestration, API, and WebSocket.
- `apps/desktop`: Electron desktop shell.
- `apps/web`: shared responsive desktop and mobile UI.
- `packages/config`: environment and path configuration.
- `packages/storage`: SQLite migrations and persistence.
- `packages/auth`: device pairing and token primitives.
- `packages/remote-access`: local Caddy and frpc configuration generation.
- `packages/codex-*`: generated Codex protocol and app-server client.
- `packages/git-service`: Git worktree operations.
- `infra/local`: Caddy and frpc templates.
- `infra/cloud`: open-source frps deployment templates only.

## Current slice

- Import a Git repository and discover all linked worktrees.
- Enter a repository path manually or select a local folder in Electron.
- Create worktrees from the UI.
- Open multiple Codex conversation tabs.
- Create and resume Codex app-server threads.
- Stream messages, reasoning, commands, outputs, file changes, and tool activity.
- Switch the interface between Chinese and English.
- Switch between dark and light themes.
- Review changed files and per-file diffs.
- Merge a worktree branch into another local branch.
- Store only Canopy Studio workspace metadata locally in SQLite.

## Requirements

- Node.js 24 or newer
- pnpm 11
- Git
- Codex CLI with `app-server`

## Development

```powershell
pnpm install
pnpm dev
```

Open `http://127.0.0.1:5173`.

The local service listens on `127.0.0.1:4310` by default. Data is stored in
`~/.canopy-studio/canopy-studio.db`.

## Local settings and browser URLs

Selecting a worktree updates the browser URL to
`/worktrees/<repository-id>?path=<worktree-path>`. Refreshing the page restores
that worktree and its current conversation. Browser back and forward navigation
also switch worktrees.

Use the settings button at the bottom of the left sidebar to edit the local
environment configuration. Configuration is available only from the Canopy Studio
Studio host. Saved credentials are never returned to the browser, and most
changes take effect after the service or desktop app restarts.

Canopy Studio starts Codex app-server in yolo mode by default, equivalent to
`codex --yolo app-server --listen stdio://`. This disables Codex sandboxing
for agent commands. Set `CANOPY_STUDIO_CODEX_YOLO=false` before starting Canopy Studio to
restore the normal `workspace-write` sandbox.

## Voice input

The conversation composer supports Aliyun NLS real-time speech recognition
on desktop, Electron, and mobile. Configure these variables on the Canopy Studio
host:

```powershell
$env:CANOPY_STUDIO_ALIYUN_APP_KEY="..."
$env:CANOPY_STUDIO_ALIYUN_ACCESS_KEY_ID="..."
$env:CANOPY_STUDIO_ALIYUN_ACCESS_KEY_SECRET="..."
$env:CANOPY_STUDIO_ALIYUN_NLS_REGION="cn-shanghai"
```

The AccessKey stays on the host. The browser receives only a short-lived NLS
token. Microphone access requires HTTPS, except on browser-recognized secure
localhost origins. Set `CANOPY_STUDIO_ALIYUN_NLS_GATEWAY` only when using a different
Aliyun NLS gateway.

To access Canopy Studio from another computer on the same trusted LAN, run:

```powershell
pnpm start:lan
```

The startup log prints the available LAN URLs. Windows Firewall must allow
inbound TCP traffic on port `4310` for the active network profile. Prefer
restricting the rule to the trusted LAN subnet. LAN mode currently has no
device authentication, so do not expose port `4310` directly to the public
internet.

If the page is still unreachable from another computer, run this once in an
elevated PowerShell and replace the subnet when the LAN changes:

```powershell
New-NetFirewallRule `
  -DisplayName "Canopy Studio LAN 4310" `
  -Direction Inbound `
  -Action Allow `
  -Protocol TCP `
  -LocalPort 4310 `
  -Profile Public `
  -RemoteAddress <trusted-subnet>/24
```

The React web app is responsive and is the same UI loaded by Electron. It is
ready to run in a phone browser, but public network exposure is intentionally
disabled in this first slice until device pairing, authentication, and device
revocation are implemented.

To launch the Electron shell while the web server is running:

```powershell
pnpm dev:desktop
```

If the Electron runtime download stalls, install it through the mirror once:

```powershell
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
pnpm --filter @canopy-studio/desktop exec install-electron
```

## Codex protocol

The TypeScript bindings under `packages/codex-protocol/src/generated` are
generated from the installed Codex CLI:

```powershell
pnpm codex:generate
```

The generated files are version-specific and should be regenerated whenever
the supported Codex CLI version changes.

## Useful commands

```powershell
pnpm typecheck
pnpm test
pnpm build
pnpm release:win
```

`CANOPY_STUDIO_CODEX_BIN` can point at a specific Codex executable. On Windows, Canopy Studio
also resolves the npm `codex.cmd` wrapper and launches its underlying Node entry
point without going through a shell.
