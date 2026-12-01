# Canopy Studio 产品设计文档

| 项目 | 内容 |
| --- | --- |
| 产品名称 | Canopy Studio |
| 中文名 | 待定 |
| 文档版本 | v0.1 |
| 状态 | 设计基线，允许随实现修订 |
| 更新日期 | 2026-11-29 |
| 关联文档 | [本机与公有云功能边界及部署方案](./deployment-boundary.md) |

## 1. 产品概述

Canopy Studio 是一个本地优先的 AI 开发工作台，用统一界面管理 Git worktree 和 Codex 对话，减少开发者频繁创建 worktree、打开多个终端、切换目录和手工恢复 Codex 会话的成本。

Canopy Studio 不替代 Codex，也不把 Codex 封装成难以控制的终端模拟器。Canopy Studio 通过 Codex app-server 管理独立的 conversation thread，并让每个 thread 明确绑定一个 worktree。

Canopy Studio 的桌面端、手机 Web、数据、账号、仓库和 Codex 执行全部位于用户本机。公有云只承担反向网络路由，不保存开发数据，不执行模型请求，也不承载业务 API。

## 2. 核心问题

当前以 Codex CLI 为核心的开发流程存在以下重复操作：

1. 手动执行 `git worktree add`，并维护目录和分支命名。
2. 为每个 worktree 打开独立命令行窗口。
3. 在多个终端之间切换，难以确认每个终端对应哪个分支。
4. 关闭终端后需要重新定位和恢复 Codex 会话。
5. 在家、公司或手机上很难安全地继续查看和操作本机开发任务。
6. 多个并行任务缺少统一的任务状态、审批和变更视图。

Canopy Studio 将这些操作收敛为：

```text
导入仓库 → 选择 worktree → 打开独立对话 → 持续交互
```

## 3. 目标用户

### 3.1 主要用户

高频使用 Codex CLI 的个人开发者或技术负责人，通常同时维护多个分支、修复或实验任务。

典型特征：

- 已经熟悉 Git 和 worktree。
- 已经使用 Codex CLI 并拥有有效登录。
- 愿意在本地运行代码，不希望仓库或凭据上云。
- 希望减少终端窗口和上下文切换。
- 偶尔希望通过手机查看进度、发送补充要求或处理审批。

### 3.2 次要用户

未来可能扩展到 2 至 5 人的小团队，但团队协作、共享仓库和云端执行不属于当前 MVP。

## 4. 产品原则

### 4.1 本地优先

源代码、Git 元数据、对话、SQLite、设备认证和 Codex 进程全部留在本机。公网服务只能转发加密流量。

### 4.2 Worktree 是开发隔离单位

每个 worktree 拥有独立路径和分支。Canopy Studio 不以“同一目录中的多个 chat”作为并行写开发的主要方式。

### 4.3 Conversation 是交互单位

每个 conversation 对应一个独立 Codex thread。一个 worktree 可以拥有多个 conversation。

### 4.4 协议优先，不模拟终端

Canopy Studio 以 app-server JSON-RPC、结构化事件和流式通知为基础，不通过 ANSI 屏幕内容推断 Codex 状态。

### 4.5 用户明确授权远程访问

默认只监听 `127.0.0.1`。开启手机访问必须经过显式操作、设备配对和可撤销授权。

### 4.6 安全默认值

- Codex 使用 `workspace-write` sandbox。
- 不默认使用 `danger-full-access`。
- 不在日志中记录 prompt、代码、命令输出或凭据。
- 不向云端提供 Codex 登录信息。

## 5. 核心概念

| 概念 | 定义 |
| --- | --- |
| Repository | 一个拥有共享 Git 元数据的代码仓库 |
| Worktree | Repository 的一个独立检出目录和分支状态 |
| Workspace | Canopy Studio 中的一个 worktree 工作空间 |
| Conversation | 一个用户可见的 Codex 对话页面 |
| Thread | Codex app-server 中的一个独立会话上下文 |
| Turn | 用户发送一次输入后 Codex 执行的一轮工作 |
| Approval | Codex 执行命令或修改文件前需要用户确认的请求 |
| Local Agent | 本机常驻的 Canopy Studio 服务，负责 Git、SQLite、认证和 Codex |
| Tunnel | 本机连接公有云并接收反向连接的安全通道 |
| Device | 已与一台本机 Host 配对的浏览器设备 |

对象关系：

```text
Repository
  └── Worktree
        └── Conversation
              └── Codex Thread
                    └── Turn
```

