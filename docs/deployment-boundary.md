# Canopy Studio 本机与公有云功能边界及部署方案

| 项目 | 内容 |
| --- | --- |
| 文档版本 | v0.1 |
| 状态 | 目标架构与部署基线 |
| 更新日期 | 2026-11-29 |
| 核心决策 | 所有业务、数据与执行在本地；云端只做反向 TCP 路由 |
| 关联文档 | [Canopy Studio 产品设计文档](./product-design.md) |

## 1. 决策摘要

Canopy Studio 采用本地优先架构。桌面端、手机 Web、账号、设备认证、SQLite、Git、Codex app-server 和全部开发数据都位于本机。

公有云只部署开源隧道服务端 `frps`，将公网 TCP 连接转发到本机已建立的反向隧道。云端：

- 不运行 Codex。
- 不承载 Canopy Studio Web。
- 不提供业务 API。
- 不保存账号或对话。
- 不终止手机与本机之间的 TLS。
- 不记录 prompt、命令或代码。

该方案使 Canopy Studio 在云端故障时仍可正常本地使用。

## 2. 组件边界

| 组件 | 所在位置 | 来源 | 职责 |
| --- | --- | --- | --- |
| Electron | 本机 | 自研 | 桌面窗口、托盘和系统集成 |
| React Web | 本机 | 自研 | 桌面和手机共用 UI |
| `agentd` | 本机 | 自研 | API、WebSocket、SQLite、认证和业务编排 |
| Codex app-server | 本机 | Codex CLI | thread、turn、工具和事件 |
| Git | 本机 | 开源 | 仓库和 worktree |
| SQLite | 本机 | 本机文件 | 仓库、worktree 偏好、设备和设置 |
| Caddy | 本机 | 开源 | HTTPS、WSS、本地反向代理和证书 |
| `frpc` | 本机 | 开源 | 主动连接云端，建立反向隧道 |
| `frps` | 公有云 | 开源 | 接收隧道并转发公网 TCP |
| DNS | 域名服务商 | 外部 | 将域名指向云服务器 |

云端不包含数据库、对象存储、Redis、业务容器或模型服务。

## 3. 代码包结构

代码结构遵循以下原则：

- 本机执行和业务逻辑是工作区主应用。
- 云端没有自研业务应用。
- 协议、存储、认证和远程访问使用独立 package。
- Web 只依赖共享 contracts，不直接依赖本机 Node 实现。
- Electron 只负责桌面壳，不承载业务逻辑。

目标结构：

```text
apps/
├── agentd
│   └── src/
│       ├── app.ts
│       ├── routes/
│       ├── services/
│       ├── ws/
│       └── runtime/
├── desktop
│   └── src/
│       ├── main/
│       ├── preload/
│       └── tray/
└── web
    └── src/
        ├── app/
        ├── features/
        ├── components/
        └── lib/

packages/
├── config
├── contracts
├── storage
├── auth
├── remote-access
├── codex-protocol
├── codex-client
└── git-service

infra/
├── local/
│   ├── caddy/
│   └── frpc/
└── cloud/
    ├── frps/
    └── systemd/
```

依赖方向：

```text
web ───────────────→ contracts

agentd ────────────→ config
   ├───────────────→ contracts
   ├───────────────→ storage
   ├───────────────→ git-service
   ├───────────────→ codex-client
   └───────────────→ services / ws

storage ───────────→ contracts
auth ──────────────→ storage / contracts
remote-access ─────→ config
codex-client ──────→ codex-protocol
git-service ───────→ contracts
```

`infra/cloud` 只包含开源 `frps` 配置、systemd unit 和部署说明，不属于 pnpm
workspace，也不存在云端业务包。

第一阶段包结构调整已完成：

- `@canopy-studio/config`：集中处理环境变量和路径。
- `@canopy-studio/storage`：SQLite migration、仓库、worktree 偏好、设备和设置。
- `@canopy-studio/auth`：配对码、设备令牌哈希和权限 scope 基础能力。
- `@canopy-studio/remote-access`：frpc/Caddy 配置生成和日志脱敏。
- `agentd`：拆分为 app、routes、services 和 ws。
- `infra/local`、`infra/cloud`：本机和云端部署模板。

仍需后续完成：

- `agentd` 接入真实的设备认证 middleware。
- `remote-access` 增加 frpc/Caddy 子进程 supervisor。
- Web 按 repository、worktree、conversation 和 remote-access 功能拆分。
- Electron 改为 TypeScript main/preload/tray。

## 4. 功能职责表

