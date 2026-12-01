# Canopy Studio 存储架构

| 项目 | 内容 |
| --- | --- |
| 状态 | 实现基线 |
| 更新日期 | 2026-11-29 |
| 核心决策 | Codex 保存对话，Canopy Studio 保存工作台业务数据 |
| 关联文档 | [产品设计](./product-design.md) / [部署边界](./deployment-boundary.md) |

## 1. 决策

Canopy Studio 不复制 Codex 的会话存储，也不重新实现 Codex 的 turn/item 投影。

```text
Codex app-server
├── thread
├── turn
├── item
├── 消息正文
├── 命令和输出
├── 工具调用
├── 文件修改
├── 审批结果
├── 模型上下文
└── 会话恢复

Canopy Studio SQLite
├── 导入的仓库
├── worktree 启动偏好
├── Canopy Studio UI 设置
├── 未来设备配对数据
└── 未来本地认证状态
```

Canopy Studio 只保存“Codex 不知道或不负责管理”的数据。

## 2. Codex 已是权威会话存储

持久化 Codex thread 会保存 conversation 所需的完整信息。Canopy Studio 通过
app-server 读取和订阅：

```text
thread/start
thread/list
thread/read
thread/resume
thread/turns/list
thread/items/list
turn/start
turn/interrupt
```

对话重新打开时，Canopy Studio 从 Codex thread history 恢复内容。Canopy Studio 停止或升级
不会导致对话历史丢失。

## 3. Canopy Studio SQLite schema

### `repositories`

Canopy Studio 导入的仓库：

```text
id
name
root_path
common_dir
created_at
```

### `worktree_preferences`

每个 worktree 的 Canopy Studio 偏好：

```text
worktree_path
last_thread_id
launch_profile
model
sandbox
approval_policy
updated_at
```

这些字段用于下次打开时恢复用户选择，不替代 Codex thread 自己的配置。

### `settings`

Canopy Studio 页面和本地产品设置：

```text
key
value
updated_at
```

### `devices` / `pairing_sessions`

为未来本地移动访问预留。当前本地阶段不启用。

### `_canopy_studio_migrations`

记录已经执行的 schema migration，并通过 `PRAGMA user_version` 判断数据库版本。

## 4. 不再存储的内容

活动 schema 不再创建以下对话数据：

- user message 正文。
- assistant message 正文。
- assistant delta。
- command stdout/stderr。
- 工具调用结果。
- 文件 diff。
- turn/item 完整事件。
- Codex 模型上下文。

旧版本中的 `conversations` 和 `events` 表在迁移时重命名为：

```text
legacy_conversations_v0
legacy_events_v0
```

迁移不会立即删除用户数据，但新代码不会读取这些表。确认新版本稳定后可以另做
显式清理。

## 5. 实时输出与历史恢复

### 活跃 turn

```text
Codex app-server notification
        ↓
Canopy Studio agentd 内存 EventHub
        ↓
WebSocket
        ↓
浏览器时间线
```

实时事件不写入 SQLite。

### 重新打开或断线重连

```text
thread/read
thread/items/list
        ↓
转换为 UI timeline
        ↓
浏览器恢复完整内容
```

Codex 是完整历史的来源。Canopy Studio 只在内存中保存当前连接需要的事件。

## 6. 已有 Codex CLI 会话

Canopy Studio 使用：

```json
{
  "method": "thread/list",
  "params": {
    "cwd": "<worktree-path>",
    "sortKey": "updated_at",
    "sortDirection": "desc",
    "sourceKinds": ["cli", "vscode", "appServer"]
  }
}
```

因此已有 CLI 会话可以直接显示并恢复，不需要迁移 Codex 内部数据库。

## 7. 不读取 Codex 内部存储

以下文件属于 Codex 内部实现，版本可能变化：

```text
~/.codex/state_5.sqlite
~/.codex/thread_history_1.sqlite
~/.codex/sessions/**/*.jsonl
~/.codex/history.jsonl
```

Canopy Studio 不直接读取、修改或复制它们。所有读取通过 app-server 完成。

## 8. CODEX_HOME

Canopy Studio 必须继承用户现有 Codex 环境并使用同一个 `CODEX_HOME`：

```text
~/.codex
```

这样通过 CLI 创建的会话、登录状态和配置才能被 Canopy Studio 发现。Canopy Studio 不应默认
创建隔离的 Codex home。

## 9. 数据恢复规则

1. Codex thread 存在，Canopy Studio 展示完整历史。
2. Codex thread 被归档，Canopy Studio 将其从普通列表移除。
3. Codex thread 被删除，Canopy Studio 不再尝试恢复。
4. Canopy Studio 数据库丢失，只影响仓库导入、偏好和页面状态，不影响 Codex 对话。
5. Codex 历史丢失但 Canopy Studio 数据库存在，Canopy Studio 不伪造对话内容。

## 10. 后续扩展

本地移动访问仍可使用该模型：

- 手机请求最终转发到本机 app-server。
- 对话内容仍只由 Codex 保存。
- SQLite 只增加设备、配对和移动端 UI 状态。
- 需要离线缓存时，缓存必须标记为可重建，不作为事实来源。

## 11. 依据

- [Codex App Server](https://learn.chatgpt.com/docs/app-server)
- [Codex 本地配置和状态](https://learn.chatgpt.com/docs/config-file/config-basic)