## 6. 产品目标

### 6.1 MVP 目标

1. 导入任意一个 Git checkout 后自动发现全部 worktree。
2. 在统一界面显示路径、分支、主工作树、detached 和脏状态。
3. 从 UI 创建新分支 worktree。
4. 点击 worktree 后打开一个新的空白 conversation 页。
5. 同时打开多个 conversation 标签页。
6. 通过 Codex app-server 创建、恢复和继续 thread。
7. 流式显示 assistant 文本、工具活动和错误。
8. 支持中断当前 turn。
9. 退出和重启后恢复 conversation 与 worktree 的关联。
10. 同一套响应式 Web UI 可运行在 Electron 和手机浏览器中。
11. 手机访问通过本机授权和公网 TCP 隧道完成。

### 6.2 当前阶段非目标

- 云端执行 Codex 或运行用户仓库。
- 替代 VS Code、JetBrains 等完整 IDE。
- 代码托管、Pull Request 或 CI 平台。
- 团队共享 conversation。
- 通用远程桌面或任意远程 Shell。
- 多租户账号和计费系统。
- 原生 iOS 或 Android App。
- 直接访问 Codex app-server 原始协议的公网 API。

## 7. 核心用户旅程

### 7.1 首次导入

1. 用户点击“添加仓库”。
2. 输入任意 checkout 的绝对路径。
3. Canopy Studio 调用 Git 获取主 checkout、公共 Git 目录和 worktree 列表。
4. 用户看到仓库下的所有 worktree。
5. 用户点击一个 worktree。
6. 点击 worktree 后直接进入新对话页，历史会话从历史入口选择。

验收标准：

- 不要求用户区分主仓库和 linked worktree。
- Windows 路径、空格和非 ASCII 目录可正确显示。
- detached HEAD 和 dirty 状态可识别。

### 7.2 开始一项开发任务

1. 用户点击 worktree。
2. Canopy Studio 打开该 worktree 的新对话草稿页。
3. 用户发送第一条消息。
4. 系统创建 Codex thread，并将 worktree 路径作为 `cwd`。
5. assistant 内容流式出现在页面。
6. 工具调用、审批和错误以结构化卡片展示。

### 7.3 并行开发

1. 用户为不同任务创建独立 worktree。
2. 每个 worktree 在侧边栏独立显示。
3. 用户可在多个 conversation 标签页之间切换。
4. 后台 turn 继续运行，未被查看的事件仍会保存。
5. 再次打开页面时补齐缺失事件。

### 7.4 手机继续工作

1. 本机开启“移动访问”。
2. Canopy Studio 启动 `frpc` 并显示公网域名。
3. 手机浏览器打开域名。
4. 用户通过扫码或一次性代码配对。
5. 手机加载本机提供的 Web UI。
6. 手机可查看 worktree、发送消息、停止 turn 和响应审批。
7. 用户可在本机撤销该设备。

### 7.5 应用恢复

1. 用户关闭页面或重启本机服务。
2. worktree 和 conversation 映射从本地 SQLite 恢复。
3. 再次发送消息时调用 `thread/resume`。
4. Codex 历史仍作为模型上下文来源。

## 8. 功能需求

| 编号 | 功能 | 优先级 | 状态 |
| --- | --- | --- | --- |
| F01 | 导入 Git checkout | P0 | 已实现 |
| F02 | 自动发现 worktree | P0 | 已实现 |
| F03 | 显示分支、路径、dirty、primary | P0 | 已实现 |
| F04 | 创建新分支 worktree | P0 | 已实现 |
| F05 | 点击 worktree 自动进入对话 | P0 | 已实现 |
| F06 | 新建多个 conversation | P0 | 已实现 |
| F07 | conversation 标签页切换 | P0 | 已实现 |
| F08 | app-server thread 创建和恢复 | P0 | 已实现 |
| F09 | 完整流式事件时间线 | P0 | 已实现基础版本 |
| F10 | Codex 历史恢复和实时事件重连 | P0 | 已实现基础版本 |
| F11 | 停止当前 turn | P0 | 已实现 |
| F12 | 历史 conversation 切换 | P1 | 已实现基础版本 |
| F13 | 命令和文件审批 UI | P1 | 已有协议和界面骨架 |
| F14 | Electron 桌面壳 | P1 | 已有基础壳 |
| F15 | 独立后台 daemon 和托盘 | P1 | 待实现 |
| F16 | 手机设备配对与撤销 | P1 | 待实现 |
| F17 | Caddy 本机 HTTPS | P1 | 待实现 |
| F18 | frpc 隧道管理 | P1 | 待实现 |
| F19 | conversation 搜索 | P2 | 待设计 |
| F20 | 完成通知 / Web Push | P2 | 待设计 |
| F21 | worktree 删除和安全清理 | P2 | 待实现 |
| F22 | worktree 初始化脚本 | P2 | 待设计 |
| F23 | 中文/英文界面切换 | P0 | 已实现 |
| F24 | 深色/浅色皮肤切换 | P0 | 已实现 |
| F25 | 仓库路径手动输入与桌面目录选择 | P0 | 已实现 |
| F26 | 工作树修改列表与文件 diff | P0 | 已实现 |
| F27 | 工作树分支合并到指定本地分支 | P0 | 已实现 |

