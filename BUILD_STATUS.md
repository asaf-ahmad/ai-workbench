# Build status: Local AI Workbench

Contract: `Local_AI_Platform_Master_Spec.md` (revision 1.0), with `VS_Code_Implementation_Prompt.txt`.
Last updated: 22 December 2026.

## Where things stand

The **AI Workbench desktop app is built and tested** (23 December 2026). The installer is `desktop\dist\AI Workbench Setup 1.0.0.exe`, and the guide is `desktop\README.md`.

Verified on this laptop:
- Local replies come from qwen3:4b on the RTX 5070.
- Claude replies run through the Claude Code CLI on the owner's subscription. Lean mode makes a new chat cost about 1k tokens, against about 90k for a default Claude Code session.
- The router has unit tests.
- **Claude Code import:** the audit found every transcript on disk. Both real sessions were imported with all their prompts (17 of 17 and 4 of 4).
- **Resume:** a resumed, forked copy of a session quoted that session's first message word for word.
- **claude.ai import:** tested with a synthetic export zip. Real data needs the owner's export.
- **My Files import:** 36 folders found.
- **Agent:** a real agent created a file in a test project.
- **Project indexing:** the right file ranked first.
- The packaged app's end-to-end self-test passes, with screenshots.

Open items:
- `qwen3:4b` is the variant that always reasons first, so it spends hidden tokens on every reply. The faster `qwen3:4b-instruct` couldn't be downloaded because Ollama's server lookup kept failing. The Home page offers a one-click download.
- The installer isn't code-signed, so SmartScreen shows a warning.
- WSL2 install returned exit code 1. It's no longer needed.
- Phases 2 to 7 of the spec (job assessment) are not built.
## Decisions

| Date | Decision |
|---|---|
| 22 Dec 2026 | **Architecture change, see `docs/adr/001-architecture.md`.** Claude is reached through the owner's subscription via the official Claude Code CLI. A router balances local and Claude. Imports come from Claude Code projects, a claude.ai export and My Files. The app is an Electron desktop app. CV and job data may go to Claude. |
| 22 Dec 2026 | **Usage cap:** spend at most 25% of the weekly plan on this build. Stop when weekly usage reaches 50%. Usage is logged to `~/.claude/usage-log.jsonl` by the status line. |
| 22 Dec 2026 | The project lives in `Desktop\My Files\5 Coding and Data\Local LLMs`, which OneDrive syncs. The owner was told that uploaded CVs, job data, backups and logs under `runtime/` will sync to OneDrive, and chose this. It departs from the spec's local-only data rule. Inference stays local. |
| 22 Dec 2026 | Stack: Spring AI 2.1.1 with Spring Boot 4.2.1, Java 21, Angular 22, PostgreSQL 17 with pgvector. To be confirmed in `docs/adr/001-stack.md` once installed. |

## Phases

| Phase | Status |
|---|---|
| 0. Audit and base setup | In progress |
| 1. Real vertical slice | NOT_RUN |
| 2. Profile, documents and RAG | NOT_RUN |
| 3. Job catalog and assessment | NOT_RUN |
| 4. Agent workflows and feedback | NOT_RUN |
| 5. Hardening and operations | NOT_RUN |
| 6. Training toolkit | NOT_RUN |
| 7. Optional GPU training smoke | NOT_RUN, needs separate consent |

Acceptance criteria A01 to A20 are all NOT_RUN. A01 will be checked once `scripts/preflight.ps1` runs with the installed tools.

## Measured hardware (PowerShell CIM queries and `nvidia-smi`, 20 December 2026)

| Item | Measured |
|---|---|
| OS | Windows 11 Home Single Language, 10.0.26300, 64-bit |
| CPU | AMD Ryzen 9 8940HX, 16 cores |
| RAM | 23.1 GB usable, 9.5 GB free at the time |
| GPU | NVIDIA GeForce RTX 5070 **Laptop** GPU, 8151 MiB VRAM, 7891 MiB free |
| NVIDIA driver | 610.91 |
| Disk | C: 723 GB free |
| Ports 4200, 8080, 11434, 5432 | All free |
| Windows long paths | Disabled. The project root is 69 characters long, so deep `node_modules` paths may hit the 260-character limit |

## Versions available from official sources (checked 20 December 2026)

| Component | Version | Source |
|---|---|---|
| Spring AI | 2.1.1, stable release | Maven Central |
| Spring Boot | 4.2.1, stable release and current Initializr default | Maven Central, start.spring.io |
| Compatibility | Initializr offers its Spring AI Ollama, pgvector and Tika starters for Boot 4.0.0 up to, but not including, 4.3.0-M1 | start.spring.io |
| Java | Temurin 21.0.13 | winget |
| Angular CLI | 22.3.2, needs Node ^22.22.3, ^24.15.0 or >=26.0.0 | npm registry |
| Node LTS | 26.15.1 | nodejs.org, winget |
| Docker Desktop | 4.103.0 | winget |
| Ollama | 0.40.25 | GitHub releases, winget |
| pgvector image | `pgvector/pgvector:1.0.0-pg17` (digest to be pinned when pulled) | Docker Hub |

## Findings that affect the build

1. **VRAM is 8 GB.** Start with `qwen3:4b`. `qwen3:8b` must be measured. `qwen3:14b` (about 9.3 GB) cannot fit fully on this GPU, so it is out of scope.
2. **OneDrive syncing:** see Decisions. OneDrive may also lock files while `npm install` or Maven builds run. If that causes EPERM errors, pause syncing during installs.
3. **Docker needs WSL2,** which is being installed. A restart is probably needed afterwards.
4. **RAM will be tight** with Docker, Java, Node, Ollama, VS Code and a browser open together. Memory limits will be set for this project only: the database is capped at 1 GB, and the Java heap will be capped at 1.5 to 2 GB.

