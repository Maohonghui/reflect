# Reflect · 看见时间，看见自己

[![Release](https://img.shields.io/github/v/release/Maohonghui/reflect?display_name=tag)](https://github.com/Maohonghui/reflect/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-2f5d50.svg)](LICENSE)

**简体中文** | [English](README.en.md)

一个本地优先的自我反省桌面程序：记录每一天把时间花在了哪里，用时间饼图看清自己的生活结构，请 DeepSeek 给出温和而具体的复盘建议，再用 **Todo / Task / Insight** 三个层级的行动系统把想法落到实处。

> 当前版本：**v1.0.0**（Windows x64 桌面版）  
> 技术栈：Electron 45 · React 19 · TypeScript · SQLite（Node 内置 `node:sqlite`）· Zod

## 界面预览

| 时间记录 | 时间分析 |
| --- | --- |
| ![时间记录](docs/screenshots/time.png) | ![时间分析](docs/screenshots/analytics.png) |

| AI 复盘 | Todo / Task / Insight |
| --- | --- |
| ![AI 复盘](docs/screenshots/ai-review.png) | ![Todo 短期任务](docs/screenshots/goals.png) |

<details>
<summary>更多截图：AI 设置与提醒偏好</summary>

![AI 设置](docs/screenshots/ai.png)

![设置](docs/screenshots/settings.png)

</details>

> 截图中的时间为 2026-12-21 的演示数据；为保护隐私，截图中的 AI 报告由本地 mock 接口生成，不包含真实 API Key。真实 DeepSeek 最小对话连通性已单独验证，见「测试与验收」。

---

## 一、已经实现的核心功能

### 1. 时间记录：给每一段时间一个名字

- **五种预设词条**：睡觉、工作、打游戏、弹吉他、健身，安装后即可使用。
- **自由添加词条**：在记录弹窗或「管理词条」中新增自定义活动，可选名称与颜色；支持修改名称、颜色、停用与恢复，历史记录会同步展示新名称与新颜色。
- **时间区间记录**：填写开始日期/时间、结束日期/时间与可选备注（最多 300 字）；支持跨午夜记录（结束日期选次日）。
- **冲突与合法性校验**：不允许结束时间早于或等于开始时间、不允许记录未来时间、不允许同一时刻重叠两条记录；冲突时会指出具体冲突记录。
- **每日时间线**：按开始日期归组，从近到远展示；每条记录显示词条颜色、起止时间、时长和备注，可直接编辑或删除。
- **本周期构成**：时间页右侧始终展示当前日期区间的环形图与分类用时，记录变化后实时更新。
- **词条管理**：有历史记录的词条只能归档、不能硬删除（保留历史可读）；没有历史记录的词条可以删除；预设词条不可删除。

### 2. 时间分析：选定任意日期范围，看清时间占比

- **七种快捷区间**：本周、上周、本月、上月、本周末、上周末、自定义。
- **自定义日期**：选择开始日期与结束日期；支持向前/向后切换相邻区间，不能选未来日期。
- **时间饼图**：按分类展示时长占比；尚未被记录的时间以「未记录 · 留白」呈现，不把空白误当成浪费。
- **口径严谨**：只统计截至当前时刻已经流逝的时间，不把未来时间算进覆盖率；历史区间按完整自然日统计；跨午夜记录按实际落入区间的分钟数切分。
- **辅助洞察**：已记录时间、时间覆盖率、有记录的天数、日均已记录时长、最投入词条；分类占比条；按天堆叠时间条，区分已过去、已记录、尚未到来。
- **一键去复盘**：把当前所选日期范围带入 AI 复盘页（通过路由 state 与 sessionStorage 传递，不写进 URL）。

### 3. AI 复盘：接入 DeepSeek，分析时间占比并给出生活建议

- **应用内配置**：在「AI 复盘 → AI 设置」填写 DeepSeek API Key，可选展开高级设置修改接口地址与模型。
- **连接测试**：保存前可测试 `/models` 接口，展示延迟与可用模型；保存后连接设置区展示当前连接状态。
- **本地加密保存**：使用 Electron `safeStorage`（Windows DPAPI）加密 API Key；渲染层与状态查询永远拿不到明文，只返回掩码尾号；API Key 不会出现在复盘内容、日志或历史报告中。
- **只上传必要的聚合快照**：
  - 时间区间、已记录分钟数、已流逝分钟数、覆盖率；
  - 各词条的时长、占比（以及区间长度 ≤ 31 天时按天聚合的序列）；
  - **绝不上传单条备注原文**；
  - Todo / Task / Insight 默认不参与；只有用户勾选「同时参考任务」时，才上传任务标题、目标日期、完成状态与层级，**不上传任务补充说明**。
- **结构化生活建议**：DeepSeek 返回经 Zod 校验的 JSON，报告包含：概览、时间去向观察（含数据依据）、可执行建议（含理由与对应观察）、一个留给自己的反思问题；应用内以杂志式卡片排版展示。
- **稳健生成**：支持 JSON 输出模式；模型返回非法 JSON 时自动请求一次「只修复格式、不新增事实」的修复；连接测试 15 秒超时、报告生成 45 秒超时；401/402/429/5xx/网络错误给出中文可操作提示；生成中切换区间或发起新生成时，旧请求结果不会覆盖当前页。
- **历史复盘**：按区间保存到本地数据库，可随时打开回看；同一区间再次生成会保留历史并显示最新一份；支持复制为纯文本；可选择在生成时参考任务。

### 4. Todo / Task / Insight：短期、中期、长期行动系统

| 系统 | 层级 | 适合写下的事 |
| --- | --- | --- |
| **Todo** | 短期 | 今天或本周就能做完的小事 |
| **Task** | 中期 | 需要持续几周推进的项目或阶段目标 |
| **Insight** | 长期 | 想长期坚持的方向、原则或对自己的提醒 |

三个系统共享同一套可靠的任务能力，但**数据、进度、文案与配色完全独立**：

- 写下一件事，可附目标日期与补充说明；
- 一键勾选完成，也可取消完成；
- 行内编辑标题、日期、说明；
- 删除前二次确认；
- 展示全部 / 待完成 / 完成数量、完成率与进度条；
- 待完成项自动排在前方：有目标日期的按日期升序优先展示，其余按创建先后排列；已完成项单独分组并可折叠；
- 全部数据持久化到本地 SQLite。

### 5. 桌面体验与本地偏好

- **系统托盘常驻**：点击窗口关闭按钮时隐藏到托盘继续提醒；托盘左键打开主窗口，右键可退出 Reflect。
- **每日回望提醒**：可设置提醒开关、24 小时制提醒时间（默认 23:00）、提示音开关；到点即使窗口隐藏在托盘也会弹出提醒，可选择「记一段时间」或「稍后 10 分钟再提醒」。
- **开机自动启动**：安装版首次运行默认启用，可在「设置」里关闭；退出应用时恢复系统设置。
- **单实例运行**：重复启动会聚焦已有窗口。
- **本地优先**：没有账号、没有云同步；只有点击「测试连接」或「生成复盘」时才会访问你配置的 AI 接口。
- **外链与导航限制**：禁用新窗口、webview 与页面跳转，仅允许应用内路由。

---

## 二、快速开始

### 方式 A：直接安装使用（推荐）

1. 前往 [GitHub Releases](https://github.com/Maohonghui/reflect/releases/latest) 下载 `Reflect-Setup-1.0.0.exe` 与 `SHA256SUMS.txt`（Windows 10/11 x64）。
2. 安装前建议核对 SHA-256：`Get-FileHash .\Reflect-Setup-1.0.0.exe -Algorithm SHA256`。
3. 安装包当前**没有代码签名证书**，Windows SmartScreen 可能提示「未知发布者」，选择「更多信息 → 仍要运行」即可。
4. 首次启动后，安装版默认开启「开机自动启动」，不需要可在「设置 → 启动与常驻」关闭。
5. 本地数据保存在 `%APPDATA%\Reflect\data\reflect.db`（时间记录、词条、任务、复盘历史、加密后的密钥）。

### 方式 B：从源码运行

环境要求：**Node.js 24**（项目使用 Node 内置 `node:sqlite`；开发与验证环境为 Node 24）、npm、Windows。

```powershell
npm install
npm run dev
```

开发版与安装版默认使用同一个本地数据目录；如需隔离实验数据，可设置 `REFLECT_DATA_DIR`（此时不会修改系统开机启动项）：

```powershell
$env:REFLECT_DATA_DIR = "C:\temp\reflect-dev-data"
npm run dev
```

### 配置 DeepSeek

1. 在 [DeepSeek 开放平台](https://platform.deepseek.com/) 创建自己的 API Key（使用会产生相应费用）。
2. 打开应用「AI 复盘」，在连接设置中粘贴 Key，点击「测试连接」，通过后「保存并启用」。
3. 高级设置中的默认值：
   - 接口地址：`https://api.deepseek.com`（也兼容 OpenAI 风格的 `/chat/completions` 与 `/models` 路径）
   - 模型：`deepseek-chat`
4. 也可用环境变量（适合开发机或高级用户）：`DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL`、`DEEPSEEK_MODEL`。环境变量中的 Key 优先于界面保存的本地密钥；环境变量需在启动应用前设置好，**应用不会自动读取 `.env` 文件**，[.env.example](.env.example) 仅作变量参考。
5. 若系统加密密钥发生变化（例如迁移了 Windows 用户配置），应用会提示本地密钥无法解密，重新填写即可。

---

## 三、项目架构与扩展指南

设计目标：**核心功能小而完整，模块边界清晰，以后加功能不需要推倒重来。**

```
┌──────────────────────── renderer（React 19 + React Query + HashRouter）───────────────────────┐
│  pages/TimePage  AnalyticsPage  AiPage  GoalPage  SettingsPage                                │
│  components/EntryFormModal  CategoryManagerModal  DonutChart  PeriodPicker  AiSettingsForm …   │
└───────────────────────────────────────┬───────────────────────────────────────────────────────┘
                                        │ window.reflect（contextBridge，白名单 API）
┌───────────────────────────────────────▼───────────────────────────────────────────────────────┐
│ preload/index.ts  —— 只暴露类型化的 invoke 包装，渲染层无 Node 权限（contextIsolation + sandbox）  │
└───────────────────────────────────────┬───────────────────────────────────────────────────────┘
                                        │ IPC（shared/channels.ts 统一定义通道名）
┌───────────────────────────────────────▼───────────────────────────────────────────────────────┐
│ main/ipc.ts —— 每个入参用 shared/contracts.ts 的 Zod schema 校验，统一错误映射为中文 AppError    │
│                                                                                               │
│  entries.ts        categories.ts      commitments.ts      analytics.ts                         │
│  preferences.ts    settings-store.ts   reminders.ts       ai/ai-service.ts                     │
│        │                │                   │                   │                              │
│        └────────────────┴─────────┬─────────┴───────────┬───────┘                              │
│                                   ▼                     ▼                                      │
│                 SQLite（node:sqlite，WAL + 外键 + 迁移）   DeepSeekClient → /chat/completions    │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
```

### 目录结构

```text
src/
  shared/                 渲染层与主进程共享的纯 TypeScript 契约（不依赖 Electron/React）
    types.ts              领域类型：Category / TimeEntry / Commitment / AiReport / Preferences …
    contracts.ts          所有 IPC 入参与 AI 报告输出的 Zod schema
    channels.ts           IPC 通道常量
    api.ts                window.reflect 的类型化接口
    date.ts               日期区间、周/月/周末、时区与自然日工具（纯函数）
    constants.ts          预设词条、任务层级、默认设置
  main/
    index.ts              应用生命周期、窗口、托盘、单实例、开机启动、提醒推送
    ipc.ts                注册所有 ipcMain.handle，统一校验与错误包装
    errors.ts             AppError 错误码
    db/connection.ts      打开数据库、PRAGMA、按 user_version 执行迁移
    db/migrations.ts      迁移定义（当前 v1–v5）
    modules/
      entries.ts          时间记录 CRUD、重叠/未来/时长校验、区间查询
      categories.ts       预设与自定义词条、归档、改名、改色、排序
      commitments.ts      Todo / Task / Insight 三套系统的 CRUD 与完成状态
      analytics.ts        将记录裁剪到查询区间，按自然日与分类聚合（唯一统计口径）
      preferences.ts      设置读写、提醒时间校验、开机启动
      settings-store.ts   轻量键值存储
      reminders.ts        每分钟调度、当日去重、稍后提醒
      ai/
        deepseek.ts       模型列表、对话、JSON 解析、错误映射
        ai-service.ts     组装快照、调用、修复 JSON、校验、保存、历史
        prompt.ts         系统提示词、快照构造、隐私裁剪、文本导出
    security/secret-store.ts   safeStorage 加密/解密/掩码/清除
  preload/                contextBridge 暴露的 window.reflect 及其类型声明
  renderer/src/
    App.tsx               桌面壳、侧边导航、路由、全局 Provider
    pages/                六个页面（时间记录、时间分析、AI 复盘、任务、设置、404）
    components/           弹窗、确认框、Toast、饼图、区间选择、AI 设置、提醒 Provider 等
    styles.css            设计令牌与全部界面样式（单一来源）
    lib/                  API 客户端、日期格式化、提示音
tests/                    Vitest 单元/服务/契约测试（node 环境）
e2e/                      真实 Electron + mock DeepSeek 的端到端验收；截图脚本
docs/screenshots/         README 使用的界面截图
scripts/make-icon.ps1    生成 icon.png / icon.ico / tray.png（不依赖第三方图形库）
build/                    应用图标与打包资源
```

### 以后加功能时怎么做

1. **改数据结构（追加迁移，不改旧迁移）**  
   在 `src/main/db/migrations.ts` 的 `migrations` 数组末尾追加 `{ version: N, name, up(db) }`。应用启动时 `connection.ts` 会在事务中按版本执行迁移。不要修改已发布的旧迁移，避免老用户数据库结构分叉。
2. **先定义共享契约**  
   在 `shared/types.ts` 描述领域对象；在 `shared/contracts.ts` 写 Zod 入参/出参 schema；在 `shared/channels.ts` 加通道名；在 `shared/api.ts` 把方法挂到 `ReflectApi`。TypeScript 会强制 preload、ipc.ts 与渲染层同步补全。
3. **实现主进程服务**  
   在 `main/modules/` 新建服务（或扩展已有服务），只依赖数据库与纯函数。业务错误抛 `AppError(错误码, 中文提示)`；在 `main/ipc.ts` 用统一包装注册 handler。这样渲染层只负责显示，不接触数据库与密钥。
4. **在 preload 中暴露白名单方法**  
   只包装需要的通道，不暴露通用 `invoke`/`send` 或 Node API。
5. **在渲染层加页面或卡片**  
   路由和侧边导航集中在 `App.tsx`；数据请求使用 `lib/api.ts` 的 React Query hooks，变更后 `invalidateQueries` 刷新。新视觉样式优先复用 `styles.css` 顶部设计令牌。
6. **加测试**  
   纯逻辑放 `shared/` 或服务层，写进 `tests/`；跨进程与界面流程追加到 `e2e/verify.mjs` 或新建脚本，并使用独立 `REFLECT_DATA_DIR`。

### 已经预留的扩展点

- **新增词条**：预设列表在 `shared/constants.ts`；用户自定义词条无需改代码。
- **新增快捷时间范围**（例如「本季度」「最近 30 天」）：扩展 `shared/types` 的 `BuiltinPeriodPresetId`、`shared/date.ts` 的 `resolveBuiltinPeriod` 与 `components/PeriodPicker.tsx` 的选项即可，统计、AI 与导出全部复用同一套 `resolvePeriod` 结果。
- **新增统计维度 / 图表**：只改 `main/modules/analytics.ts` 并复用 `resolvePeriod`；AI 快照与饼图自动保持同一口径；若需新增事件，可扩展 `shared/channels.ts` 的 `events` 映射并在 `preload` 提供 `on/off`。
- **更换或新增 AI 供应商**：`DeepSeekClient` 实现了很小的 `LlmProvider` 接口（`listModels`、`chat`）；只需新增一个实现并在 `main/index.ts` 注入 `AiService`。报告 JSON 契约、修复重试、历史保存、UI 渲染均与供应商无关。
- **调整 AI 输出结构**：改 `shared/contracts.ts` 的 `aiReportContentSchema` 与 `shared/types.ts` 的 `AiReportContent`，同时更新 `prompt.ts` 的输出字段说明与 `AiPage.tsx` 的卡片；旧历史报告按保存的 JSON 读取，升级时建议在迁移中兼容旧字段。
- **新增行动系统层级**：`shared/constants.ts` 的 `COMMITMENT_LEVELS`（键名、中文标签、说明）驱动数据库校验、种子初始化与 `GoalPage` 路由参数，当前为 `todo` / `task` / `insight`；扩展键名时记得新增路由与导航项。
- **新增桌面能力**：窗口/托盘/提醒都在 `main/index.ts` 与 `modules/reminders.ts`；新 IPC 事件遵循 `events` 白名单，不要放开 `webSecurity` 或渲染层 Node 权限。

---

## 四、数据、隐私与统计口径

- **数据位置**：`%APPDATA%\Reflect\data\reflect.db`。可用 `REFLECT_DATA_DIR` 指定其他目录（不影响系统开机启动项）。
- **数据库**：SQLite WAL 模式，`foreign_keys=ON`；记录与任务均带 `createdAt/updatedAt`；所有时间戳为毫秒；用户填写的日期按本机系统时区解释。应用侧边栏与统计的「今天」使用运行环境的时区（源码中 `BROWSER_TIMEZONE` 用于无 Electron 的纯函数默认值，桌面端始终注入真实时区）。
- **密钥**：`safeStorage.encryptString` 后 Base64 存入 `app_settings`；只有主进程在发起 AI 请求时解密。接口返回的 `AiSettingsStatus` 仅包含 `hasKey / maskedKey / source / baseUrl / model`。
- **AI 网络请求**：只使用 Node 原生 `fetch` 调用用户配置的 Base URL；不会把数据发送给任何遥测、统计或第三方服务；渲染进程没有外网访问代码。
- **上传夹具过滤**：快照只含分类汇总与按天聚合，从结构上不包含 `note` 字段；即使模型被提示注入，也没有备注原文可泄露。勾选任务时也同样只映射 `{horizon,title,dueDate,completed}`，不读取 `details`。
- **覆盖率**：`已记录时间 / 已流逝时间`。已流逝时间按当前时刻在各自然日内的切片求和；记录被裁剪到区间与自然日边界交叉处，跨午夜部分按分钟切开计算；未记录部分即留白。
- **饼图**：各分类分钟数 + 留白分钟数 = 区间已流逝分钟数；「占比」默认以区间已流逝分钟数为分母，摘要中同时给出占已记录时间的比例，避免只盯着已记录部分产生偏差。
- **任务隐私**：任务详情只存本地，不进入 AI 快照；若用户不勾选「同时参考任务」，连标题也不会发送。

---

## 五、测试与验收

```powershell
npm run typecheck      # 主进程、preload、渲染层、测试全部 TypeScript 严格检查
npm test               # Vitest：89 项测试（日期、统计、数据库/服务、契约、AI、提醒）
npm run build          # electron-vite 生产构建（out/）
npm run test:e2e       # 构建后运行真实 Electron + 本地 mock DeepSeek 端到端验收
npm run dist           # 生成 release/win-unpacked 与 NSIS 安装包
```

### 端到端验收覆盖（`e2e/verify.mjs`）

测试启动真实 Electron 应用，并在本机起一个模拟 DeepSeek 的 HTTP 服务（不访问公网、不使用真实 Key）；测试数据放在独立的 `.e2e-data/`，不会触碰正式数据。

- **时间记录**：预设五种词条可见；新增记录；时间重叠被拒绝并给出冲突记录；新增自定义词条后使用；统计与分析数字随记录更新；重新加载后仍在。
- **AI 复盘**：
  - 配置 mock 接口、保存后设置面板显示「已连接 · 本地密钥」与掩码尾号；通过 `window.reflect` 确认公开接口拿不到 Key 明文、数据库里是加密态；
  - 测试连接真正请求 mock `/models` 并展示延迟与模型；
  - mock 服务器校验收到的 `/chat/completions` 请求：Bearer 鉴权、模型名、`response_format: json_object`、消息结构；
  - **隐私断言**：请求体不包含 API Key、单条私密备注、任务 details；包含任务标题；不勾选任务时连任务标题也不包含；
  - 非法 JSON → 自动修复请求 → 报告校验渲染；重新加载与**完整重启 Electron** 后，报告历史、模型偏好与加密 Key 仍有效；
- **行动系统**：Todo 添加、勾选完成、行内编辑标题/说明/日期、取消完成、删除确认；Task 与 Insight 独立创建与勾选；reload 后全部状态保留；三系统互不串数据。

### 已实际验证的结果（2026-12-21，Windows）

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | 通过 |
| `npm test` | **89 / 89 通过**（5 个测试文件） |
| `npm run build` | 通过 |
| 开发版 Electron + mock DeepSeek 全流程 | **通过**（AI 场景 + 行动系统场景） |
| 打包版 `release/win-unpacked/Reflect.exe` + mock DeepSeek 全流程 | **通过**（含重启持久化） |
| `npm run dist`（NSIS） | 通过，产物在 `release/` |
| 真实 DeepSeek API（本机加密 Key） | 通过：`/models` 与最小 `/chat/completions` 均返回 HTTP 200；未输出或公开密钥 |

> 说明：自动化验收使用本地 mock 验证 DeepSeek 兼容协议、请求内容、错误修复与界面流程；真实 DeepSeek 服务需要填入你自己的 Key 才能调用，项目不会内置或冒用任何密钥。

可选：重新生成文档截图（需先跑过一次 E2E，保留 `.e2e-data/ai` 演示库）：

```powershell
node e2e/capture-docs.mjs
```

脚本会依次截取时间记录、分析、AI 复盘、Todo 与设置页面到 `docs/screenshots/`。截图脚本与应用代码分开，不会修改应用数据之外的任何内容。

---

## 六、构建与打包

```powershell
npm run build
npm run dist
```

- 打包配置位于 `package.json` 的 `build` 字段：输出目录 `release/`，目标 Windows x64 NSIS，安装包 `Reflect-Setup-1.0.0.exe`，产物包含 `win-unpacked/`。
- 打包使用本地 `node_modules/electron/dist`（`electronDist`），无需重新下载 Electron；NSIS 工具首次使用会从 electron-builder 官方源下载，国内网络可设置镜像：

```powershell
$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"
npm run dist
```

- 窗口图标、托盘图标通过 `extraResources` 复制到打包后的 `resources/icon.png` 与 `resources/tray.png`；修改 `scripts/make-icon.ps1` 后重新运行即可生成 `icon.png`、`icon.ico`（多尺寸）与 `tray.png`。
- 当前没有配置代码签名证书，因此生成的安装包未签名；如需分发，可后续在 `build.win` 里配置 `certificateFile` / `certificatePassword` 或使用云签名服务。
- 安装版与开发版共用 `%APPDATA%\Reflect` 数据目录；调试打包版请用 `REFLECT_DATA_DIR` 隔离：

```powershell
$env:REFLECT_DATA_DIR = "$PWD\.e2e-data\packaged"
$env:REFLECT_E2E_EXE = "release\win-unpacked\Reflect.exe"
node e2e/verify.mjs
```

---

## 七、已知边界与后续可演进方向

- **真实 DeepSeek 服务未在自动化测试中调用**：真实连通性已用本机加密保存的 Key 做过一次最小对话验证；自动化 UI 验收仍使用本地 mock，避免持续消耗用户额度；协议层已按 OpenAI 兼容格式实现并用 mock 端到端覆盖。
- **提醒依赖应用运行**：到点提醒在应用运行时生效；关闭应用（包括从托盘退出）后不会弹窗。开机自启与托盘常驻能减少错过。
- **安装包未签名**：首次运行可能遇到 SmartScreen 提示。
- **单机单用户**：数据只在当前 Windows 用户的本地 SQLite 中；不包含云同步、多设备、账号体系或自动备份/导入导出（后续可以在 `main/modules` 加导出服务与对应 IPC）。
- **时间粒度**：当前按分钟记录与展示，时间线按开始日期归组；若要按小时格点拖拽、24 小时热力图或日历视图，可直接复用既有记录表与 `analytics.ts` 的裁剪口径扩展。
- **AI 输出为建议而非事实判断**：报告会标注「数据依据」，界面明确提示「仅供参考」；不存在心理诊断或医疗建议。
- **自定义词条较多时**：当前弹窗内以可换行胶囊列表展示，未做独立分组管理；数据量增大后可加分页/搜索。
- **平台**：只针对 Windows 打包与测试；源码未使用平台专属模块（除 `safeStorage` 与开机启动适配），迁移到 macOS/Linux 需补充对应打包配置与验证。

---

## 八、常见问题

**Q：关闭窗口后应用去哪了？**  
A：默认最小化到系统托盘继续提醒；右键托盘图标选「退出 Reflect」才是真正退出。

**Q：保存 API Key 后为什么只显示尾号？**  
A：密钥在渲染层与主进程对外接口中都不回显，只在主进程内部解密用于请求；显示尾号是为了确认你当前用的是哪一个 Key。重新保存时留空输入框会保留原密钥。

**Q：为什么饼图里有一大块灰色？**  
A：灰色是尚未记录的留白时间，不是错误。软件不会替你把没记录的时间猜成某一类；你可以随时补记，比例会随之更新。

**Q：为什么「今天」的已流逝时间不是 24 小时？**  
A：当天只计算从零点到当前时刻已经流逝的时间；未来时间不计入分母；历史日期按完整自然日计算。

**Q：记录时间重叠怎么办？**  
A：保存时弹窗会拒绝并列出冲突记录，请先调整时间或编辑原记录；这是为了避免同一段时间被重复计入统计与 AI 建议。

**Q：误删了任务或记录能恢复吗？**  
A：当前为即时持久化删除，没有回收站；删除记录与任务前都会二次确认。重要数据建议定期备份 `%APPDATA%\Reflect\data`。

---

*Reflect 的出发点：不追赶时间，只是更清楚地看见它。*
