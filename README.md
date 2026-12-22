# Reflect · 看见时间，看见自己

[![Release](https://img.shields.io/github/v/release/Maohonghui/reflect?display_name=tag)](https://github.com/Maohonghui/reflect/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-2f5d50.svg)](LICENSE)

一个本地优先的自我反省程序：记录每一天把时间花在了哪里，用时间饼图看清生活结构，请本地规则或 DeepSeek 给出温和而具体的复盘建议，再用 **Todo / Task / Insight / Habits / Box** 五套行动系统把想法落到实处。桌面端还提供覆盖每个可点击控件的键盘快捷键：不用找鼠标，按提示即可完成主要操作。

> 当前版本：**v1.2.0**（Windows 桌面版 + Android 手机版）
> 技术栈：Electron 45 · React 19 · TypeScript · SQLite（Node 内置 `node:sqlite`）· Zod · Capacitor 9（Android）  
> 电脑与手机通过**不加密的明文 `shijian-sync.json`** 经网盘或文件互传同步；API Key 与 AI 设置永远不进入同步文件。手机端默认离线本地规则，配置自己的 DeepSeek Key 后也可直连模型（Key 由 Android Keystore 加密保存在本机）。详见 [docs/同步说明.md](docs/同步说明.md)。

## 界面预览

| 时间账本（桌面） | 时间分析（桌面） |
| --- | --- |
| ![时间记录](docs/screenshots/time.png) | ![时间分析](docs/screenshots/analytics.png) |

| AI 复盘（桌面） | 目标推进记录（桌面） |
| --- | --- |
| ![AI 复盘](docs/screenshots/ai-review.png) | ![目标推进记录](docs/screenshots/goals.png) |

| 习惯系统（桌面） | 灵感箱（桌面） |
| --- | --- |
| ![习惯系统](docs/screenshots/habits.png) | ![灵感箱](docs/screenshots/box.png) |

| Insight 对话（桌面） | 手机 · 时间账本 | 手机 · 当前进度 |
| --- | --- | --- |
| ![Insight 对话](docs/screenshots/ai-chat.png) | ![手机时间账本](docs/screenshots/mobile-time.png) | ![手机目标进度](docs/screenshots/mobile-goal.png) |

| 手机 · 本地规则周报 | 手机 · 明文网盘同步 |
| --- | --- |
| ![手机本地规则周报](docs/screenshots/mobile-ai.png) | ![手机明文同步](docs/screenshots/mobile-sync.png) |

<details>
<summary>更多桌面截图：设置与提醒偏好</summary>

![设置](docs/screenshots/settings.png)

</details>

> 桌面截图来自 v1.2 的预览回归，演示数据日期为 2026-12-22；截图不包含真实 API Key。桌面端特定行为（Electron 全局快捷键、系统托盘等）以真实桌面端为准。

---

## 一、已经实现的核心功能

### 1. 时间账本：给每一段时间一个名字

- **五种预设词条**：睡觉、工作、打游戏、弹吉他、健身，安装后即可使用。
- **自由添加词条**：在记录弹窗或「管理词条」中新增自定义活动，可选名称与颜色；支持修改名称、颜色、停用与恢复，历史记录会同步展示新名称与新颜色。
- **时间区间记录**：填写开始日期/时间、结束日期/时间与可选备注（最多 300 字）；支持跨午夜记录（结束日期选次日）。
- **冲突与合法性校验**：不允许结束时间早于或等于开始时间、不允许记录未来时间、不允许同一时刻重叠两条记录；冲突时会指出具体冲突记录。
- **每日时间线**：按开始日期归组，从近到远展示；每条记录显示词条颜色、起止时间、时长和备注，可直接编辑或删除。
- **一页只做一件事**：桌面端时间账本专注记录与回看；时间构成与趋势统一放在「时间分析」页。手机端为单列时间线 + 底部导航。
- **词条管理**：有历史记录的词条只能归档、不能硬删除；没有历史记录的词条可以删除；预设词条不可删除。
- **桌面快速补记**：在时间账本顶部直接选词条与「15 分钟 / 30 分钟 / 1 小时 / 1.5 小时 / 2 小时」，一键补记最近结束的一段时间；也可使用「开始计时 / 结束并保存」秒表（计时跨页面、刷新后仍保留），或切换为完全手动填写。

### 2. 时间分析：选定任意日期范围，看清时间占比

- **四种快捷区间：本周 / 本月 / 本季 / 自定义**。本周、本月采用**滚动窗口**（本周=从今天起 7 天，本月=从今天起 30 天，本季=从今天起 90 天），可用箭头向前/向后平移；自定义可选起止日期（不能选未来日期，单次最多 3660 天）。
- **日期区间提示**：选择栏始终显示真实起止日期、天数与相对标签（如本周/上月/过去 30 天）。
- **时间饼图**：按分类展示时长占比；尚未被记录的时间以「未记录 · 留白」呈现，不把空白误当成浪费。
- **口径严谨**：只统计截至当前时刻已经流逝的时间，不把未来时间算进覆盖率；历史区间按完整自然日统计；跨午夜记录按实际落入区间的分钟数切分。
- **辅助洞察**：已记录时间、时间覆盖率、有记录的天数、日均已记录时长、最投入词条；分类占比条；按天堆叠时间条，区分已过去、已记录、尚未到来。
- **一键去复盘**：把当前所选日期范围带入 AI 复盘页（通过路由 state 与 sessionStorage 传递，不写进 URL）。

### 3. AI 复盘：本地规则优先，DeepSeek 可选

- **两种方式，同一份统计快照**：
  - **本地规则周报（默认）**：完全离线、不需要 API Key、不联网；根据时间占比、覆盖率、未完成任务生成概览、观察（含数据依据）、可执行建议与一个自问，立即完成并保存历史。桌面与手机都可使用。
  - **DeepSeek 深入复盘（桌面与手机均可选）**：在「AI 复盘 → 配置 DeepSeek」填写自己的 API Key，由模型生成更自然的观察与建议。桌面端由 Electron `safeStorage` 加密、经主进程访问 DeepSeek；手机端配置 Key 后由 Android Keystore 加密保存在原生侧，通过 Capacitor 原生 HTTP 直连 DeepSeek，不写入同步文件或 `localStorage`。
- **应用内配置与连接测试**：可选展开高级设置修改接口地址与模型；保存前可测试 `/models` 接口，展示延迟与可用模型。
- **本地加密保存 Key**：桌面端使用 Electron `safeStorage`（Windows DPAPI）加密 API Key；渲染层与状态查询永远拿不到明文，只返回掩码尾号；Key 不会出现在复盘内容、同步 JSON、日志或历史报告中。
- **只上传必要的聚合快照**：
  - 时间区间、已记录分钟数、已流逝分钟数、覆盖率；
  - 各词条的时长、占比（以及区间长度 ≤ 31 天时按天聚合的序列）；
  - **绝不上传单条备注原文**；
  - Todo / Task / Insight 默认不参与；只有用户勾选「同时参考任务」时，才上传任务标题、目标日期、完成状态与层级，**不上传任务补充说明**。
- **结构化生活建议**：报告经 Zod 校验，包含概览、时间去向观察（含数据依据）、可执行建议（含理由与对应观察）、一个留给自己的反思问题；应用内以杂志式卡片排版展示。
- **稳健生成**：支持 JSON 输出模式；模型返回非法 JSON 时自动请求一次「只修复格式、不新增事实」的修复；连接测试 15 秒超时、报告生成 45 秒超时；401/402/429/5xx/网络错误给出中文可操作提示；生成中切换区间或发起新生成时，旧请求结果不会覆盖当前页。
- **历史复盘**：按区间保存到本地，可随时打开回看；支持复制为纯文本；支持删除历史报告（随明文同步传播）。手机导入或直连生成的报告都会出现在「历史复盘」。
- **Insight 对话**：在「AI 复盘 → Insight 对话」中围绕自己的困惑继续追问。默认使用离线「本地规则助手」，不联网也能梳理思路；桌面或手机配置 DeepSeek 后自动切换为模型对话。可手动勾选引用最多 5 条长期方向（Insight），只带入所选方向的标题与补充说明，**不会自动读取其他任务、时间记录或私密备注**；支持多轮对话、重新生成、复制回复、把回复存为 Insight/转成 Todo 或 Task、删除单条消息或整个对话；对话记录会随明文同步在设备间流转。对话与报告只发送必要文本，不包含 API Key。

### 4. Todo / Task / Insight：短期、中期、长期行动系统

| 系统 | 层级 | 适合写下的事 |
| --- | --- | --- |
| **Todo** | 短期 | 今天或本周就能做完的小事 |
| **Task** | 中期 | 需要持续几周推进的项目或阶段目标 |
| **Insight** | 长期 | 想长期坚持的方向、原则或对自己的提醒 |

三个系统共享同一套可靠的任务能力，但**数据、进度、文案与配色完全独立**：

- **更懂优先级的任务字段**：
  - **Todo（短期）**：`预计耗时（分钟，必填）`、`为什么现在不立刻做 / 为什么值得之后投入（必填）`，可填可选的目标日期；预期完成时间按预计耗时记录，不把耗时和 DDL 混在一起。若一件事有明确的截止日期（DDL），请归到 Task。
  - **Task（中期）**：`截止日期 DDL（必填，目标日期）`、`预计耗时（分钟，必填）`、`重要度（1–10，必填）`、`为什么现在不立刻做 / 为什么值得之后投入（必填）`；当重要度 7–10 且 DDL 在 3 天内或已逾期时进入「重要且紧急」四象限，Task 页以四象限矩阵展示。
  - **Insight（长期）**：写下长期方向或原则，可添加补充说明；不设完成勾选，也不填写耗时/DDL，作为长期提醒与 Insight 对话的可引用上下文。
- **推进到某一步（Todo / Task / Insight 全部支持）**：除了最终打勾，还可以随时记录「现在推进到了哪一步」与「还在等什么」。点击「推进到某一步」后可输入自定义文案，或点选快捷短语（已开始处理 / 初稿完成 / 已提交，等待回复 / 等待审批 / 等待反馈 / 阶段性完成）；每次推进都保留时间、内容与前后顺序（历史记录），并自动更新任务的 `currentStage / stageUpdatedAt`。完成后当前进度与历史仍保留，作为复盘依据；删除任务会级联删除其推进记录并同步删除墓碑。
- **基本操作**：写下一件事、勾选完成或取消完成、行内编辑、删除前二次确认；展示全部 / 待完成 / 完成数量、完成率与进度条。
- **排序**：待完成项自动排在前方：有目标日期的按日期升序优先展示，其余按创建先后排列；已完成项单独分组并可折叠。
- **数据持久化**：桌面端使用 SQLite（迁移 v4 新增 `commitment_progress` 表）；手机端持久化到 App 私有 `localStorage`；两端的当前进度、历史、任务新字段均纳入明文同步。

### 5. 习惯系统 Habits：把想坚持的小事排进一周

- 在「行动 → Habits 习惯系统」创建习惯：填写名称，选择颜色（6 种）与图标（6 种），并至少选择一个重复日期（周一至周日）；重复日期决定它在哪几天出现在「今日待打卡」列表里。
- 每个习惯有独立的连续天数、历史最佳、本周完成进度、最近 7 天（含今天）的打卡格子与近 28 天打卡热力；在允许窗口内（今天与过去 7 天）可打卡、补打卡或取消打卡，不能给未来日期打卡。
- 支持编辑名称/颜色/图标/重复日期、归档（不再出现在今日列表，历史保留，可恢复）与删除；删除前二次确认，所有打卡记录随习惯级联删除并写入同步墓碑。
- 桌面端与手机端均可使用；习惯与打卡记录都会进入明文同步。

### 6. 灵感箱 Box：先收下来，不急着判断

- 在「行动 → Box 灵感箱」随时记下念头、句子或半成品，可填标签（空格或逗号分隔，最多 8 个）；支持编辑、置顶、归档、删除，以及按关键词/标签搜索与筛选。
- 「随机抽一个」从当前未归档的灵感中随机挑一条展示，适合卡住时换个视角；空箱时按钮禁用。
- 每条灵感可「转成下一步」：打开预填标题与补充说明的行动草稿弹窗，选择 Todo / Task / Insight 并补齐必填字段后创建为正式行动项；原灵感保持原样，由你决定是否手动归档。
- 已归档灵感可展开查看并恢复；桌面端与手机端数据一致，灵感与归档状态进入明文同步（编辑、置顶、删除等操作按时间戳合并）。

### 7. 明文网盘同步：电脑 ↔ 手机

- **一个可读的 JSON 文件**：`shijian-sync.json`，不加密，可用记事本直接打开；按你的要求不做数据加密，直接经网盘明文传输。
- **电脑端**：设置 → 明文网盘同步 → 选择 OneDrive/坚果云等客户端的本地同步目录 → 「立即同步」；也支持直接「导出明文文件 / 导入明文文件」。
- **手机端**：设置 → 明文网盘同步 → 「导出明文文件」调起系统分享/保存面板（可交给网盘 App）；「导入明文文件」从系统文件选择器导入 JSON。
- **同步内容**：时间记录（含备注原文）、词条、Todo/Task/Insight（含补充说明、预计耗时、重要度、DDL、当前进度）、推进记录、习惯与打卡、灵感箱（含归档状态）、复盘报告、Insight 对话与消息、删除墓碑。**不包含** DeepSeek API Key、接口地址/模型等 AI 设置、提醒/自启/同步文件夹路径等本机偏好。
- **合并规则**：按记录 ID 对齐；修改按 `updatedAt` 取较新，报告按 `createdAt` 保留；推进记录、对话消息等追加型数据按 ID 去重并保留，不因整条 LWW 丢失；删除用墓碑传播（删除时间不早于最后修改则删除生效，删除任务/习惯会级联清理子记录）；预设词条不会被删除；合并结果确定、可重复、双方收敛。
- **向后兼容**：当前同步文件格式版本为 `3`；可读取 v1.1 导出的旧文件（version 1/2，缺少新字段时自动按空列表或 `null` 补齐），升级后再导出即为 version 3。
- **冲突与限制**：任务主体遵循整条记录级 last-write-wins；追加型进度/消息保留并去重；依赖设备时钟；网盘冲突副本需要用户先处理为标准的 `shijian-sync.json`。完整操作步骤、字段示例、合并规则、备份换机与排查见 **[docs/同步说明.md](docs/同步说明.md)**。

### 8. 手机端（Capacitor Android）

- 同一套 React 界面与设计令牌，按触屏重排：底部 5 个标签（记录 / 分析 / 复盘 / 行动 / 设置），单列布局，无横向滚动；新建记录与词条管理等使用底部抽屉。
- 移动端适配层 `src/renderer/src/lib/mobile-api.ts` 实现与桌面相同的 `window.reflect` 契约：时间记录、词条、Todo/Task/Insight + 推进记录、Habits 习惯系统、Box 灵感箱、分析、报告、Insight 对话、同步全部可用，数据存本机 `localStorage`（键 `reflect.mobile.db.v1`）。
- **AI 复盘与 Insight 对话**：默认使用本地规则离线生成；配置 DeepSeek API Key 后在手机端直接调用 DeepSeek 生成报告或对话。Key 经原生 `SecureKeyPlugin`（Android Keystore AES-GCM）加密后只在原生层保存，不进入 Web 存储层、日志或同步 JSON；浏览器预览环境没有原生安全存储，填写的 Key 只保留在当前会话且无法发起原生请求，需要安装 APK 才能使用手机直连。
- **行动系统移动布局**：行动页顶部为 Todo / Task / Insight / Habits / Box 横向标签；目标卡片显示当前进度、历史记录与快捷短语；任务推进记录和习惯打卡均可触屏完成。
- 品牌图标、自适应图标与启动画面由 `scripts/make-android-assets.ps1` 生成；应用名「时笺」，包名 `com.reflect.daily`。

### 9. 桌面体验、快捷键与本机偏好

- **每个可点击控件都有可见快捷键**：桌面端由 `ShortcutProvider` 为按钮、链接、标签、输入框、下拉框、文本域等自动绑定并显示 `Alt+…` 标记；侧边栏、行动系统标签、日期预设、表单控件、弹窗、Toast 操作均有覆盖。弹窗打开时只绑定弹窗内控件并隔离背景；关闭后自动恢复页面绑定，列表增删后动态重排。侧边栏提示「按按钮右上角的组合键即可触发」；输入法编辑中或正在带修饰键选择文本时不抢占。手机端不显示快捷键（快捷键提示仅在桌面宽度显示）。
- **全局导航**：`Alt+1` 时间账本、`Alt+2` 时间分析、`Alt+3` AI 复盘、`Alt+4/5/6` Todo/Task/Insight、`Alt+7` Habits、`Alt+8` Box、`Alt+9` 设置。其余组合键直接显示在对应控件上方；同一画面若快捷键相同会按稳定规则重新分配，测试覆盖无重复与无重叠。
- **桌面快速补记与计时器**：见「时间账本」小节。
- **系统托盘常驻**：点击窗口关闭按钮时隐藏到托盘继续提醒；托盘左键打开主窗口，右键可退出 Reflect。
- **每日回望提醒**：可设置提醒开关、24 小时制提醒时间（默认 23:00）、提示音开关；到点即使窗口隐藏在托盘也会弹出提醒，可选择「记一段时间」或「稍后 10 分钟再提醒」。
- **开机自动启动**：安装版默认启用，可在「设置」里关闭；退出应用时恢复系统设置。
- **单实例运行**：重复启动会聚焦已有窗口。
- **本地优先**：没有账号、没有云服务器；本地规则报告与本地规则对话全程不联网；桌面/手机只在用户主动点击「测试连接 / 生成 DeepSeek 复盘 / 使用 DeepSeek 对话」时才访问用户配置的 AI 接口；明文同步只读写你明确选择的本地/网盘文件。
- **外链与导航限制**：禁用新窗口、webview 与页面跳转，仅允许应用内路由。

---

## 二、快速开始

### 方式 A：直接安装

**Windows 桌面版（Windows 10/11 x64）**

1. 从 [GitHub Releases](https://github.com/Maohonghui/reflect/releases/latest) 下载 `Reflect-Setup-1.2.0.exe` 与 `SHA256SUMS.txt`。
2. 安装前建议核对 SHA-256：`Get-FileHash .\Reflect-Setup-1.2.0.exe -Algorithm SHA256`。
3. 安装包没有代码签名证书，Windows SmartScreen 可能提示「未知发布者」，选择「更多信息 → 仍要运行」。
4. 首次启动后，安装版默认开启「开机自动启动」，不需要可在「设置 → 启动与常驻」关闭。
5. 本地数据保存在 `%APPDATA%\Reflect\data\reflect.db`（时间记录、词条、任务、复盘历史、加密后的密钥、同步状态）。

**Android 手机版**

1. 下载 `reflect-mobile-v1.2.0.apk`（Release 附件或 `release/` 目录）。
2. 在手机「设置 → 安全 / 应用」允许当前文件管理器或浏览器安装未知来源应用。
3. 点击 APK 安装「时笺」；首次打开会申请联网权限（用于可选的 DeepSeek 直连；不配置 Key 时本地规则全程离线），不需要存储权限（通过系统文件选择器与分享面板访问同步文件）。
4. 该 APK 使用 Android **debug 签名**，适合个人侧载测试；不是应用商店上架包。系统要求 Android 8.0+（minSdk 26）。从 v1.1.0 升级时 `versionCode` 已递增（2 → 3），可直接覆盖安装并保留本机数据；仍建议升级前先导出一次明文备份。
5. 装好后按 [docs/同步说明.md](docs/同步说明.md) 与电脑互传 `shijian-sync.json`。

> 旧版 v1.0.0 的 `Reflect-Setup-1.0.0.exe` 不包含明文同步与手机适配；v1.2.0 起同步格式为 version 3，可读取旧版导出文件并自动升级。请保持电脑与手机使用同一大版本（v1.2.0）以获得完整的新功能同步。

### 方式 B：从源码运行桌面版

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

### 配置 DeepSeek（可选，桌面端与手机端）

1. 在 [DeepSeek 开放平台](https://platform.deepseek.com/) 创建自己的 API Key（使用会产生相应费用）。
2. **桌面端**：打开「AI 复盘」→「配置 DeepSeek（可选）」，粘贴 Key，点击「测试连接」，通过后「保存并启用」。桌面端用于 AI 报告与 Insight 对话；Key 经 Electron `safeStorage` 加密保存在主进程。
3. **手机端**：打开「复盘」→「配置 DeepSeek」，在 APK 中填写自己的 Key，保存后即可在手机端直接生成 DeepSeek 报告和进行 Insight 对话。Key 由 Android Keystore 加密保存在原生层，不写入 Web 存储或同步文件。浏览器预览不能访问原生安全存储，因此预览环境只能使用离线本地规则。手机端可自行填写接口地址与模型。
4. 默认接口地址：`https://api.deepseek.com`（兼容 OpenAI 风格的 `/chat/completions` 与 `/models`）；默认模型：`deepseek-chat`。使用自定义地址或非默认模型前，请确认其兼容该协议。
5. 桌面端也可用环境变量（适合开发机）：`DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL`、`DEEPSEEK_MODEL`。环境变量中的 Key 优先于界面保存的本地密钥；应用不会自动读取 `.env` 文件，[.env.example](.env.example) 仅作变量参考。
6. 若系统加密密钥发生变化（例如迁移了 Windows 用户配置），应用会提示本地密钥无法解密，重新填写即可；手机端若 Keystore 密钥失效，清除并重新填写即可。

---

## 三、项目架构与扩展指南

设计目标：**核心功能小而完整，模块边界清晰，以后加功能不需要推倒重来。**

```text
桌面端 Electron                                      手机端 Capacitor Android
┌──────────────────────────────────────────────┐    ┌─────────────────────────────────┐
│ renderer（React 19 · React Query · HashRouter）│    │ 同一套 renderer 构建为 mobile/www │
│ pages / components / styles.css               │    │ lib/mobile-api.ts 适配 window.reflect│
└───────────────────┬──────────────────────────┘    │ 数据：localStorage（本机）        │
                    │ window.reflect（preload 白名单）└───────────────┬─────────────────┘
┌───────────────────▼──────────────────────────┐                     │ 文件导入/导出
│ main/ipc.ts（Zod 校验）→ main/modules/*        │                     │ shijian-sync.json（明文）
│ entries / categories / commitments / analytics│    ┌────────────────▼─────────────────┐
│ preferences / reminders / ai / sync           │    │ 系统文件选择器 / 分享面板 / 网盘 App │
│ SQLite（node:sqlite，迁移 v1–v4）               │◀───┤ 用户选择的网盘本地同步目录          │
└───────────────────┬──────────────────────────┘    └──────────────────────────────────┘
                    │ 可选 DeepSeekClient → /chat/completions（桌面主进程 / 手机原生 HTTP）
                    ▼
              DeepSeek API（仅在配置 Key 并主动使用 AI 时联网）
```

### 目录结构

```text
src/
  shared/                 渲染层与主进程共享的纯 TypeScript 契约（不依赖 Electron/React）
    types.ts              领域类型：Category / TimeEntry / Commitment(+Progress) / Habit / Idea / AiReport / AiConversation / Preferences / Sync …
    contracts.ts          所有 IPC 入参与 AI 报告输出的 Zod schema
    channels.ts           IPC 通道常量
    api.ts                window.reflect 的类型化接口
    date.ts               滚动的周/月/季范围、自定义日期、时区与自然日工具（纯函数）
    constants.ts          预设词条、任务层级、默认设置、应用名
    sync.ts               明文同步 payload 契约（version 3，兼容 v1/v2）、解析校验与确定性合并算法
    commitments.ts / habits.ts / ai-chat.ts / local-report.ts / report-prompt.ts
                          计划任务规则、习惯统计、对话上下文、离线周报与共享提示词（纯函数）
  main/
    index.ts              应用生命周期、窗口、托盘、单实例、开机启动、提醒推送
    ipc.ts                注册所有 ipcMain.handle，统一校验与错误包装
    errors.ts             AppError 错误码
    db/connection.ts      打开数据库、PRAGMA、按 user_version 执行迁移
    db/migrations.ts      迁移定义（当前 v1–v4：sync_tombstones、reports，v4 新增 commitment_progress 等）
    modules/
      entries.ts          时间记录 CRUD、重叠/未来/时长校验、区间查询
      categories.ts       预设与自定义词条、归档、改名、改色、排序
      commitments.ts      Todo / Task / Insight 系统的 CRUD、完成状态、当前进度与推进历史
      habits.ts           Habits 习惯、重复日、打卡窗口与打卡记录
      ideas.ts            Box 灵感箱、标签、归档、置顶、删除
      analytics.ts        记录裁剪、自然日与分类聚合（唯一统计口径）
      preferences.ts      设置读写、提醒时间校验、开机启动
      settings-store.ts   轻量键值存储（同步文件夹与最近结果）
      reminders.ts        每分钟调度、当日去重、稍后提醒
      local-report.ts     本地规则周报生成（复用 shared/local-report.ts）
      sync/sync-service.ts 桌面端明文文件夹同步、导出/导入文件
      ai/
        deepseek.ts       模型列表、对话、JSON 解析、错误映射
        ai-service.ts     组装快照、调用、修复 JSON、校验、保存、历史、Insight 对话与离线助手降级
        prompt.ts         系统提示词、快照构造、隐私裁剪、文本导出
    security/secret-store.ts   safeStorage 加密/解密/掩码/清除
  preload/                contextBridge 暴露的 window.reflect 及其类型声明
  renderer/
    index.html
    src/
      App.tsx             壳：桌面侧边栏 + 移动底部标签栏、路由、全局 Provider
      pages/              时间账本、时间分析、AI 复盘、行动系统（Todo/Task/Insight/Habits/Box）、设置、404
      components/         弹窗/抽屉、确认框、QuickRecordPanel、InsightChat、CommitmentDraftModal、ShortcutProvider、SyncPanel 等
      styles.css          设计令牌与全部界面样式（单一来源，含移动端断点）
      lib/                api 客户端、mobile-api 适配层、mobile-ai（Keystore/原生 HTTP）、shortcuts、格式化、提示音
tests/                    Vitest 单元/服务/契约/同步算法测试（node 环境）
e2e/                      真实 Electron 端到端、桌面快捷键/控件预览回归、移动端浏览器预览/明文导出导入、截图脚本
docs/screenshots/         README 使用的界面截图
docs/同步说明.md            电脑 ↔ 手机 明文同步操作、合并规则、备份与排查
scripts/make-icon.ps1     生成桌面 icon.png / icon.ico / tray.png
scripts/make-android-assets.ps1 生成 Android 启动图标、自适应前景与启动画面
build/                    桌面应用图标与打包资源
android/                  Capacitor Android 原生工程（Gradle）
android/app/src/main/java/com/reflect/daily/SecureKeyPlugin.java  Android Keystore 密钥与原生 HTTP 桥接
mobile/www/               build:mobile 产出的静态资源（cap sync 复制到 android）
capacitor.config.ts       Capacitor 配置（appId com.reflect.daily、appName 时笺、webDir mobile/www）
vite.mobile.config.ts     移动端 Vite 构建配置
```

### 以后加功能时怎么做

1. **改数据结构（追加迁移，不改旧迁移）**  
   在 `src/main/db/migrations.ts` 的 `migrations` 数组末尾追加 `{ version: N, name, up(db) }`。应用启动时 `connection.ts` 会在事务中按版本执行迁移。不要修改已发布的旧迁移，避免老用户数据库结构分叉。
2. **先定义共享契约**  
   在 `shared/types.ts` 描述领域对象；在 `shared/contracts.ts` 写 Zod 入参/出参 schema；在 `shared/channels.ts` 加通道名；在 `shared/api.ts` 把方法挂到 `ReflectApi`。TypeScript 会强制 preload、ipc.ts 与渲染层同步补全。
3. **实现主进程服务**  
   在 `main/modules/` 新建服务（或扩展已有服务），只依赖数据库与纯函数。业务错误抛 `AppError(错误码, 中文提示)`；在 `main/ipc.ts` 用统一包装注册 handler。
4. **如果需要手机端也支持**：把纯逻辑放在 `shared/`（例如 `shared/sync.ts`、`shared/local-report.ts`），不要依赖 Node/Electron；在 `lib/mobile-api.ts` 用相同接口契约实现移动版本，并给 `window.reflect` 类型补全类型。
5. **在 preload 中暴露白名单方法**  
   只包装需要的通道，不暴露通用 `invoke`/`send` 或 Node API。
6. **在渲染层加页面或卡片**  
   路由和导航集中在 `App.tsx`；数据请求使用 `lib/api.ts` 的 React Query hooks，变更后 `invalidateQueries` 刷新。新视觉样式优先复用 `styles.css` 顶部设计令牌；移动端在 `@media (max-width: 820px)` 中断点内补规则。
7. **加测试**  
   纯逻辑放 `shared/` 或服务层，写进 `tests/`；桌面跨进程与界面流程追加到 `e2e/verify.mjs`，移动端布局/持久化/导出导入追加到 `e2e/mobile-preview.mjs`，都使用独立测试数据。

### 已经预留的扩展点

- **新增词条**：预设列表在 `shared/constants.ts`；用户自定义词条无需改代码。
- **新增快捷时间范围**：扩展 `shared/types` 的 `BuiltinPeriodPresetId`、`shared/date.ts` 的 `resolveBuiltinPeriod` 与 `components/PeriodPicker.tsx` 的选项即可，统计、AI、本地规则、同步全部复用同一套 `resolvePeriod` 结果。
- **新增统计维度 / 图表**：只改 `shared/analytics.ts`（纯函数）并由 `main/modules/analytics.ts` 适配；桌面端、手机端与 AI 快照自动保持同一口径。
- **更换或新增 AI 供应商**：`DeepSeekClient` 实现了很小的 `LlmProvider` 接口（`listModels`、`chat`）；只需新增一个实现并在 `main/index.ts` 注入 `AiService`。报告 JSON 契约、修复重试、历史保存、UI 渲染均与供应商无关。
- **调整 AI 输出结构**：改 `shared/contracts.ts` 的 `aiReportContentSchema` 与 `shared/types.ts` 的 `AiReportContent`，同时更新 `prompt.ts` 输出字段说明与 `AiPage.tsx` 卡片；旧历史报告按保存的 JSON 读取，升级时建议在迁移中兼容旧字段。
- **新增行动系统层级**：`shared/constants.ts` 的 `COMMITMENT_LEVELS` 驱动数据库校验、种子初始化与 `GoalPage` 路由参数，当前为 `todo` / `task` / `insight`；扩展键名时记得新增路由、导航项、预设创建与同步兼容。
- **新增同步实体**：在 `shared/types.ts` / `shared/contracts.ts` / `shared/sync.ts` 的 schema 与 `mergePayloads` 中登记，再在桌面 `sync-service.ts` 的导出/应用与手机 `mobile-api.ts` 的 `localPayload` / `importPlaintext` 中接入；注意为删除增加墓碑实体类型。版本升级保持向后兼容。
- **新增桌面能力**：窗口/托盘/提醒都在 `main/index.ts` 与 `modules/reminders.ts`；新 IPC 事件遵循 `events` 白名单，不要放开 `webSecurity` 或渲染层 Node 权限。
- **新增手机原生能力**：优先使用 Capacitor 官方插件并在 `mobile-api.ts` 中封装为 `window.reflect` 方法；若需要新权限，改 `android/app/src/main/AndroidManifest.xml` 并解释权限用途。

---

## 四、数据、隐私与统计口径

- **桌面数据位置**：`%APPDATA%\Reflect\data\reflect.db`；可用 `REFLECT_DATA_DIR` 指定其他目录（不影响系统开机启动项）。
- **桌面数据库**：SQLite WAL 模式，`foreign_keys=ON`；记录与任务均带 `createdAt/updatedAt`；时间戳为毫秒；用户填写的日期按本机系统时区解释。
- **手机数据位置**：App 私有 WebView `localStorage`，键 `reflect.mobile.db.v1`；卸载或清除应用数据会删除，请先导出明文文件。API Key 不写入 `localStorage`。
- **桌面密钥**：`safeStorage.encryptString` 后 Base64 存入 `app_settings`；只有主进程在发起 AI 请求时解密。接口返回的 `AiSettingsStatus` 仅包含 `hasKey / maskedKey / source / baseUrl / model`。
- **手机密钥**：`SecureKeyPlugin.java` 使用 Android Keystore 中的 AES-GCM 密钥加密 API Key，密文由原生侧保存，只在原生 HTTP 请求前解密；Web 层保存设置时只能传入新 Key 或清空，读不到明文。同步与导出永远不包含该密钥或 AI 设置。
- **AI 网络请求**：桌面端只在用户主动测试连接、生成 DeepSeek 报告或使用 DeepSeek 对话时，由主进程用 Node 原生 `fetch` 调用用户配置的 Base URL；手机端仅在配置 Key 后主动使用 DeepSeek 报告/对话时，由 `SecureKeyPlugin` 的原生 HTTP 发起请求。无遥测、无第三方中转；本地规则报告与本地规则对话不发起网络请求。
- **上传内容过滤**：AI 报告快照只含分类汇总与按天聚合，从结构上不包含 `note` 字段；勾选「同时参考任务」时只映射 `{horizon,title,dueDate,completed}`，不读取 `details`、耗时、重要度、等待原因或进度历史。Insight 对话只发送你的消息、当前对话历史，以及你手动勾选引用的 Insight 标题与补充说明（最多 5 条）；未勾选引用时只发送问题与当前对话上下文，不读取时间备注或其他任务。**注意：明文同步 JSON 的范围更广——它包含备注原文、任务字段与补充说明、推进记录、习惯、灵感与对话记录。**
- **覆盖率**：`已记录时间 / 已流逝时间`。已流逝时间按当前时刻在各自然日内的切片求和；记录被裁剪到区间与自然日边界交叉处；未记录部分即留白。未来时间不计入分母。
- **饼图**：各分类分钟数 + 留白分钟数 = 区间已流逝分钟数；占比默认以区间已流逝分钟数为分母，摘要同时给出占已记录时间的比例。
- **任务隐私**：AI 报告不会自动读取任务详情；只有在用户勾选「同时参考任务」时，才发送标题、目标日期、完成状态、层级。Insight 对话只在你手动勾选引用时发送对应 Insight 的标题与补充说明，不会自动上传其他任务字段、时间备注或推进记录。

---

## 五、测试与验收

```powershell
npm run typecheck      # 主进程、preload、渲染层、测试全部 TypeScript 严格检查
npm test               # Vitest：108 项测试（日期、统计、数据库/服务、AI、提醒、同步、快捷键等）
npm run build          # electron-vite 生产构建（out/）
npm run test:e2e       # 构建后运行真实 Electron + 本地 mock DeepSeek 端到端验收
npm run build:mobile   # 手机端静态资源（mobile/www）
npm run sync:android   # build:mobile + cap sync android
npm run apk:debug      # 同步资源并构建 debug APK（需 JDK 21 + Android SDK；见下文）
npm run dist           # 生成 release/win-unpacked 与 NSIS 安装包
```

### 自动化验收覆盖

**Vitest（`tests/`）**：日期滚动窗口与自定义区间、统计裁剪/覆盖率/跨午夜、数据库迁移与服务 CRUD、Todo/Task/Insight 新字段与等待原因、推进记录及级联删除、习惯打卡与统计、灵感箱、Zod 契约与 AI 报告校验、DeepSeek 协议 mock、Insight 对话本地降级、快捷键分配、提醒调度、明文同步 payload（version 3 及 v1/v2 向后兼容）/合并/墓碑/预设保护/收敛性。当前 **8 个测试文件 108 项全部通过**。

**桌面端到端（`e2e/verify.mjs`，真实 Electron + 本地 mock DeepSeek）**：测试数据在独立 `.e2e-data/`，不触碰正式数据；运行时会打开独立测试窗口，适合在可交互桌面手动执行。

- 时间记录、重叠拒绝、自定义词条、统计更新与重启持久化；
- AI 设置保存与掩码、Key 不明文暴露、数据库密文检查；
- mock 校验请求鉴权/模型/JSON 模式、隐私断言（不含私密备注/任务说明/Key，按勾选决定是否含任务标题）；
- 非法 JSON → 自动修复 → 报告渲染；重载与完整重启后历史/偏好/加密 Key 保留；
- 桌面明文文件夹同步：选择隔离文件夹 → 立即同步 → 核对 `shijian-sync.json` 为标准明文 JSON 且不含 Key/偏好 → 手机式导入/合并（自动化模拟客户端）→ 墓碑同步与收敛；
- Todo / Task / Insight 三系统独立增删改、勾选、删除确认、重载持久化。

**桌面快捷键与控件预览回归（`e2e/desktop-preview.mjs`，1440×1000 Edge 无头 + Vite 产物）**：先让 `vite preview` 在 4173 端口提供最新构建，再运行 `node e2e/desktop-preview.mjs`。脚本逐页检查可点击元素的快捷键标记是否缺失、重复、重叠或造成横向溢出，并实际验证全局导航、桌面快速补记、计时器跨页、弹窗焦点隔离、任务推进记录（含快捷短语）、习惯与灵感卡片、本地周报、Insight 对话、DeepSeek 设置面板。本轮 **20 项界面审计、509 个控件绑定全部通过**。

**移动端预览（`e2e/mobile-preview.mjs`，390×844 Edge 无头 + Vite 产物）**：

- 各页无横向溢出、侧边栏隐藏、底部 5 个标签固定可用；弹窗以底部抽屉呈现；
- 录入记录 → 刷新仍存在（`localStorage`）→ 分析饼图/覆盖率 → 本地规则周报生成与历史 → Todo 新增与推进记录 → 刷新/重载后保留；
- 设置显示手机端说明与 SyncPanel 手机互传界面；
- 点击「导出明文文件」真实下载 `shijian-sync.json`，核对明文内容/计数（含推进记录）/不包含密钥字段；清空本地存储后「导入明文文件」恢复记录、任务、推进、报告并能在时间线看到记录。

**Android 构建验证（v1.2.0）**：`npm run apk:debug` 中 `cap sync android` 与 `assembleDebug` 成功；`apksigner verify` 通过（APK Signature Scheme v2，Android debug 证书）；`aapt2 dump badging` 核对包名 `com.reflect.daily`、版本 `1.2.0` / versionCode 3、minSdk 26、应用名「时笺」；APK 内 `assets/public` 已包含本次构建的移动端资源（`index-BhPDL5zN.js`、`index-CyFlD5c1.css`）。

**Windows 构建验证（v1.2.0）**：`npm run dist` 成功生成 `release/Reflect-Setup-1.2.0.exe`（131,171,067 字节）与 `win-unpacked/`，检查 `app.asar` 的版本为 `1.2.0` 且包含本次渲染层产物；安装包未做代码签名。完整校验值见 [v1.2.0 发布说明](docs/releases/v1.2.0.md)。

> 自动化 AI 验收使用本地 mock 验证 DeepSeek 兼容协议、请求内容、错误修复与界面流程；真实 DeepSeek 服务需要填入你自己的 Key 才能调用。项目不会内置或冒用任何密钥。

---

## 六、构建与打包

### Windows 桌面版

```powershell
npm install
npm run build
npm run dist
```

- 打包配置位于 `package.json` 的 `build` 字段：输出目录 `release/`，目标 Windows x64 NSIS，安装包 `Reflect-Setup-1.2.0.exe`，产物包含 `win-unpacked/`。
- 打包使用本地 `node_modules/electron/dist`（`electronDist`）；NSIS 工具首次使用会从 electron-builder 官方源下载，国内网络可设置镜像：

```powershell
$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"
npm run dist
```

- 窗口图标、托盘图标通过 `extraResources` 复制到打包后的 `resources/icon.png` 与 `resources/tray.png`；修改 `scripts/make-icon.ps1` 后重新运行即可生成 `icon.png`、`icon.ico`（多尺寸）与 `tray.png`。
- 当前没有配置代码签名证书，因此生成的安装包未签名；如需公开分发，可后续在 `build.win` 里配置证书或使用云签名服务。
- 调试打包版请用 `REFLECT_DATA_DIR` 隔离正式数据：

```powershell
$env:REFLECT_DATA_DIR = "$PWD\.e2e-data\packaged"
$env:REFLECT_E2E_EXE = "release\win-unpacked\Reflect.exe"
node e2e/verify.mjs
```

### Android APK

环境要求：**JDK 21**、**Android SDK Platform 37**（`ANDROID_HOME` 指向 SDK 根目录；Capacitor 9 生成的 `android/` 工程使用 Gradle 9.8.2 / AGP 9.4.1，minSdk 26、compileSdk 37）。

```powershell
# 首次：若还没有 android/ 工程（仓库已包含）
npx cap add android
# 生成品牌启动图标与启动画面（仓库已生成，修改 build/icon.png 后可重跑）
pwsh -File scripts/make-android-assets.ps1

$env:JAVA_HOME = "C:\Program Files\Microsoft\jdk-21.0.13.103-hotspot"   # 按本机 JDK 路径调整
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
npm run apk:debug
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
```

- 国内网络若 Gradle Wrapper 从 GitHub 下载缓慢，可先从镜像 `https://mirrors.cloud.tencent.com/gradle/gradle-9.8.2-all.zip` 下载同一 zip，放入 `%USERPROFILE%\.gradle\wrapper\dists\gradle-9.8.2-all\<hash>\` 后再运行 Gradle；本仓库的 Wrapper 地址保持官方默认，便于其他环境复现。
- 当前移动端产物使用 **debug 签名**，可安装到 Android 8.0+ 真机/模拟器。上架应用商店需要自行生成正式 release keystore 并配置签名，不应把私钥提交到仓库。
- 发布 APK 时由仓库根目录的 `release/reflect-mobile-v1.2.0.apk` 提供（从 `app-debug.apk` 复制并重命名，不改变内容）。

---

## 七、已知边界与后续可演进方向

- **明文同步无加密**：同步文件包含时间备注、任务补充说明与复盘内容，任何能访问网盘目录的人都能读取；这是按需求做的明确取舍。请勿放在公共共享目录；若未来要上公网或多用户共享，应另行评估加密与密钥管理。
- **同步是显式操作**：电脑端需要点击「立即同步」或导入/导出，不会后台自动监听 SQLite 变化；手机端需要手动导入/导出并通过网盘/文件系统传递；没有自动双向实时同步，也没有内嵌网盘 SDK。
- **合并为整条记录级 LWW**：同一记录在两个离线设备上同时被修改时只保留时间戳较新的一版；不逐字段合并；设备时钟需准确。网盘产生的冲突副本需要用户先处理成标准的 `shijian-sync.json`。
- **手机端 DeepSeek 是可选的**：不配置 Key 时只运行离线本地规则、不发起 AI 网络请求；配置 Key 后由 Android Keystore 加密保存并经原生 HTTP 直连 DeepSeek，可将生成的报告与对话留在本机或随明文同步流转。Keystore 只保护本机保存的 Key，不等同于同步文件的加密。
- **自动化未在真机/模拟器上驱动 UI**：本环境无可用 Android 设备，v1.2.0 的 APK 只做编译、签名与静态验证；手机界面通过 390×844 移动浏览器预览、Capacitor WebView 配置与共享逻辑单测验证。Android Keystore 加解密和原生 HTTP 请求代码会编译进 APK，但在本环境未做真机端到端直连验证；首次在真机配置 Key 时请以「测试连接」或一次简短对话确认。系统分享面板/文件选择器行为可能因厂商 ROM 略有差异，详见同步说明排查。
- **APK 为 debug 签名**：仅适合个人安装；未做 release 混淆/签名、上架商店、Play 更新或自动更新机制。
- **真实 DeepSeek 服务**：自动化使用本地 mock 或离线本地规则；桌面端真实连通性曾在 v1.1 用本机加密 Key 做过最小 `/models` 与 `/chat/completions` 验证（未输出或公开 Key）；v1.2.0 新增的手机直连与桌面 Insight 对话在无真实 Key 的环境中只验证到协议解析、错误映射与离线降级。真实服务会产生费用，需使用自己的 Key。
- **提醒依赖桌面应用运行**：到点提醒在应用运行时生效；关闭应用（包括从托盘退出）后不会弹窗。手机端没有每日提醒/桌面通知。
- **安装包未签名**：Windows 首次运行可能遇到 SmartScreen 提示。
- **单机单用户**：桌面无账号体系；手机与电脑之间通过用户自己的网盘/文件交换明文 JSON；不提供云端中转、权限管理或多人协作。
- **时间粒度**：当前按分钟记录与展示，时间线按开始日期归组；若要做小时格点拖拽、日历视图，可复用既有记录表与 `shared/analytics.ts` 的裁剪口径扩展。
- **AI 输出为建议而非事实判断**：报告标注「数据依据」，界面明确提示仅供参考；不存在心理诊断或医疗建议。
- **平台**：桌面端只针对 Windows 打包与测试；Android 端由 Capacitor 生成原生工程，未生成 iOS 工程（需 macOS + Xcode）。

---

## 八、常见问题

**Q：关闭桌面窗口后应用去哪了？**  
A：默认最小化到系统托盘继续提醒；右键托盘图标选「退出 Reflect」才是真正退出。

**Q：保存 API Key 后为什么只显示尾号？**  
A：密钥在桌面渲染层与主进程对外接口中都不回显，只在主进程内部解密用于请求；显示尾号是为了确认当前用的是哪一个 Key。重新保存时留空输入框会保留原密钥。手机端只在 APK 原生侧保存 Keystore 加密后的密文，渲染层只看到是否已配置与尾号；浏览器预览不能使用原生存储，填写的 Key 只留在当前会话且不能发起直连。

**Q：手机怎么看到电脑上 DeepSeek 写的复盘？**  
A：可以任选一种：在电脑生成报告后，进入「设置 → 明文网盘同步 → 立即同步」写入文件，再按 [docs/同步说明.md](docs/同步说明.md) 把最新 JSON 传到手机并「导入明文文件」，打开手机「复盘 → 历史复盘」即可；也可以在手机 APK 的「复盘 → 配置 DeepSeek」填入自己的 Key，直接在手机生成报告或进行 Insight 对话。未配置 Key 时手机只运行本地规则。

**Q：明文同步安全吗？**  
A：按你的要求不做加密，所以它和把备忘录放进网盘一样，取决于你对网盘目录的权限控制。请不要放公共共享目录；文件里包含备注原文和任务说明。API Key 不会进入同步文件。

**Q：为什么饼图里有一大块灰色？**  
A：灰色是尚未记录的留白时间，不是错误。软件不会替你把没记录的时间猜成某一类；随时补记，比例会随之更新。

**Q：为什么「今天」的已流逝时间不是 24 小时？**  
A：当天只计算从零点到当前时刻已经流逝的时间；未来时间不计入分母；历史日期按完整自然日计算。

**Q：记录时间重叠怎么办？**  
A：保存时会拒绝并列出冲突记录，请先调整时间或编辑原记录；这是为了避免同一段时间被重复计入统计与 AI 建议。

**Q：误删了任务或记录能恢复吗？**  
A：桌面端和手机端都是即时持久化删除，没有回收站；删除前会二次确认。删除会通过明文同步的墓碑机制传播到另一台设备。重要数据请定期用「导出明文文件」或备份数据库目录。

**Q：为什么手机端有时候提示同步成功，但网盘里没变？**  
A：手机端「导出明文文件」会生成本地文件并打开系统分享面板；只有你在分享面板里选择了网盘 App 并完成保存/上传，网盘里才会更新。如果取消分享，手机数据不受影响，但网盘文件不会变。请按同步说明重新导出并明确选择网盘。

---

*Reflect 的出发点：不追赶时间，只是更清楚地看见它。*
