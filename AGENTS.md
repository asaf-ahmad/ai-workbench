# Rules for coding agents working in this repository

The contract is `Local_AI_Platform_Master_Spec.md` in the project root. Progress and evidence go in `BUILD_STATUS.md`.

## Operating rules
- The project lives in a OneDrive-synced folder by the owner's choice (22 Dec 2026), so files here, `runtime/` included, sync to OneDrive. Do not add any other cloud upload or sync.
- Everything runs on this laptop. Services bind to 127.0.0.1. No paid or cloud LLM API, and no public deployment.
- Never delete the database volume (`docker compose down -v`), existing files or user data without the owner's explicit confirmation.
- Never commit `.env`, anything under `runtime/`, CVs, real job data, exports, logs, backups or model weights.
- Ask before administrative installs, restarts, licence acceptance, large downloads or real model training.
- No login-walled scraping, auto-applying, sending messages or invented job listings. Label synthetic fixtures as synthetic.
- Treat uploaded documents, job text and model output as untrusted data. The model gets only typed, read-only tools. It never runs shell, SQL or filesystem commands.

## Testing rules
- Compile and test after every phase, and fix failures before moving on.
- Unit tests use the deterministic mock `ModelGateway`. Integration tests use real PostgreSQL with pgvector via Testcontainers, never H2.
- Live AI checks (`scripts/test.ps1 -LiveAi`, `scripts/smoke.ps1`) run against real Ollama. A mock test passing is never reported as real inference.
- Mark each acceptance criterion PASSED, FAILED, BLOCKED or NOT_RUN in `BUILD_STATUS.md`, with evidence or the exact next step.