## 9. 信息架构

```text
┌────────────────────┬─────────────────────────────────────────────┐
│ Canopy Studio             │ conversation tabs                           │
│ Add repository     ├─────────────────────────────────────────────┤
│                    │ repository / branch / worktree status       │
│ Repository         ├─────────────────────────────────────────────┤
│   worktree A       │                                             │
│   worktree B       │ Message history                             │
│   worktree C       │ Tool activity                               │
│                    │ Approval cards                              │
│ Conversation       │                                             │
│   history          ├─────────────────────────────────────────────┤
│                    │ Composer                                    │
│ Local agent status │                                             │
└────────────────────┴─────────────────────────────────────────────┘
```

手机布局：

- 左侧边栏改为抽屉。
- 顶部保留 conversation tab。
- 正文全屏显示对话。
- 审批使用醒目的卡片或底部面板。
- History 入口保留在 worktree header。

## 10. 交互与状态模型

### 10.1 Conversation 状态

```text
idle
  └── turn.started → running
        ├── turn.completed → idle
        ├── failed → error
        ├── interrupted → idle
        └── approval.requested → waiting_approval
```

UI 至少区分：

- 正在思考
- 正在执行工具
- 等待审批
- 已完成
- 已失败
- 已中断

### 10.2 并发规则

- 一个 worktree 可以拥有多个 conversation。
- 不同 worktree 可以并行运行 Codex turn。
- 同一 worktree 默认只允许一个会写文件的 turn。
- 第二个写任务进入排队或提示用户新开 worktree。
- 只读查询、查看历史和审批不占用写锁。

### 10.3 输入行为

- Enter 发送。
- Shift+Enter 换行。
- 运行中可停止。
- 后续版本支持向当前 turn 追加指导。
- 弱网下发送接口需要幂等键，防止重复 turn。

## 11. Codex 集成设计

Canopy Studio 使用 `codex app-server`，原因包括：

- 官方用于构建富客户端。
- 支持 thread 历史、恢复、审批和流式事件。
- 比 `codex exec` 更适合持续交互。
- 比 PTY 和 xterm 屏幕解析更稳定。

当前映射：

```text
Canopy Studio Conversation 1 ↔ Codex Thread 1
```

当前由一个 app-server 管理多个 thread。若后续需要更强故障隔离，可以按 worktree 或 conversation 启动独立 app-server。

### 11.1 版本策略

- 记录当前支持和测试的 Codex CLI 版本。
- 从安装版本生成 TypeScript 协议。
- 协议变更通过独立 adapter 处理。
- CLI 升级后必须运行 thread 创建、消息、恢复、中断和审批冒烟测试。

app-server 和远程 WebSocket 能力仍属于实验性接口，因此产品不得把内部协议直接暴露给公网客户端。

## 12. 安全与权限

### 12.1 默认边界

- `agentd` 默认绑定 `127.0.0.1:4310`。
- Codex 默认使用 `workspace-write`。
- 不默认跳过审批或沙箱。
- 不读取或复制 Codex `auth.json`。

### 12.2 远程访问

开放移动访问前必须完成：

- 本机管理员认证。
- 二维码或一次性代码配对。
- 设备令牌和设备撤销。
- WebSocket 短时票据。
- Origin 和 Host 校验。
- 速率限制。
- 高风险审批二次确认。

### 12.3 数据原则

- 云服务器不保存 transcript。
- 云服务器不保存 Codex 凭据。
- 云服务器不记录 prompt 和命令输出。
- TLS 在本机终止。
- 云端只能看到连接元数据和加密流量。

