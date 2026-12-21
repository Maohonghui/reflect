# 发布与 GitHub 上传操作手册

这份手册记录 Reflect 的发布流程和本机已经做过的配置。目标：**只手动登录一次，之后发布不需要重复输入 GitHub 账号密码。**

## 1. 一次性登录（已完成）

本机已经安装：

- Git for Windows：`C:\Program Files\Git\cmd\git.exe`
- GitHub CLI：`C:\Program Files\GitHub CLI\gh.exe`

在 2026-12-21 已完成 GitHub 设备授权：

- GitHub 账号：`Maohonghui`
- 登录方式：`gh auth login --hostname github.com --git-protocol https --web --skip-ssh-key`
- 凭据保存位置：Windows 凭据管理器（`gh` keyring），不是仓库文件，也不是聊天记录
- 授权范围：`repo`、`read:org`、`gist`
- `gh` 获得的是可自动刷新的 expiring token；refresh token 约 6 个月有效
- 已执行 `gh auth setup-git --hostname github.com`，本机 git 访问 GitHub 时由 `gh auth git-credential` 提供凭据

以后新机器或登录失效时，只需要执行一次：

```powershell
$env:PATH = "C:\Program Files\Git\cmd;C:\Program Files\GitHub CLI;$env:PATH"
gh auth login --hostname github.com --git-protocol https --web --skip-ssh-key
gh auth setup-git --hostname github.com
gh auth status
```

> 本机网络必须经过系统代理才能访问 GitHub。当前系统代理是 `127.0.0.1:7897`；`gh` 和 `git` 不一定自动读取 Windows 系统代理，所以命令前可以设置：
>
> ```powershell
> $env:HTTPS_PROXY = 'http://127.0.0.1:7897'
> $env:HTTP_PROXY  = 'http://127.0.0.1:7897'
> ```
>
> 发布脚本会自动读取当前用户的系统代理；如果代理端口变化，脚本无需修改。
>
> 不要将 token 写入脚本、README、`.env` 或仓库中。本机凭据由 Windows 凭据管理器和 `gh` 管理。

## 2. 仓库与远端

默认仓库：`https://github.com/Maohonghui/reflect`

如果仓库还不存在，使用当前已登录的 `gh` 创建：

```powershell
$env:HTTPS_PROXY = 'http://127.0.0.1:7897'
gh repo create Maohonghui/reflect --public --description "A local-first time log, AI weekly review, and action system for honest self-reflection." --source . --remote origin
```

如果先以私有方式暂存，把 `--public` 换成 `--private`；确认后再在 GitHub 仓库设置或 `gh repo edit Maohonghui/reflect --visibility public --accept-visibility-change-consequences` 中公开。

查看当前远端：

```powershell
git remote -v
```

## 3. 提交前检查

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

## 4. 发布新版本（手动流程）

1. 修改 `package.json` 的 `version`（例如 `1.1.0`）并提交
2. 更新 `docs/releases/vX.Y.Z.md`
3. 构建并上传 Release：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\publish-release.ps1 -Repo Maohonghui/reflect -Tag v1.1.0
```

脚本会：

1. 自动检测 Windows 系统代理
2. 检查 `gh` 登录状态（不读取或打印 token）
3. 运行 `npm run typecheck`、`npm test`、`npm run dist`
4. 生成 `release/SHA256SUMS.txt`
5. 创建或更新 GitHub Release 并上传 `Reflect-Setup-x.y.z.exe` 与校验文件

只构建、不上传：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\publish-release.ps1 -SkipBuild -SkipRelease
```

## 5. 推送代码与标签

首次推送：

```powershell
$env:HTTPS_PROXY = 'http://127.0.0.1:7897'
git push -u origin main
git push origin v1.0.0
```

后续推送：

```powershell
$env:HTTPS_PROXY = 'http://127.0.0.1:7897'
git push
```

`v*` 标签推送到 GitHub 后，`.github/workflows/release.yml` 会在 GitHub 托管的 Windows runner 上自动重新构建并发布 Release；`.github/workflows/ci.yml` 会在推送到 `main` 和 Pull Request 时运行类型检查、测试和构建。

> 如果已经用本机脚本上传了同一标签的 Release，之后推送该标签触发的 Actions 会检测到 Release 已存在并跳过上传，不会覆盖本机发布的安装包和校验文件。

## 6. 需要保护的机密

| 内容 | 保存位置 | 是否进入仓库 |
| --- | --- | --- |
| GitHub 登录凭据 | Windows 凭据管理器 + `gh` 配置目录 | 否 |
| DeepSeek API Key | 应用数据目录，经 Windows DPAPI 加密 | 否 |
| 真实用户数据 | `%APPDATA%\Reflect\data\reflect.db` | 否 |
| 演示数据/截图 | `.e2e-data/`、`docs/screenshots/` | 仅截图进入仓库；隔离测试库不进入 |

如果要在新电脑发布：安装 Git 与 GitHub CLI，执行第 1 节登录，配置网络代理后即可使用同一脚本。

## 7. 发布记录

- 2026-12-21：完成 GitHub 设备授权（账号 `Maohonghui`），配置 git credential helper。
- 2026-12-21：真实 DeepSeek 最小对话连通性测试通过（未输出明文 Key）。
- 待补：首次推送 commit、仓库可见性、Release 资产链接（发布后更新本节）。