| 功能 | 本机 | 公有云 |
| --- | --- | --- |
| Git 仓库和 worktree | 全部负责 | 不参与 |
| Codex 执行 | 全部负责 | 不参与 |
| conversation 历史 | SQLite/Codex 本地保存 | 不保存 |
| Web UI | 本机提供 | 只转发 |
| HTTP API | 本机处理 | 不解析 |
| WebSocket | 本机处理 | 只转发 TCP |
| 登录与设备配对 | 本机处理 | 不可见 |
| 审批 | 本机与用户设备处理 | 不可见 |
| TLS 终止 | 本机 Caddy | 不终止 |
| 路由与 NAT 穿透 | `frpc` | `frps` |
| 防火墙和带宽 | 本机网络 | 云安全组 |
| 备份 | 本机负责 | 无业务数据可备份 |

## 5. 目标拓扑

```text
手机浏览器
    │
    │ https://canopy-studio.example.com
    │ WSS over TLS
    ▼
公有云公网 IP
  :443
    │
    │ frps 原样转发 TCP，不解析 HTTP
    ▼
本机 frpc
    │
    ▼
本机 Caddy :8443
    │ TLS 在本机终止
    ▼
本机 agentd :4310
    ├── React Web
    ├── HTTP API
    ├── WebSocket
    ├── SQLite
    ├── Git Service
    └── Codex app-server
```

桌面端不依赖公网：

```text
Electron / 桌面浏览器
    │
    ▼
127.0.0.1:4310
```

## 6. 网络与端口

### 6.1 云服务器

| 端口 | 协议 | 来源 | 用途 |
| --- | --- | --- | --- |
| 443 | TCP | 公网 | 手机 HTTPS/WSS 入口 |
| 7000 | TCP | 公网或限制来源 | frpc 控制连接 |
| SSH | TCP | 管理员 IP | 运维 |
| 4310 | - | 不开放 | 本机 Agent 端口 |
| 8443 | - | 不开放 | 本机 Caddy 端口 |

安全组只允许必要端口。`frpc` 控制端口必须使用高强度令牌和 TLS。

### 6.2 本机

| 端口 | 绑定地址 | 用途 |
| --- | --- | --- |
| 4310 | `127.0.0.1` | Canopy Studio Agent |
| 8443 | `127.0.0.1` 或管理网卡 | Caddy HTTPS |
| 出站 7000 | 动态 | 连接 `frps` |

`agentd` 不应直接监听公网 IP。

## 7. TLS 与隐私边界

### 7.1 推荐模式：本机终止 TLS

- `canopy-studio.example.com` 的证书和私钥保存在本机。
- Caddy 在本机监听 `8443`。
- 手机与本机之间执行 TLS。
- `frps` 和 `frpc` 只转发 TCP 字节。
- 云端内存和日志中没有 Canopy Studio HTTP 请求明文。

云端仍可观察：

- 源 IP
- 目标端口
- 连接时间
- 流量大小
- 持续时长
- 加密流量模式

这些属于无法避免的网络元数据。

### 7.2 不推荐的降级模式

以下模式应避免：

- 云端 Caddy 终止 TLS 后以 HTTP 转发到本机。
- 云端解析 WebSocket 消息。
- 云端保存 access log 中的 URL 和 query。
- 使用长期固定 token 代替设备认证。

这些模式会让云端接触经过解密的业务流量，违背“所有东西在本地”的目标。

### 7.3 证书签发

推荐在本机使用 DNS-01 challenge：

1. 域名解析指向云服务器。
2. 本机 Caddy 使用 DNS 服务商 API 完成自动签发。
3. 证书私钥只保存在本机。
4. 续期由本机 Caddy 自动完成。

DNS API 凭据不得上传到云端。

## 8. 公网入口安全门槛

当前 `agentd` 是 loopback 开发服务，**在完成设备认证前不得开启公网隧道**。

上线前至少满足：

- 禁止匿名访问。
- 支持一次性配对码或二维码。
- 设备令牌可撤销。
- Cookie 设置 `Secure` 和 `HttpOnly`。
- WebSocket 使用短时票据。
- 校验 Origin 和 Host。
- 限制登录尝试。
- 限制消息大小和连接数。
- 高风险审批需要明确确认。
- 不在日志中输出敏感正文。

## 9. 云端部署方案

### 9.1 前置条件

- Linux 云服务器，建议 Ubuntu 24.04 LTS 或 Debian 稳定版。
- 公网 IPv4，建议可配置 IPv6。
- 一个域名。
- 可修改 DNS A/AAAA 记录。
- 建议 1 vCPU、1 GB RAM 起；带宽按使用量选择。
- 不需要 GPU。
- 如果服务器和域名位于中国大陆，部署前需要确认 ICP 备案及云厂商要求。

### 9.2 推荐软件

- `frps`：反向 TCP 隧道服务端。
- systemd：进程守护和开机启动。
- 云安全组：端口控制。
- 可选 Prometheus node exporter 或轻量监控 agent。