## Blockers

| Blocker | Needs |
|---|---|
| WSL2 and Docker Desktop | Installer running. Then a restart, probably, and accepting the Docker licence on first launch |

## How to resume

1. Open this folder.
2. Run `powershell -ExecutionPolicy Bypass -File scripts\preflight.ps1`.
3. Continue from "Next action" above.

## Release check, 24 December 2026 (voice, teams, schedule, auto-import)

Developer → Tester → Manager process. The Tester found 8 bugs and several smaller issues; all were fixed and re-tested, and the Manager signed off with no blocking issues.

| Check | Result |
|---|---|
| `test/team.test.js` | 23/23 |
| `test/scheduler.test.js` | 17/17 |
| `test/claudeai-import.test.js` | 13/13 |
| `test/claude-stream.test.js` | 9/9 (the cost and tokens from a real sub-agent run add up exactly to Claude's totals) |
| `test/features.js`, `test/smoke.js` | OK |
| `test/ui-shots.js` | 8 views render, no renderer errors (Settings was blank before the fix) |
| Packaged `--voicetest` (`dist\win-unpacked`) | word-perfect, 1.45 s transcription on CPU |
| Live team job (Software team, haiku) | Developer → Tester hand-off, tests passed, 2 lessons proposed |

Fixed after review:
- Copy buttons (clipboard permission).
- Cost was double counted.
- Re-import overwrote messages typed in the app.
- Past one-time schedules ran when re-enabled.
- Invalid times, days and dates were accepted.
- Empty chat was saved before the job limit check.
- Null lessons crashed.
- Unsafe document names.
- Last stream line was lost.
- Pre-approved commands now refuse bare interpreters and `npm run <script>`.
- `shell:open` no longer runs files.

Not yet exercised live:
- The Browser Operator (Claude in Chrome) upload flow.
- Voice with a real microphone; tested only with synthetic speech.

Installer: `desktop\dist\AI Workbench Setup 1.0.0.exe` (24 Dec, 09:49).

## Local-first routing and training, 24 December 2026

- Memory index: every claude.ai chat, project doc, project instruction and claude.ai memory (6,408 passages, built in 209 s). The local model searches it on every question.
- Fine-tune: QLoRA on Qwen3-4B-Instruct using only the user's own messages and documents (1,450 training pairs, 27 min). Claude's replies were not used, per Anthropic's terms. Saved as Ollama model `workbench-me`.
- Measured on 40 held-out questions: base model + memory 58% correct, fine-tuned + memory 45%, fine-tuned alone 13%. **Default stays `qwen3:4b-instruct` + memory.**
- Answer check: hedge detection, then a grounding check (every number, ID and acronym expansion must appear in the notes), then the model's self-check. Final config: 21 of 40 kept locally (17 right, 4 wrong); 19 sent to Claude.
- Escalation only while weekly plan usage is under 75%. GPU guard: one job at a time, CPU fallback during training, above 85 °C or when VRAM is low.
- Real-app route test: 2 questions kept locally, 2 escalated to Haiku (one hedge, one invented multiplication result that Haiku corrected). Claude cost $0.0026.
- Known limit: when the user's own files disagree (CV says 70%, another doc says 90%), a local answer can match one source and be kept.
- Tests: routing 16/16, team 23/23, scheduler 17/17, claudeai-import 13/13, claude-stream 9/9, features OK, smoke OK, UI shots clean.

## Learning page, 25 December 2026

- New **Learning** page: what the local AI knows per area (passages from chats and documents, files it can't read), how its checked answers do per area (passed / sent to Claude / held), and recent misses split into "missing knowledge" vs "had the notes, answer failed".
- "What I want it to learn": type a topic, see how much your memory holds on it (close matches only, score 0.6+; an unrelated topic scores Thin/Nothing), save topics, add a folder of documents (memory updates by itself), and save a training plan to `%LOCALAPPDATA%\AIWorkbench-train\plan.json`.
- `training/build-dataset.js` reads the plan with `PLAN=<plan.json>` and keeps only documents from the planned projects or passages mentioning the planned topics. Training is never started from the app.
- Local answers now record their area (project, or the project most memory hits come from) and how many notes were found.
- Known limit: the claude.ai export doesn't link chats to projects, so imported chats count under "General".
- Tests: learning 4/4, all earlier suites pass, UI shots clean.

## Teach a topic + knowledge map, 25 December 2026

- Learning page: **Teach it something** (topic, your files or drag-drop, folders, optional web research by Claude, optional Chrome), a live **How it learns** pipeline (collect → web → read and index on GPU → memory → map), and a **knowledge map** (areas left, taught topics with subtopics right, colored by close matches in memory) that redraws after each run.
- Word (.docx) and PowerPoint (.pptx) are now readable everywhere (src/office.js).
- Web research runs isolated (no MCP connectors, skills or plugins; WebSearch/WebFetch/Read/Write/Glob only, writes only in the topic folder). Measured: without isolation a one-line call loaded ~700k tokens; Quick research cost $5.25 → $0.06 API-equivalent after isolating.
- Real runs (scratch data): "Product management" from 3 DPM files + Sonnet research (13 pages, 6 notes) then two Quick runs; 16 subtopics, notes cite real URLs. Plan usage: the first, unisolated Sonnet run took ~9% of a week; isolated Quick runs barely move it.
- Claude-written notes go into memory (retrieval) only, never into fine-tuning data.
- Tests: learning 9/9, all suites pass, UI shots clean.
