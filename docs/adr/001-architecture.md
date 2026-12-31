# ADR 001: Architecture of the Local AI Workbench desktop app

Status: accepted, 22 December 2026. The owner decided this in chat.

## Context

The owner wants a desktop app that feels like the Claude app. It should:
- reach Claude through the owner's existing subscription, with no API key and no second bill;
- balance local inference on the RTX 5070 Laptop GPU (8 GB) against Claude, to cut Claude usage;
- import projects from three sources: Claude Code projects, a claude.ai data-export zip and the Desktop `My Files` folders;
- run several agents in parallel inside a project, through a chat interface;
- ship as an executable with an installer.

The spec (`Local_AI_Platform_Master_Spec.md`) stays the contract for the job-assessment features. This ADR overrides two of its rules, at the owner's request: no cloud models, and only local handling of CV and job data.

## Decision

```
Electron shell (installer, tray, Start-menu icon)
 ├─ Angular UI: chat, projects, agents panel, usage panel
 └─ starts and stops the local services:
     ├─ Spring Boot backend (Java 21, packaged as a jar with a bundled JRE)
     │   ├─ Router: picks the local model or Claude for each request
     │   ├─ LocalProvider: Ollama (qwen3:4b, nomic-embed-text)
     │   ├─ ClaudeProvider: runs the official `claude` CLI in print mode with JSON output.
     │   │     It uses the CLI's own sign-in; the app never reads or stores tokens.
     │   ├─ AgentManager: N parallel `claude` sessions per project, each with its own working directory and session id
     │   └─ ProjectImporter: ~/.claude/projects, claude.ai export zip, My Files folders
     ├─ PostgreSQL 17 + pgvector (embedded binaries, so Docker isn't needed)
     └─ Ollama (native Windows service)
```

### Router policy (first version)

| Request | Goes to |
|---|---|
| Embeddings, summarising, classifying, extracting, short Q&A, drafting the first pass | Local model |
| Code changes inside a project, multi-step agent tasks, long reasoning, anything the user marks "Claude" | Claude |
| Local answer is low-confidence (self-check fails, or the user clicks "ask Claude") | Escalated to Claude, with the local draft and RAG context attached so Claude's prompt stays small |

Ways to save Claude usage:
- Retrieve context from the local vector store and summarise it locally, so only the relevant chunks go to Claude.
- Compact long chat history locally before it goes to Claude.
- Show a usage panel built from the CLI's reported usage.

### Limits that Anthropic sets

- claude.ai chats and Projects have no API, so they come in through the owner's manual data export, as a one-time copy.
- Agents run through Claude Code. The features available are therefore Claude Code's: tools, file edits, web search, MCP and sub-agents. Features only found in the claude.ai app, such as its artifacts UI and voice, are not reproduced.

## Consequences

- CV and job data may go to Claude, by the owner's choice. The project folder syncs to OneDrive.
- Docker Desktop is optional. It is only needed if the embedded Postgres turns out to be unworkable.
- Build effort is capped: the owner allows at most 25% of the weekly plan usage and a stop at 50%. Work is done in small vertical slices, recorded in `BUILD_STATUS.md`.

## Amendment, 22 December 2026: backend runs inside Electron

When the app was built, the Spring Boot, embedded Postgres and Angular design was replaced with a single Electron app. Its Node main process is the backend, and the UI is plain HTML and JS. The reasons:
- RAM. The laptop has 23 GB and the owner asked for lower memory use. One process instead of a JVM, a database and a browser saves about 1 GB.
- A single installer with no server processes to manage.

Storage is JSON files in `%APPDATA%\AI Workbench`. Project search uses an in-process vector index built with `nomic-embed-text`. The spec's job-assessment features (Phases 2 to 7) are not built yet. They can be added to this app later.