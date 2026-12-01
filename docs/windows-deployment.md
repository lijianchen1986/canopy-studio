# Canopy Studio Windows 部署与自动更新

## 目标

第一版面向 Windows x64，每个用户在自己的电脑上安装 Canopy Studio。安装包内置
Electron、`agentd` 和 Web UI，不要求用户安装 Node.js 或 pnpm。

每位用户仍需自行准备：

- Git
- Codex CLI
- 自己的 Codex 登录状态

Canopy Studio 不打包 `.env`、Codex 登录信息、数据库或日志。

## 用户目录

```text
%LOCALAPPDATA%\Programs\Canopy Studio\  程序
%LOCALAPPDATA%\Canopy Studio\data\           SQLite
%LOCALAPPDATA%\Canopy Studio\config\         本机配置
%LOCALAPPDATA%\Canopy Studio\logs\           本地日志
%LOCALAPPDATA%\Canopy Studio\backups\        升级前备份
```

首次启动会创建 `config\canopy-studio.env`。语音识别和更新服务器等配置只写入本机，
不要复制其他用户的配置文件。

也可以在 Canopy Studio 左侧底部打开配置页，配置 Codex 安全选项、可选的 Codex
路径和语音识别。监听地址、端口、更新地址和内部目录只作为折叠的诊断信息
展示，不提供给普通用户修改。配置页只允许从本机访问，不会把已保存的
AccessKey 明文返回浏览器。保存后点击“重启 Canopy Studio”使配置生效。

## 更新服务器

配置示例：

```dotenv
CANOPY_STUDIO_UPDATE_URL=https://updates.example.com/canopy-studio/stable/
```

服务器目录建议如下：

```text
stable/
├── latest.yml
├── latest.json
├── latest.json.sig
├── Canopy-Studio-0.2.0-win-x64.exe
├── Canopy-Studio-0.2.0-win-x64.exe.blockmap
└── ...
```

`latest.yml` 和 blockmap 由 `electron-builder` 生成，供更新器下载安装包。
`latest.json` 和 `latest.json.sig` 是 Canopy Studio 自己的 Ed25519 签名清单。应用会：

1. 下载并验证签名清单。
2. 比较版本和最低可升级版本。
3. 下载安装包。
4. 再次校验安装包 SHA-256。
5. 等待所有 Agent 任务结束。
6. 备份数据并重启安装。

更新服务器只接收读取权限给普通用户，上传权限只给发布流程。`latest.json`
必须最后上传，避免发布过程中用户看到不完整的版本。

## 签名密钥

项目只提交公钥 `apps/desktop/update-public-key.pub`。私钥必须放在发布机或
CI Secret 中，不能放入仓库、更新服务器或普通共享目录。

仓库中不存在与该公钥配对的私钥，这是预期状态。公钥无法反推出私钥；发布机
或 CI 必须单独保存匹配的私钥。若当前公钥已找不到对应私钥，应在首次发布前
生成并替换为一对新密钥，避免发布时才发现无法签名。

当前开发阶段的私钥位于 `apps/desktop/update-private-key.pem`，已由
`.gitignore` 排除且不会被桌面安装包包含。正式发布时仍建议使用仓库外的安全
路径或 CI Secret。

生成新密钥：

```powershell
node scripts/canopy-studio-update.mjs keygen `
  --private-key D:\secure\canopy-studio-update-private.pem `
  --public-key apps/desktop/update-public-key.pub
```

替换公钥后必须发布一个新版本。旧版本内置的是旧公钥，不能验证新公钥签发的
清单。

## 发布

先更新根目录 `package.json` 的版本，然后执行：

```powershell
pnpm install --frozen-lockfile
.\scripts\release-windows.ps1 `
  -PrivateKey D:\secure\canopy-studio-update-private.pem `
  -UpdateUrl https://updates.example.com/canopy-studio/stable/ `
  -Channel stable `
  -MinimumVersion 0.1.0 `
  -Notes "Release notes"
```

脚本会运行完整构建、生成 NSIS 安装包、签名更新清单、校验安装包 SHA-256，
最终文件写入 `dist\windows`。

也可以使用 `.github/workflows/windows-release.yml` 在 Windows runner 上构建。
仓库需要配置：

- Secret `CANOPY_STUDIO_UPDATE_PRIVATE_KEY`：Ed25519 私钥 PEM 内容。
- Variable `CANOPY_STUDIO_UPDATE_URL`：生产更新目录的 HTTPS 地址。

工作流会上传安装包、blockmap、`latest.yml`、`latest.json` 和签名文件为
Actions artifact。随后将这些文件上传到云服务器对应渠道目录。

发布时上传 `Canopy-Studio-*-win-x64.exe`、`.blockmap`、`latest.yml`、`latest.json`
和 `latest.json.sig`。先上传版本文件，最后上传 `latest.json`、`latest.json.sig`
和 `latest.yml`。

## 无代码签名证书的边界

当前安装包没有 Authenticode 签名：

- 首次安装可能显示“未知发布者”或 SmartScreen 提示。
- 启用了 Smart App Control 或企业应用控制策略的电脑可能阻止运行。
- 不能保证 Windows 全程静默安装。
- Ed25519 清单签名保护后续更新完整性，但不能替代 Windows 发布者身份。

如果公司后续要求零 SmartScreen 提示或受控终端强制部署，必须补充 Windows
代码签名证书。

## 升级行为

- 启动 20 秒后检查一次，之后每 6 小时检查。
- 自动下载并验证新版本。
- 有运行中的 Agent 任务时进入等待状态。
- 所有任务结束后提示重启安装。
- 升级前备份最近使用的数据和配置，最多保留 5 份。
- 更新源必须是 HTTPS；仅允许本机 HTTP 用于开发测试。