不需要在云端安装 Caddy、PostgreSQL、Redis 或 Node.js 业务服务。

### 9.3 云端参考配置

以下配置为结构示意，实际字段以锁定的 frp 版本文档为准：

```toml
# /etc/canopy-studio/frps.toml
bindAddr = "0.0.0.0"
proxyBindAddr = "0.0.0.0"
bindPort = 7000

auth.method = "token"
auth.token = "<从安全存储注入的高强度令牌>"

transport.tls.force = true

allowPorts = [
  { single = 443 }
]
```

要求：

- 配置文件权限限制为 root。
- 不使用仓库中的固定 token。
- 令牌通过部署时生成并写入本机密码存储。
- 禁止普通用户申请任意 `remotePort`。
- `frps` 需要监听公网 `443`，建议通过 systemd 授予 `CAP_NET_BIND_SERVICE`，而不是以 root 运行。

systemd 关键配置示意：

```ini
[Service]
User=canopy-studio
ExecStart=/usr/local/bin/frps -c /etc/canopy-studio/frps.toml
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
Restart=always
RestartSec=3
```

### 9.4 云端启动流程

```text
1. 安装锁定版本的 frps
2. 写入 /etc/canopy-studio/frps.toml
3. 创建低权限系统用户或使用受控 systemd 服务
4. 开放安全组 443 和 7000
5. 启动 frps
6. 检查控制端口监听
7. 查看日志中无敏感内容
```

`frps` 只能转发本方案声明的端口，不能成为通用端口出租服务。

## 10. 本机部署方案

### 10.1 推荐组件

```text
%LOCALAPPDATA%\Canopy Studio\
├── app\
├── data\
│   └── canopy-studio.db
├── tunnel\
│   ├── frpc.toml
│   └── frpc.exe
└── logs\
```

### 10.2 启动顺序

```text
1. 启动 agentd
2. 启动 Caddy
3. 检查 127.0.0.1:4310/healthz
4. 检查本机 HTTPS
5. 启动 frpc
6. 等待 frps 连接成功
7. UI 显示“移动访问已开启”
```

关闭顺序相反。

### 10.3 Caddy 路由

示意：

```caddyfile
canopy-studio.example.com:8443 {
    reverse_proxy 127.0.0.1:4310
    tls {
        dns <provider> <credentials-from-local-secret-store>
    }
}
```

说明：

- 由本机 Caddy 处理证书。
- Cloud 不运行 Caddy。
- 手机访问 `https://canopy-studio.example.com`，云端将 TCP 转发到本机 `8443`。
- WebSocket 使用同源 `wss://canopy-studio.example.com/ws`。

### 10.4 frpc 参考配置

```toml
# %LOCALAPPDATA%\Canopy Studio\tunnel\frpc.toml
serverAddr = "canopy-studio.example.com"
serverPort = 7000

auth.method = "token"
auth.token = "<本机安全存储中的同一令牌>"

transport.tls.enable = true

[[proxies]]
name = "canopy-studio-https"
type = "tcp"
localIP = "127.0.0.1"
localPort = 8443
remotePort = 443
```

### 10.5 隧道管理器

Canopy Studio 需要开发一个本机管理器，负责：

- 生成并校验 `frpc.toml`。
- 安全保存和读取令牌。
- 启动和停止 `frpc`。
- 监控进程退出。
- 指数退避重启。
- 将在线状态显示到 Electron 和 Web UI。
- 捕获 stderr 但过滤敏感字段。
- 升级 frpc 二进制。
- 在用户关闭“移动访问”时停止隧道。

不得使用字符串拼接把任意用户输入写入 shell 命令。启动进程时使用参数数组，禁止 shell 展开。

## 11. 数据边界

### 11.1 本机数据

本机负责保存：

- Git 路径和 worktree 映射。
- Canopy Studio 的 worktree 偏好和 UI 设置。
- Codex thread ID 与启动配置的关联。
- 移动设备公钥和撤销状态。
- TLS 证书私钥。
- frp 认证令牌。
- 运行配置。

完整 conversation、消息、turn、item、命令输出和工具结果由本机 Codex
app-server 保存。Canopy Studio 不复制这些内容，详见
[存储架构](./storage-architecture.md)。

### 11.2 云端数据

云端可以保存：

- `frps` 配置。
- 运行日志中的连接和错误元数据。
- 操作系统和 frp 版本信息。

云端不得保存：

- 仓库内容。
- prompt 和 assistant 回复。
- Codex 历史。
- Codex 凭据。
- TLS 私钥。
- 设备长期令牌明文。

## 12. 失败与恢复

