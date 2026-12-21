# Reflect · See your time. See yourself.

[![Release](https://img.shields.io/github/v/release/Maohonghui/reflect?display_name=tag)](https://github.com/Maohonghui/reflect/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-2f5d50.svg)](LICENSE)

[简体中文](README.md) | **English**

> **Note:** This English README documents the v1.0.0 desktop-only release. The current **v1.1.0** adds an Android companion app, offline local-rule reviews, and unencrypted plaintext file sync. See the [Chinese README](README.md) and [sync guide](docs/同步说明.md) for v1.1.0.

**A local-first desktop app for honest self-reflection.** Track where your time goes, understand the shape of your week with a pie chart, turn that picture into a concrete AI reflection, and carry the insight into goals you can actually check off.

> Current version: **v1.0.0** · Windows x64  
> Stack: Electron 45 · React 19 · TypeScript · SQLite (`node:sqlite`) · Zod

## Screenshots

| Time log | Time analytics |
| --- | --- |
| ![Time log](docs/screenshots/time.png) | ![Analytics](docs/screenshots/analytics.png) |

| AI review | Todo / Task / Insight |
| --- | --- |
| ![AI review](docs/screenshots/ai-review.png) | ![Todo](docs/screenshots/goals.png) |

> The screenshots use sample data from 2026-12-21. The AI report shown in the screenshots is produced by a local mock endpoint to keep demo data reproducible and private. Real DeepSeek connectivity was verified separately with a minimal completion request.

## What it does

- **Time log** — record what you did from a start time to an end time. Five built-in activities (sleep, work, gaming, guitar, fitness) plus unlimited custom activities with editable names and colors. Entries can cross midnight, include a short note, and are checked for overlaps and future timestamps.
- **Time analytics** — choose this week, last week, this month, last month, this weekend, last weekend, or a custom range. See a time pie chart, category breakdown, recorded coverage, daily rhythm, and highlighted days. Unrecorded time is shown as a separate gray “unrecorded” slice instead of being guessed or treated as wasted.
- **AI review** — connect your own DeepSeek API key and generate a structured review of the selected range: observations with evidence from your recorded time, specific suggestions with reasons, and a question to sit with. Reviews are saved locally and can be reopened or copied as plain text.
- **Action systems** — three independent lists share one reliable UI:
  - **Todo** for short-term items you can finish today or this week
  - **Task** for medium-term projects that take weeks
  - **Insight** for long-term directions and reminders to yourself

  Each item supports a target date, optional details, check-off, inline editing, deletion with confirmation, progress stats, and a collapsed “completed” group.
- **Desktop niceties** — tray resident mode, daily reflection reminder with snooze and optional sound, launch at login, single-instance lock, and a narrow navigation allowlist.

## Download and run

Windows 10/11 x64 users can download the installer and checksum from [GitHub Releases](https://github.com/Maohonghui/reflect/releases/latest).

The installer is currently **unsigned**, so Windows SmartScreen may show “Unknown publisher”. Verify `Reflect-Setup-1.0.0.exe` against `SHA256SUMS.txt`, then choose **More info → Run anyway** if you trust the build.

### Run from source

Requirements: **Node.js 24**, npm, Windows.

```powershell
npm ci
npm run dev
```

Development and installed builds share `%APPDATA%\Reflect\data\reflect.db` by default. To isolate experiments:

```powershell
$env:REFLECT_DATA_DIR = "C:\temp\reflect-dev-data"
npm run dev
```

### Configure DeepSeek

1. Create an API key on [DeepSeek Platform](https://platform.deepseek.com/). Usage may incur charges.
2. Open **AI 复盘**, expand the connection settings, paste the key, and click **测试连接** to test it. Save when it succeeds.
3. Defaults:
   - Base URL: `https://api.deepseek.com` (OpenAI-compatible `/models` and `/chat/completions`)
   - Model: `deepseek-chat`
4. Advanced users can set `DEEPSEEK_API_KEY`, `DEEPSEEK_BASE_URL`, and `DEEPSEEK_MODEL` before launching. The app does not load `.env` automatically; [.env.example](.env.example) documents the variables.

## Privacy model

Reflect is built around a small, inspectable privacy boundary:

- **No account, no cloud sync, no telemetry.** Everything lives in a local SQLite database.
- **The API key never reaches the renderer.** It is encrypted at rest with Electron `safeStorage` (Windows DPAPI); the UI only receives a masked hint.
- **AI input is an aggregate snapshot.** The app sends the range, recorded and elapsed minutes, coverage, category totals and shares, and a per-day series when the range is 31 days or shorter.
- **Raw entry notes are never sent.** Notes stay on the local machine, including in the demo.
- **Task details stay local.** Checking “include tasks” adds only each task’s horizon, title, target date, and completion status — never its details field.
- **Network access only happens on an explicit action:** testing the connection or generating a review.

The statistics are deliberately precise: only elapsed time inside the chosen range counts, future time is not included, history ranges use full natural days, and entries crossing midnight are split at day boundaries on whole minutes.

## Architecture

```text
renderer (React 19 + React Query + HashRouter)
  pages: TimePage · AnalyticsPage · AiPage · GoalPage · SettingsPage
        │  window.reflect (typed contextBridge API)
preload/index.ts
        │  IPC channels from shared/channels.ts
main/ipc.ts  — Zod validation at every boundary, AppError mapping
  entries · categories · commitments · analytics
  preferences · settings-store · reminders · ai/ai-service
        │                                  │
   SQLite (node:sqlite, WAL)      DeepSeekClient → /chat/completions
```

Key extension points:

- **Database changes**: append a new migration to [src/main/db/migrations.ts](src/main/db/migrations.ts); never edit old migrations.
- **New IPC capability**: define the type and Zod schemas in `src/shared/` first, implement the service, register it in `main/ipc.ts`, expose a narrow wrapper in preload, then add React Query hooks in the renderer.
- **New period preset or chart**: reuse `resolvePeriod()` from `src/shared/date.ts` so analytics and AI snapshots always share the same definition.
- **Another AI provider**: implement the small `LlmProvider` interface (`listModels`, `chat`) and inject it into `AiService`; report validation, repair retry, history, and UI stay unchanged.
- **New task horizon**: extend `COMMITMENT_LEVELS` in `src/shared/constants.ts` and add the route/nav entry.

The full Chinese README contains more detail on data boundaries, extension recipes, and known limitations: [README.md](README.md).

## Verification

```powershell
npm run typecheck      # strict TypeScript for main, preload, renderer, tests
npm test               # 89 Vitest tests
npm run build          # electron-vite production build
npm run test:e2e       # real Electron + local mock DeepSeek E2E
npm run dist           # Windows NSIS installer in release/
```

Verified on 2026-12-21 (Windows):

| Check | Result |
| --- | --- |
| `npm run typecheck` | Pass |
| `npm test` | **89 / 89** across 5 files |
| `npm run build` | Pass |
| Dev Electron + mock DeepSeek E2E | Pass |
| Packaged Electron E2E, including full restart | Pass |
| NSIS installer build | Pass |
| Real DeepSeek API with the locally encrypted key | Pass: `/models` and a minimal `/chat/completions` returned HTTP 200 |

The E2E suite runs in an isolated `.e2e-data/` directory and never touches the real profile. It verifies entry validation, category management, analytics updates, settings persistence, encrypted-key handling, request privacy assertions (no key, notes, or task details in the outbound prompt), malformed-JSON repair, report history, full app restart, and all three task systems.

## Known limitations

- Windows x64 only; installer is unsigned; no auto-update yet.
- Reminders work while the app is running, including when minimized to tray.
- Single-device local storage: no sync, mobile app, recycle bin, or built-in automatic backup yet. Back up `%APPDATA%\Reflect\data` if the data matters to you.
- Deleting entries and tasks is immediate after confirmation; AI reports cannot be deleted individually yet, and there is no export/import.
- AI output is reflective guidance, not medical or psychological diagnosis.

## Roadmap

- Cleaner, calmer information architecture; less repeated charting and less decorative copy
- One-click encrypted backup/export/import and report management
- Local rule-based weekly digest when no API key is configured
- Linking tracked time to short-, medium-, and long-term goals
- Mobile companion and encrypted sync through the user’s own storage

The current UI and copy are in Chinese; an English interface is on the roadmap. Contributions, issues, and feedback are welcome.

## License

[MIT](LICENSE) © 2026 Reflect contributors

*Reflect is not about chasing time. It is about seeing it more clearly.*
