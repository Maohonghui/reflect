# 发布与 GitHub 上传操作手册

这份手册记录 Reflect 的发布流程和本机已经做过的配置。目标：**只登录一次，之后发布不需要重复输入 GitHub 账号密码。**

## 1. 一次性登录（已完成，无需再操作）

本机已经安装：

- Git for Windows：`C:\Program Files\Git\cmd\git.exe`
- GitHub CLI：`C:\Program Files\GitHub CLI\gh.exe`

在 2026-12-21 已完成 GitHub 设备授权：

- GitHub 账号：`Maohonghui`
- 凭据保存位置：Windows 凭据管理器（`gh` keyring），不是仓库文件，也不是聊天记录
- 授权范围：`repo`、`read:org`、`gist`
- `gh` 获得的是可自动刷新的 expiring token；refresh token 约 6 个月有效
- 已执行 `gh auth setup-git --hostname github.com`，本机 git 访问 GitHub 时由 `gh auth git-credential` 自动提供凭据，push 不再询问密码

以后只有在新电脑、或 refresh token 过期/被吊销时，才需要执行一次登录：

```powershell
$env:PATH = "C:\Program Files\Git\cmd;C:\Program Files\GitHub CLI;$env:PATH"
gh auth login --hostname github.com --git-protocol https --web --skip-ssh-key
gh auth setup-git --hostname github.com
gh auth status
```

> **网络说明**：本机 GitHub 可以直接连接；系统代理 `127.0.0.1:7897` 偶尔会重置 GitHub OAuth/API 请求。因此默认不要设置 `HTTPS_PROXY`。如果某天直连不可用，再临时给当前终端设置：
>
> ```powershell
> $env:HTTPS_PROXY = 'http://127.0.0.1:7897'
> $env:HTTP_PROXY  = 'http://127.0.0.1:7897'
> ```
>
> 发布脚本默认直连；需要走系统代理时加 `-UseSystemProxy` 参数即可。
>
> 不要将 token 写入脚本、README、`.env` 或仓库中。本机凭据由 Windows 凭据管理器和 `gh` 管理。

## 2. 仓库与远端（已创建）

- 仓库：`https://github.com/Maohonghui/reflect`
- 当前可见性：**Public（公开）**。如需以后临时改为私有，可执行：

```powershell
gh repo edit Maohonghui/reflect --visibility private --accept-visibility-change-consequences
```

- 远端 `origin`：`https://github.com/Maohonghui/reflect.git`
- 默认分支：`main`
- 首次发布提交：`74ab032`（`chore: release Reflect v1.0.0`）
- 标签：`v1.0.0`，指向发布提交 `74ab032`

查看远端：

```powershell
git remote -v
git status --short --branch
```

## 3. 关于 GitHub Actions 工作流

当前本机 OAuth 登录只有 `repo`、`read:org`、`gist`，**没有 `workflow` 权限**。GitHub 会拒绝通过这类 OAuth 凭据推送 `.github/workflows/*.yml`，重新授权流程在本机也不稳定。因此：

- 本机发布不依赖 Actions，已由 `scripts\publish-release.ps1` 完整完成，**以后也不需要为了发布再授权**。
- 两套工作流模板保留在 `docs/ci-templates/ci.yml` 与 `docs/ci-templates/release.yml`，当前**未启用**。
- 如果以后想启用它们，不需要重新登录：在浏览器打开 GitHub 仓库网页版，用网页编辑器新建 `.github/workflows/ci.yml` 和 `.github/workflows/release.yml`，粘贴模板内容并提交即可（网页登录状态不需要 `workflow` OAuth scope）。
- 工作流模板已包含“若同标签 Release 已存在则跳过上传”的保护，不会覆盖本机发布的安装包。

## 4. 提交前检查

```powershell
git status --short
npm run typecheck
npm test
npm run build
node e2e/verify.mjs
```

不应提交的内容已写入 `.gitignore`：

- `node_modules/`、`out/`、`release/`、`dist/`、构建缓存
- `.e2e-data/`、`e2e/shots/`、`e2e/*.png`、`*.db`
- `.env`、`.env.local`、日志、coverage 与测试报告

发布包与校验文件通过 GitHub Release 附件分发，不提交进 git 历史。

## 5. 发布新版本（以后只需一条命令）

1. 修改 `package.json` 的 `version`（例如 `1.2.0`）并提交
2. 更新 `docs/releases/vX.Y.Z.md`
3. 准备好 Windows 安装包与 Android APK（`release/reflect-mobile-vX.Y.Z.apk`，由 `npm run apk:debug` 后复制自 `android/app/build/outputs/apk/debug/app-debug.apk`），然后构建并上传 Release（默认直连 GitHub）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\publish-release.ps1 -Repo Maohonghui/reflect -Tag v1.2.0
```

如果直连不可用，再改走系统代理（不需要重新登录）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\publish-release.ps1 -Repo Maohonghui/reflect -Tag v1.2.0 -UseSystemProxy
```

脚本会：