| 故障 | 影响 | 预期行为 |
| --- | --- | --- |
| 云服务器离线 | 手机无法访问 | 本地开发继续，UI 显示移动入口离线 |
| frps 重启 | 手机连接中断 | frpc 自动重连 |
| frpc 崩溃 | 手机无法访问 | 本机 supervisor 自动重启 |
| 本机离线/休眠 | 手机无法打开页面 | 手机显示连接失败 |
| Caddy 崩溃 | 本机 HTTPS 不可用 | supervisor 重启，本机开发可临时直连 loopback |
| 证书过期 | 手机出现证书警告 | 监控到期时间，Caddy 自动续期 |
| agentd 重启 | WebSocket 中断 | 客户端重连并从 SQLite 补齐事件 |
| app-server 退出 | 当前 turn 中断 | conversation 保留，下一次输入重新启动和 resume |

## 13. 可观测性

本机：

- `agentd` 健康检查。
- Codex app-server 进程状态。
- Caddy 证书到期时间。
- frpc 进程和连接状态。
- SQLite 文件大小和 WAL。
- 最近 turn 错误。

云端：

- frps 进程状态。
- 443 监听状态。
- 7000 控制连接数。
- 网络流量和带宽。
- 磁盘、CPU 和内存。

日志原则：

- 不记录 Authorization、Cookie、pairing code。
- 不记录请求正文。
- 不记录完整仓库路径到云端。
- 云日志保留时间尽量短。

## 14. 自定义开发清单

### 14.1 必须开发

1. 本机设备认证和配对。
2. 本机 HTTPS 前置服务配置。
3. 隧道配置生成与密钥管理。
4. frpc 进程生命周期管理。
5. 移动访问开关和状态 UI。
6. 重连和事件补齐。
7. 云端部署模板和安全检查脚本。

### 14.2 不需要开发

- 云端 Web 应用。
- 云端业务 API。
- 云端 conversation 数据库。
- 云端 Codex 执行器。
- 自有 TCP 隧道协议。

### 14.3 暂缓开发

- 自研 SNI L4 Router。
- 多租户账号系统。
- 多云节点调度。
- 团队共享。
- 原生移动端。

## 15. 上线验收清单

### 本机

- `agentd` 只监听 loopback。
- Caddy 证书有效并自动续期。
- `https://canopy-studio.example.com` 通过隧道加载本机 Web。
- WebSocket 可正常工作。
- 未配对设备无法访问 API。
- 撤销设备后现有会话立即失效。
- 云不可达时本地 UI 不受影响。
- 隧道崩溃后可自动恢复。
- 日志中无 prompt、代码和凭据。

### 云端

- 只运行 `frps` 和系统基础组件。
- 安全组只开放必要端口。
- frp token 非默认值。
- 不允许任意远程端口。
- SSH 限制来源。
- 无业务数据库和 Web 服务。
- 运行日志不包含应用正文。
- 磁盘无仓库和对话数据。

### 安全

- 公网入口强制 HTTPS。
- Cookie 为 `Secure` 和 `HttpOnly`。
- WebSocket 通过短时票据认证。
- 登录和配对有限流。
- 审批不会被自动接受。
- Codex 默认 `workspace-write`。
- 不使用 `danger-full-access` 作为默认配置。

## 16. 后续扩展

### 16.1 多用户

如果未来支持多用户，不应把云端改成保存对话的中心服务。可增加一层只读取 TLS ClientHello SNI 的 L4 Router：

```text
alice.canopy-studio.example.com
        │
        ▼
读取 SNI，不做 TLS 解密
        │
        ▼
alice 的本机反向隧道
```

Router 只依据域名选择加密连接，仍不接触明文。

### 16.2 多台电脑

每台本机建立独立隧道，并使用唯一 host ID。手机通过本地认证选择目标 Host。控制面和路由元数据可以放在本地或未来的轻量目录服务，但不保存 conversation。

### 16.3 端到端应用层加密

即使本机终止 TLS，仍可增加设备级端到端加密，以降低恶意代理或证书配置错误带来的风险。该项不是第一版上线前置条件，但协议应预留加密信封和版本字段。

## 17. 结论

Canopy Studio 不应建设一个承载用户数据的公共云后端。

当前最合适的分工是：

```text
本机：产品、业务、数据、认证和执行
云端：frps、防火墙、DNS 与带宽
```

云端使用成熟开源软件并只做配置，不需要专门开发业务功能。Canopy Studio 的定制开发集中在本机 Agent、设备安全、隧道进程管理和用户体验。

## 18. 相关依据

- [frp](https://github.com/fatedier/frp)
- [Caddy](https://caddyserver.com/docs/)
- [Codex App Server](https://learn.chatgpt.com/docs/app-server)
- [Git worktree](https://git-scm.com/docs/git-worktree)