## 13. 非功能需求

| 类别 | 要求 |
| --- | --- |
| 本地可用性 | 公网隧道或云端故障不得影响本机开发 |
| 恢复能力 | 页面关闭、网络中断和 app-server 重启后可恢复 |
| 响应性 | 本机 UI 操作应即时反馈，不等待模型响应 |
| 数据一致性 | Codex thread 保存对话事实；SQLite 只保存 Canopy Studio 业务状态 |
| 可观测性 | 记录结构化运行日志，不记录敏感正文 |
| 可升级性 | Codex 协议和 Canopy Studio API 都应有版本适配 |
| 可移植性 | 第一阶段支持 Windows，后续兼容 macOS |

## 14. 成功指标

MVP 可关注：

- 从导入仓库到发送第一条消息的耗时。
- 每次任务减少的终端操作次数。
- conversation 恢复成功率。
- turn 中断和失败后的可恢复率。
- 手机断线重连后事件补齐成功率。
- 公开入口未授权访问拦截率。
- 本地崩溃和 app-server 异常退出次数。

不把 token 数、消息数或工作时长作为核心指标。

## 15. 当前实现快照

已完成：

- pnpm monorepo。
- 配置、SQLite 存储、认证基础和远程访问配置模块。
- `agentd` 的 routes、services 和 ws 分层。
- 本机与云端基础设施配置目录。
- React 响应式 Web UI。
- Electron 基础壳。
- Fastify 本机 Agent。
- Git worktree 发现和创建。
- app-server JSON-RPC 客户端。
- 多 conversation 标签和历史。
- WebSocket 流式事件。
- SQLite 仅保存仓库、worktree 偏好和 UI 设置。
- Codex app-server thread 列表和历史恢复。
- 当前连接的实时事件广播。
- assistant、reasoning、命令输出、文件 diff 和工具活动时间线。
- 中文与英文界面切换，默认中文并持久化语言选择。
- 深色与浅色皮肤切换，默认深色并持久化主题选择。
- 仓库导入支持手动路径输入和 Electron 原生目录选择。
- [存储职责说明](./storage-architecture.md)。

尚未完成：

- 本机设备认证和配对。
- Caddy 本机 HTTPS。
- frpc 隧道生命周期管理。
- 独立后台 daemon 和系统托盘。
- 正式审批策略和用户输入请求。
- 写操作并发控制和 turn 幂等。
- worktree 写锁和队列。
- 安装包、签名和自动更新。

## 16. 路线图

### 阶段 A：本机稳定可用

- worktree 管理完善。
- conversation 恢复和并发规则。
- 审批与用户输入。
- 独立 daemon、托盘和启动流程。
- 本地安装包。

### 阶段 B：安全移动访问

- 本机账号和设备配对。
- Caddy HTTPS。
- frpc/frps 部署模板。
- 手机浏览器验证。
- 断线重连和通知。

### 阶段 C：产品化

- 多设备管理。
- conversation 搜索和导出。
- 多平台安装。
- 更强的 Codex 版本兼容测试。
- 如未来扩展到多人，再评估 SNI L4 Router 和端到端应用加密。

## 17. 风险与待决问题

| 风险或问题 | 影响 | 当前策略 |
| --- | --- | --- |
| app-server 接口实验性 | 升级可能改变字段或方法 | 固定版本、生成协议、适配层、冒烟测试 |
| 同 worktree 并发写 | 文件互相覆盖 | 单写 turn 锁 |
| 同分支不能多 worktree 检出 | 创建可能失败 | UI 明确提示并禁止重复分支 |
| 新 worktree 缺少 node_modules 和 .env | 无法立即运行 | 后续支持 setup hook 和 `.worktreeinclude` |
| 手机后台挂起 | WebSocket 断开 | 本机持久化事件，重连补齐 |
| 公网入口被扫描 | 未授权访问 | 配对、限流和默认关闭 |
| 本地电脑休眠或离线 | 手机无法打开页面 | 明确显示 Host offline |

待决：

- 中文产品名。
- 首次使用的账号模型。
- 是否把应用层端到端加密纳入第一阶段移动访问。
- Windows 安装与后台自启方式。
- 是否支持 Codex 以外的 Agent。

## 18. 相关依据

- [Codex App Server](https://learn.chatgpt.com/docs/app-server)
- [Codex SDK](https://learn.chatgpt.com/docs/codex-sdk)
- [Git worktree](https://git-scm.com/docs/git-worktree)