1. 定位已安装的 `gh` 与 `git`
2. 检查 `gh` 登录状态（不读取或打印 token）
3. 运行 `npm run typecheck`、`npm test`、`npm run dist`
4. 找到 `release/Reflect-Setup-*.exe` 与 `release/reflect-mobile-*.apk`（APK 可缺省），为每个产物生成 SHA-256 并写入 `release/SHA256SUMS.txt`
5. 创建或更新 GitHub Release 并上传安装包、APK 与校验文件（已存在同标签 Release 时用 `--clobber` 覆盖附件并刷新说明）

只校验现有安装包、不重新构建也不上传：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\publish-release.ps1 -SkipBuild -SkipRelease
```

## 6. 推送代码与标签（不再需要代理或登录）

```powershell
git push -u origin main
git push origin v1.2.0
```

由于工作流模板未放在 `.github/workflows/` 下，普通 `git push` 不会再触发 `workflow` scope 限制。发布新版本时推荐顺序：先运行发布脚本上传安装包，再 `git add` / `git commit` / `git tag` / `git push --follow-tags`。

## 7. 需要保护的机密

| 内容 | 保存位置 | 是否进入仓库 |
| --- | --- | --- |
| GitHub 登录凭据 | Windows 凭据管理器 + `gh` 配置目录 | 否 |
| DeepSeek API Key | 应用数据目录，经 Windows DPAPI 加密 | 否 |
| 真实用户数据 | `%APPDATA%\Reflect\data\reflect.db` | 否 |
| 演示数据/截图 | `.e2e-data/`、`docs/screenshots/` | 仅截图进入仓库；隔离测试库不进入 |

在新电脑发布：安装 Git 与 GitHub CLI，执行第 1 节登录；如果新网络必须走代理，发布时加 `-UseSystemProxy`。

## 8. 发布记录

- 2026-12-21：GitHub 设备授权完成（账号 `Maohonghui`，`repo` / `read:org` / `gist`），配置 git credential helper，之后由 `gh` 自动刷新凭据。
- 2026-12-21：真实 DeepSeek 最小对话连通性测试通过（未输出明文 Key，也未生成或保存真实报告）。
- 2026-12-21：创建 GitHub 仓库 `Maohonghui/reflect` 并推送 `main` 分支；随后经用户确认改为 **Public（公开）**。
- 2026-12-21：发布 **v1.0.0**：<https://github.com/Maohonghui/reflect/releases/tag/v1.0.0>
  - `Reflect-Setup-1.0.0.exe`，129,209,166 bytes，SHA-256 `0b8ad2428005108e0ae6d17d28c659fbe5b26fc1e662bfae8854a4a53553de2b`（GitHub 服务端 digest 与本地一致）
  - `SHA256SUMS.txt` 附件校验一致
  - 发布提交与标签：`74ab032` / `v1.0.0`
- 2026-12-21：发布 **v1.1.0**（桌面 + Android 手机版）：<https://github.com/Maohonghui/reflect/releases/tag/v1.1.0>（发布说明见 [releases/v1.1.0.md](releases/v1.1.0.md)）
  - `Reflect-Setup-1.1.0.exe`，131,115,911 bytes，SHA-256 `45965e438dd0fd946710a8efc3f5f4a56a89ecb36a0567abc01b033e287c8469`（GitHub 服务端 digest 与本地一致）
  - `reflect-mobile-v1.1.0.apk`，5,830,056 bytes，SHA-256 `1b987ba363895e51ea8de0782faa1ae1be7a74782ea6189c607cbca8841078d1`（GitHub 服务端 digest 与本地一致；Android debug 签名）
  - `SHA256SUMS.txt` 已上传并从 Release 下载复核，两个哈希与本地一致
  - 发布提交：`38954be`（`feat: release Reflect v1.1.0 with Android app and plaintext sync`）；标签：`v1.1.0`
- 2026-12-22：发布 **v1.2.0**（习惯系统、灵感箱、任务推进历史、Insight 对话、桌面全控件快捷键、手机直连 DeepSeek）：<https://github.com/Maohonghui/reflect/releases/tag/v1.2.0>（发布说明见 [releases/v1.2.0.md](releases/v1.2.0.md)）
  - `Reflect-Setup-1.2.0.exe`，131,171,067 bytes，SHA-256 `c379e710bca03f92e02113d36542a7788496d157a55eb68e5e555adf85156775`（GitHub 服务端 digest 与本地一致；未签名 NSIS 安装包）
  - `reflect-mobile-v1.2.0.apk`，5,878,970 bytes，SHA-256 `5718e79a1513041f3c8b6e816260014bdc9b62ecc335aaa2cbbb96576828a044`（GitHub 服务端 digest 与本地一致；Android debug 签名，versionName 1.2.0 / versionCode 3）
  - `SHA256SUMS.txt` 已上传，`sha256:e009c917ccd67f521c76ce60289851d253d05972921f775cb3aece21fd59d136` 与本地一致，内容与两个附件哈希一致
  - 发布提交：`c83611e`（`feat: release Reflect v1.2.0 with habits, insights and shortcuts`）；标签：`v1.2.0`
  - 验证：`npm run typecheck` 通过；`npm test` 8 个文件 108 项通过；桌面无头预览 20 项审计 / 509 个控件绑定通过；移动视口预览通过；`npm run dist`、`npm run apk:debug`、`apksigner verify`、`aapt2 dump badging` 均通过。真实 DeepSeek 调用与 Android 真机端到端未在本轮执行。
