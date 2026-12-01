# Canopy Studio

Canopy Studio 是面向并行 Git 分支的 AI 编程工作台，核心理念是
**Parallel work, without parallel chaos**。

它会发现本地 Git worktree，并把各个分支上的 Codex 会话组织在同一个界面中，
不需要为每个 worktree 单独打开终端。

## 选择安装方式

| 方式 | 适合谁 | 是否需要 Node.js / pnpm |
| --- | --- | --- |
| 使用 Windows 安装包 | 直接使用 Canopy Studio 的用户 | 不需要 |
| 从源码运行 | 开发、调试或修改 Canopy Studio 的用户 | 需要 |

当前正式支持并验证的平台是 **Windows x64**。两种方式都把仓库、Codex
登录信息和会话保存在本机，不需要把项目上传到服务器。

## 方式一：使用 Windows 安装包

### 1. 安装本地依赖

安装 Canopy Studio 前，请先准备：

| 依赖 | 要求 | 官方文档 |
| --- | --- | --- |
| Windows | Windows 10/11 x64 | — |
| Git | 安装后终端中可执行 `git --version` | [Git 官方下载](https://git-scm.com/download/win) |
| Codex CLI | 包含 `app-server`，安装后终端中可执行 `codex --version` | [Codex CLI 安装文档](https://learn.chatgpt.com/docs/codex/cli) |
| Codex 登录 | 能正常创建 Codex 会话 | [Codex 登录文档](https://learn.chatgpt.com/docs/auth) |

安装包已经包含 Electron、`agentd` 和 Web UI，因此用户不需要安装 Node.js
或 pnpm。如果通过 npm 方式安装 Codex CLI，则该安装方式自身可能需要 Node.js。

在 PowerShell 中检查依赖：

```powershell
git --version
codex --version
codex app-server --help
codex login
```

`codex login` 只需在首次使用或登录失效时执行。完成后关闭并重新打开终端，
确保新安装的命令已经进入 `PATH`。

### 2. 下载并安装 Canopy Studio

打开 [GitHub Releases](https://github.com/lijianchen1986/canopy-studio/releases/latest)，
下载最新 Release 中的：

```text
Canopy-Studio-<版本号>-win-x64.exe
```

运行安装程序并按照提示完成安装。当前安装包尚未配置 Windows Authenticode
代码签名，首次运行可能出现“未知发布者”或 SmartScreen 提示。

不要只下载 `latest.yml`、`latest.json` 或 `.blockmap`，这些文件用于自动更新，
不能代替安装包。

### 3. 首次启动和配置

1. 启动 Canopy Studio。应用会在后台自动启动本地 `agentd` 服务。
2. 使用左侧的仓库入口选择或输入一个已有的本地 Git 仓库。
3. 创建或打开 worktree，然后新建 Codex 会话。
4. 如果应用提示找不到 Codex，确认终端中 `codex --version` 可以正常运行；
   如果 Codex 不在 `PATH` 中，在左下角“设置 → Codex 运行时”里填写可执行
   文件路径。

常用选项都在界面中配置，不需要手工编辑 `.env`：

- “设置 → Codex 运行时”：完全访问开关、Codex 可执行文件路径、日志级别。
- “设置 → 语音识别”：豆包语音识别 API Key。
- 保存后按界面提示重启 Canopy Studio，使修改生效。

本地数据保存在：

```text
%LOCALAPPDATA%\Canopy Studio\data\
```

日志、升级备份分别保存在同级的 `logs\` 和 `backups\` 目录。

#### 安全设置

Canopy Studio 默认使用 Codex yolo 模式，允许 Agent 命令绕过 Codex 沙箱。
日常使用不受信任的仓库时，建议在“设置 → Codex 运行时”关闭“允许 Codex
完全访问”，然后重启 Canopy Studio。

### 4. 后续升级

安装包会通过 GitHub Releases 检查更新：

```text
https://github.com/lijianchen1986/canopy-studio/releases/latest/download/
```

应用启动约 20 秒后检查一次，之后每 6 小时检查。新版本会先验证签名和安装包
SHA-256，再等待当前 Agent 任务结束并备份本地数据，最后提示重启安装。

也可以手动检查：点击左侧边栏底部的版本号（例如 `v0.1.2`）。如果没有新版本，
按钮会显示当前版本；发现新版本后会显示下载进度，下载完成时按钮会切换为
“重启并安装 Canopy Studio”。存在运行中的 Agent 任务时，更新会等待任务结束。

该按钮只存在于通过 Windows 安装包启动的 Electron 桌面版。使用 `pnpm dev`
打开的浏览器页面和手机浏览器没有 Electron 更新接口，版本号会显示为普通
文本且不能点击；源码用户请按下方“更新源码”操作。

## 方式二：从源码运行

### 1. 安装本地依赖

源码方式需要：

| 依赖 | 要求 | 官方文档 |
| --- | --- | --- |
| Windows | Windows 10/11 x64 | — |
| Git | 能克隆仓库并处理 worktree | [Git 官方下载](https://git-scm.com/download/win) |
| Node.js | 24 或更高版本 | [Node.js 官方下载](https://nodejs.org/en/download) |
| pnpm | 11，本项目锁定 `11.0.8` | [pnpm 官方安装文档](https://pnpm.io/installation) |
| Codex CLI | 包含 `app-server` | [Codex CLI 安装文档](https://learn.chatgpt.com/docs/codex/cli) |
| Codex 登录 | 能正常创建 Codex 会话 | [Codex 登录文档](https://learn.chatgpt.com/docs/auth) |

检查依赖：

```powershell
git --version
node --version
pnpm --version
codex --version
codex app-server --help
codex login
```

项目根目录的 `packageManager` 字段锁定了 pnpm 版本。Node.js 自带 Corepack 时，
可以执行：

```powershell
corepack enable
corepack prepare pnpm@11.0.8 --activate
```

如果当前 Node.js 安装不包含 Corepack，请按
[pnpm 官方安装文档](https://pnpm.io/installation)安装 pnpm 11。

### 2. 获取源码

推荐直接克隆仓库：

```powershell
git clone https://github.com/lijianchen1986/canopy-studio.git
Set-Location canopy-studio
```

也可以在 GitHub 页面点击 **Code → Download ZIP**，解压后进入项目根目录。

### 3. 安装依赖

```powershell
pnpm install --frozen-lockfile
```

项目已经提供可运行的默认配置，不需要复制或手工编辑 `.env`。启动应用后，
在左下角“设置”中配置 Codex 路径、完全访问开关、日志级别和语音识别即可。
默认数据保存在 `~/.canopy-studio/canopy-studio.db`，本机服务监听
`127.0.0.1:4310`。

### 4. 启动开发环境

```powershell
pnpm dev
```

浏览器打开：

```text
http://127.0.0.1:5173
```

`pnpm dev` 会同时启动 Web 开发服务器和本地 `agentd`。如果还需要 Electron
桌面窗口，再打开一个 PowerShell：

```powershell
pnpm dev:desktop
```

Electron 会连接正在运行的本地服务，因此需要先保持 `pnpm dev` 运行。

### 5. 以接近生产的方式启动

先构建全部应用，再启动本地服务：

```powershell
pnpm build
pnpm --filter @canopy-studio/agentd start
```

浏览器打开：

```text
http://127.0.0.1:4310
```

### 6. 更新源码

源码运行不依赖安装包的自动更新。获取新版本并重新安装依赖、构建：

```powershell
git pull --ff-only
pnpm install --frozen-lockfile
pnpm build
```

如果当前有本地修改，请先处理或暂存修改，再拉取上游代码。

## 移动端访问

当前没有独立的 Android 或 iOS 安装包。移动端使用与桌面端相同的响应式
React Web UI，通过手机浏览器访问本机 Canopy Studio。不需要在手机上填写
服务器地址或安装桌面运行时，Codex、Git、SQLite 和仓库仍然运行在电脑上。

### 当前可用：同一局域网直连

局域网直连适合手机和电脑连接同一个家庭或公司 Wi-Fi 的场景：

```text
手机浏览器
    │
    │ http://<电脑局域网 IP>:4310
    ▼
本机 agentd
    ├── React Web
    ├── HTTP API
    └── WebSocket
```

在电脑上启动局域网模式：

```powershell
pnpm start:lan
```

该命令会先构建 Web 和本地服务，再将 `agentd` 监听在 `0.0.0.0:4310`。在
Windows 中执行 `ipconfig`，找到当前 Wi-Fi 或以太网适配器的 IPv4 地址，例如
`192.168.1.20`。手机与电脑处于同一网络时，在手机浏览器打开：

```text
http://192.168.1.20:4310
```

如果电脑防火墙阻止访问，需要只为可信网段开放 TCP `4310`。以下示例将来源
限制为 `192.168.1.0/24`，请替换成实际网段。先执行
`Get-NetConnectionProfile` 确认当前网络已标记为 `Private`；不要把不可信的
公共网络直接改成专用网络：

```powershell
New-NetFirewallRule `
  -DisplayName "Canopy Studio LAN 4310" `
  -Direction Inbound `
  -Action Allow `
  -Protocol TCP `
  -LocalPort 4310 `
  -Profile Private `
  -RemoteAddress 192.168.1.0/24
```

使用限制：

- 电脑必须保持开机，Canopy Studio 必须保持运行，手机和电脑必须在同一网络。
- 当前局域网模式没有设备认证或访问控制，只允许在可信网络中临时使用。
- 禁止在路由器上把 TCP `4310` 转发到公网，也禁止让云服务器直接反代该端口。
- 局域网入口使用 HTTP 时，手机浏览器通常不允许使用麦克风，因此语音输入需要
  HTTPS；普通对话和文件操作不受影响。
- 当前安装包启动的服务仍只监听 `127.0.0.1`。现阶段局域网访问需要按“从源码
  运行”启动；安装包内置的移动访问开关仍待实现。

### 临时公网映射：使用 cpolar

当前可以使用 [cpolar](https://www.cpolar.com/) 把只监听本机的 Canopy Studio
临时映射到公网。启动安装版即可使用固定的本机端口 `4310`；源码用户先启动
固定端口服务：

```powershell
pnpm build
pnpm --filter @canopy-studio/agentd start
```

然后按 cpolar 官方文档安装客户端、注册账号并取得认证 Token：

- [cpolar 官方下载](https://www.cpolar.com/download)
- [cpolar 官方文档](https://www.cpolar.com/docs)
- [Windows 安装教程](https://www.cpolar.com/blog/how-do-windows-users-install-cpolar)

安装后配置 Token，并创建指向本地 `4310` 端口的 HTTP 隧道：

```powershell
cpolar authtoken <YOUR_AUTHTOKEN>
cpolar http 4310
```

命令输出中的 `Forwarding` 会包含 cpolar 提供的公网 HTTPS 地址。在手机浏览器
打开该地址，即可访问电脑上的 Canopy Studio。

使用 cpolar 时需要注意：

- 只能把它作为临时访问方式，不使用时及时关闭隧道。
- cpolar 由第三方提供服务，会终止公网 HTTPS 连接，因此流量在该服务处已经
  解密；它不同于“本机 Caddy 终止 TLS”的自建方案。
- Canopy Studio 当前还没有设备配对和访问鉴权。应尽量在 cpolar 控制台为隧道
  开启访问密码或 IP 白名单，不要公开分享公网地址。
- 电脑休眠、关机或关闭 Canopy Studio 后，手机将无法访问。
- 公网 HTTPS 地址可以满足手机麦克风对安全上下文的要求。

类似的隧道工具也可以使用，例如 [ngrok](https://ngrok.com/docs/getting-started/)
和 [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)。
它们同样应只用于临时测试，并开启其提供的访问控制能力。

### 自建 frps 长期方案（尚未开放）

需要长期固定域名，并且希望 TLS 仍然由本机终止时，可以使用仓库预置的
frpc/Caddy/frps 方案：

```text
手机浏览器
    │ https://canopy.example.com
    ▼
公网服务器 frps :443
    │ 只转发 TCP，不解析 HTTP
    ▼
本机 frpc
    ▼
本机 Caddy :8443
    │ TLS 在此终止
    ▼
本机 agentd :4310
```

各组件职责如下：

| 组件 | 部署位置 | 职责 |
| --- | --- | --- |
| `agentd` | 用户电脑 | Web、API、WebSocket、SQLite、Git 和 Codex |
| Caddy | 用户电脑 | HTTPS 证书和本地反向代理到 `127.0.0.1:4310` |
| `frpc` | 用户电脑 | 主动连接公网服务器，建立反向隧道 |
| `frps` | 公网服务器 | 接收隧道，将公网 `443` 转发到本机 Caddy |
| DNS | 域名服务商 | 将移动访问域名指向公网服务器 |

当前仓库不提供可直接使用的 Caddy/frpc/frps 部署模板。以下能力完成前，也不能
把这条链路直接开放到公网：

- 手机设备配对、令牌鉴权和设备撤销。
- WebSocket 票据鉴权、Origin/Host 校验和访问限流。
- 本机 Caddy 与 frpc 进程的启动、健康检查和自动重连。
- 应用内“移动访问”开关、隧道状态和错误提示。

在这些能力完成前，自建 frps 只能用于开发和联调，不能作为公开服务上线。
完整的安全门槛、端口、证书和云端部署步骤见
[本机与云端部署边界](./docs/deployment-boundary.md)。

## 可选：语音输入

语音输入使用豆包流式语音识别模型 2.0 的一句话识别接口。没有语音需求时
无需配置。

打开左下角“设置 → 语音识别”，只需填写
[豆包 API Key](https://docs.volcengine.com/docs/doubao-voice/unidirectional-streaming-automatic-speech-recognition-websocket?lang=zh)，
保存后按提示重启。模型、音频格式、网关和资源 ID 已使用推荐默认值，不需要
用户配置。已保存的 API Key 不会回显，也不应该手工写入 `.env` 文件。

API Key 只保存在运行 Canopy Studio 的本机。浏览器通过本机 `agentd` 代理连接
豆包语音服务，不会直接获得 API Key。麦克风访问要求 HTTPS，浏览器认可的
localhost 除外。

## 验证和构建

源码开发时常用命令：

```powershell
pnpm typecheck
pnpm test
pnpm check
pnpm build
```

Electron 运行时下载缓慢时，可以设置镜像后重新安装：

```powershell
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
pnpm --filter @canopy-studio/desktop exec install-electron
```

Codex 协议绑定由已安装的 Codex CLI 生成。升级 Codex CLI 后如协议不兼容，
执行：

```powershell
pnpm codex:generate
```

## 版本发布

维护者发布 Windows 更新时，应先同步根目录 `package.json` 和
`apps/desktop/package.json` 的版本，再执行：

```powershell
.\scripts\release-windows.ps1 `
  -PrivateKey <更新签名私钥路径> `
  -UpdateUrl https://github.com/lijianchen1986/canopy-studio/releases/latest/download/ `
  -Channel stable `
  -MinimumVersion 0.1.0 `
  -Notes "Release notes"
```

详细产物和上传顺序见 [Windows 部署与自动更新](./docs/windows-deployment.md)。

## 项目结构

- `apps/agentd`：本地 Fastify 服务、Codex 编排、API 和 WebSocket。
- `apps/desktop`：Electron 桌面壳。
- `apps/web`：桌面和移动浏览器共用的 React UI。
- `packages/config`：环境变量和路径配置。
- `packages/storage`：SQLite migration 和持久化。
- `packages/auth`：设备配对和令牌基础能力。
- `packages/remote-access`：Caddy 和 frpc 配置生成。
- `packages/codex-*`：Codex 协议和 app-server 客户端。
- `packages/git-service`：Git worktree 操作。

## 产品与架构文档

- [产品设计](./docs/product-design.md)
- [本机与云端部署边界](./docs/deployment-boundary.md)
- [存储架构](./docs/storage-architecture.md)
- [Windows 部署与自动更新](./docs/windows-deployment.md)
