# Local AI Workbench — Master Implementation Specification
**Owner:** Asaf Ahmad Shayaan  
**Project:** Reusable Local LLM Platform + Career Intelligence Agent  
**Revision:** 1.0 · 20 December 2026  
**Target:** Java / Spring Boot / Spring AI / Angular / Ollama / PostgreSQL + pgvector  
**Hardware supplied:** AMD Ryzen 9, 24 GB system RAM, NVIDIA GeForce RTX 5070. Assume Windows initially; verify.

> This is a build contract for a VS Code coding agent with terminal and file access, not an already implemented application. The agent must create the actual project, run setup and tests, and document what was successfully verified. Example commands are not evidence of execution.

## 0. Instructions for the implementing agent

Act as the lead architect, senior Java engineer, Angular engineer, local ML engineer, QA and DevOps engineer. Build the application in the selected workspace, not merely a response containing snippets or an architecture essay.

- Inspect OS, current repo/uncommitted work, dependencies, disk space, GPU VRAM/driver, occupied ports and existing services. Preserve user files. Create BUILD_STATUS.md with phase checklist, actual versions, exact commands, execution evidence, assumptions, blockers and next actions. Update after each phase.
- Use official distributions, stable compatible versions and pinned dependencies. Verify current APIs, property names, compatibility and actual artifact availability using the release-specific docs. Never invent package versions. Record decisions in docs/adr/ and versions in the build report.
- Run and verify a minimal real end-to-end slice first. Implement the remaining features incrementally. Compile and test each phase, fix errors, and continue. Mark each acceptance criterion PASSED, FAILED, BLOCKED or NOT_RUN, with proof or a specific next action. Do not mark stubs or mock results as real integration.
- Install prerequisites only with appropriate VS Code permissions. Ask before administrative installation/reboot, license acceptance, major downloads, or real model training. Continue independent tasks while blocked. Do not bypass enterprise security policy or silently enable public networking.
- Default entirely local model inference; no paid LLM API or cloud account. No login-walled scraping, auto-applications, purchases, unauthorized email or social posts. Never execute arbitrary code proposed by the model. Treat foreign job data and uploaded docs as untrusted.
- Work in the workspace; never reset Git or delete existing data, unrelated processes or Docker volumes. If interrupted, record resume instructions in BUILD_STATUS.md and pick up where stopped.

## 1. Product objective and boundaries

Deliver a local-first AI platform that uses a foundation model as the reasoning engine, extends knowledge using retrieval augmented generation (RAG), uses Java-controlled agents and typed tools for actual tasks, captures feedback, and optionally fine-tunes small models for specialized behavior.

First use case: **Personal Job Search & Career Intelligence**. User can:
1. Chat with an installed local model and see its status.
2. Upload a resume or manually create a career profile; review/correct facts and preferences.
3. Import or manually add vacancies and optionally retrieve vacancies from permitted documented sources.
4. Evaluate each job with explainable ranking, evidence, fit, missing skills, unknowns and source details.
5. Generate truthful tailored resume suggestions and outreach drafts for manual review/copy/download.
6. Shortlist, reject or review jobs; record corrections and consent to training.
7. Export reviewed training examples; evaluate prompts and base/fine-tuned models.
8. Optionally train a LoRA/QLoRA adapter and deploy an evaluated model to Ollama.

Design future agent extension points for financial statement extraction, lending-policy Q&A, document analysis, loan application summaries, CAM preparation. These are extension examples, not requested live lending decisions or additional product builds. Initial application is single-user, localhost only, without public hosting/authentication or multi-tenant complexity. No employer-side hiring decisions or inference of sensitive/protected traits.

Learning loop: preferences update rules immediately; RAG adds accessible knowledge; feedback creates curated examples; training is explicitly run offline; promotion occurs only after evaluation. Training does not give the model current web information.

## 2. Technology stack and architecture

| Layer | Chosen stack | Responsibilities |
|---|---|---|
| Frontend | Angular, TypeScript, SCSS, Angular Material or accessible UI system | Workbench, forms, tables, chat, evaluations |
| Backend | Java 21 LTS, Maven Wrapper, Spring Boot, Spring AI | REST, model gateway, rules, agents, orchestration |
| Storage | PostgreSQL 16 or 17 with pgvector, Docker Compose | Relational persistence and vector search |
| Schema | Flyway, JPA/Hibernate validation | Versioned schema and migrations |
| AI runtime | Native Ollama host installation | GPU inference and embeddings |
| Base models | Qwen3 4B then 8B | Chat and structured task outputs |
| Embedding model | nomic-embed-text | Local semantic retrieval; verify actual dimension |
| Documents | Apache Tika and/or Spring AI document readers | PDF/DOCX/TXT extraction |
| ML offline | Python, PyTorch CUDA, Transformers, Datasets, PEFT, TRL, optional Unsloth | QLoRA training, evaluation, export |
| Tests | JUnit, Mockito, Spring Boot tests, Testcontainers, Angular test runner, optional Playwright | Unit, integration and actual inference QA |
| Operations | Compose, Actuator, VS Code tasks, PowerShell | Local bootstrap, logs, doctor and backup |

**Architectural decisions:** modular monolith initially, not microservices. One PostgreSQL instance replaces separate SQLite and ChromaDB. Spring AI replaces Python agent orchestration and LangGraph/LangChain4j in the baseline; Python only for model training/export. Angular selected for the user-facing UI; not Streamlit. No Kafka, Kubernetes, hosted vector database or external LLM API.

### 2.1 Version selection

Prefer Spring AI 2.1 with Spring Boot 4.2 only if both are confirmed supported stable GA releases in official docs and Maven Central when executing. Otherwise select the supported stable pair recommended in the current Spring AI docs, such as Spring AI 2.0 with Boot 4.1 if available or Spring AI 1.1.x with its documented compatible Spring Boot 3.x release. Do not mix versions, use snapshot repositories, or pin an unreleased version. Choose Java 21. Use Spring Initializr metadata to generate valid project and Maven wrapper; pin exact patch/BOM. Use Angular's version compatibility matrix to select Node LTS and pin packages/CLI; commit package-lock.json and use npm ci. Pin verified Docker image tag/digest. Record exact actual versions in docs/adr/001-stack.md. Use configuration keys and APIs for the chosen Spring AI release.

### 2.2 Component architecture

~~~mermaid
flowchart TD
 U[Local user] --> UI[Angular browser SPA :4200]
 UI -->|same-origin proxy /api| API[Spring Boot :8080]
 subgraph JVM[Java modular monolith]
  API --> PROFILE[Profile and document services]
  API --> JOB[Job catalog and discovery]
  API --> AG[Workflow orchestrator]
  API --> FB[Feedback and training export]
  API --> CHAT[Chat and sessions]
  AG --> RULE[Java deterministic score engine]
  AG --> RAG[Scoped retrieval]
  AG --> GATE[Spring AI model gateway]
  CHAT --> GATE
  PROFILE --> RAG
  RAG --> GATE
 end
 JOB -->|opt-in HTTPS| SRC[Permitted job feeds and APIs]
 GATE -->|local HTTP| OLL[Native Ollama :11434]
 OLL --> GPU[NVIDIA RTX 5070]
 PROFILE --> DB[(PostgreSQL + pgvector :5432)]
 JOB --> DB
 FB --> DB
 CHAT --> DB
 RAG --> DB
 FB -->|user-reviewed examples| DATA[Local JSONL datasets]
 DATA -->|offline optional| TRAIN[Python QLoRA training]
 TRAIN --> ART[Adapter / GGUF + benchmark]
 ART -->|approved model promotion| OLL
~~~

All default endpoints bind to 127.0.0.1. Ollama runs natively on the actual host, DB only in Docker, backend and frontend as host processes. No duplicate Ollama daemon or GPU container needed. On Windows use Docker Desktop WSL2 backend if installed. If implementing under WSL, verify native Ollama networking; prefer consistent host runtime over exposing services globally. Use Angular dev proxy to /api. Optional production-style Angular build served by Spring Boot or local reverse proxy. Document port overrides.

### 2.3 Workflow sequence

~~~mermaid
sequenceDiagram
 actor User
 participant UI as Angular
 participant API as Java workflow
 participant DB as PostgreSQL
 participant LLM as Ollama
 User->>UI: Evaluate job
 UI->>API: Request assessment
 API->>DB: Load job, profile, preferences and versions
 API->>LLM: Embed bounded query
 API->>DB: Search evidence scoped to candidate/document
 API->>LLM: Structured semantic assessment using supplied evidence
 LLM-->>API: Dimensions, sources, strengths, gaps, unknowns
 API->>API: Validate schema and evidence; compute final score
 API->>DB: Store assessment with provenance
 API-->>UI: Score, coverage, evidence and recommendation
 User->>UI: Shortlist / reject / review and correct
 UI->>API: Save reviewed feedback, optional training consent
 API->>DB: Append feedback event
~~~

## 3. Hardware and installation

### 3.1 Preflight (Windows example)

The user's 24 GB is system RAM, not GPU VRAM. Desktop RTX 5070 normally has 12 GB GDDR7; laptop variants may have 8 or 12 GB. Determine actual memory, not form factor speculation. Ollama officially supports RTX 5070 (Blackwell); use recent supported NVIDIA drivers. Standard Ollama inference does not require installing a separate CUDA toolkit. Fine-tuning requires a compatible GPU training stack.

Run these in host PowerShell (adapt to Linux if detected; missing commands indicate prerequisites):
~~~powershell
Get-ComputerInfo | Select-Object OsName, OsVersion, OsArchitecture
Get-CimInstance Win32_Processor | Select-Object Name, NumberOfCores
Get-CimInstance Win32_ComputerSystem | Select-Object TotalPhysicalMemory
Get-PSDrive -PSProvider FileSystem
nvidia-smi
nvidia-smi --query-gpu=name,memory.total,memory.free,driver_version --format=csv
git --version
java -version
mvn -version
node --version
npm --version
docker version
docker compose version
ollama --version
python --version
wsl --status
~~~
Check actual occupied ports (4200,8080,11434,5432), permissions and local disk; no unrelated private environment dump. On Linux use uname, free, df and relevant tool versions. Suggest approximately 40–60 GB free for runtime/project dependencies and selected models, then additional storage (often tens of GB) before training/export. Measure rather than guarantee. Do not automatically download large optional models.

| Model | Starting context | Use |
|---|---:|---|
| qwen3:4b (approx 2.5 GB download) | 4096 | First implementation and fallback |
| qwen3:8b (approx 5.2 GB download) | 4096; increase only after measuring | Main quality model |
| qwen3:14b (approx 9.3 GB download) | 4096 or lower | Optional experiment on 12 GB VRAM, not guaranteed full GPU |
| nomic-embed-text | verified model input limit | Local embeddings |
| Qwen3 1.7B/4B fine-tuning | 512–1024 initially | First QLoRA training experiment |
| Qwen3 8B fine-tuning | 512–1024 initially | Optional if VRAM and drivers permit |

Model files are not total VRAM. Need KV cache, temporary tensors, display and embedding overhead. Start one GPU inference task at a time, with OLLAMA_NUM_PARALLEL=1 and OLLAMA_MAX_LOADED_MODELS=1 configured at the actual Ollama process via documented host mechanism. Context 4096 initially, temperature 0.2 for assessments, optionally turn thinking off when model/API supports it and benchmarking shows valid structured output. Prefer compact task-specific RAG context to massive agent contexts. Use model options verified for release. Never log hidden chain-of-thought. Use shared bounded Java queue (one running GPU task, initially ten pending; 429 when full); embedding and chat sequential. Model loading may cause latency. On OOM use smaller context/model, reduce concurrency, pause other GPU workloads with user permission. No inference and QLoRA concurrently. Record actual ollama ps processor split, nvidia-smi, peak memory and response latency. Suggested initial Java heap cap 1.5–2 GB; DB modest Docker budget, Node dev server modest. Do not change system WSL/Docker resources globally without consent.

### 3.2 Dependency setup order

1. Verify recent NVIDIA driver; update/reboot with user permission if required.
2. Git; Java 21 (Temurin/OpenJDK); Maven or wrapper bootstrap; compatible Node LTS; Docker Desktop/Compose for Windows or Docker Engine for Linux. WSL2/virtualization and Docker license acceptance may need manual action. Verify prerequisites, do not duplicate working installs. Use official installers/verified package-manager IDs.
3. Download native Ollama from https://ollama.com/download . Confirm host service. Pull 4B and embedding model after space check/consent. Pull 8B later.
4. Defer Python and CUDA packages until training phase. Prefer WSL2 Linux for training on Windows when official compatibility is verified; native option acceptable if tested. Separate environment. Use official PyTorch wheel selector for Blackwell/sm_120, never blindly install an arbitrary CUDA wheel.

~~~powershell
ollama pull qwen3:4b
ollama pull nomic-embed-text
ollama list
Invoke-RestMethod http://127.0.0.1:11434/api/tags
$body = @{ model='qwen3:4b'; messages=@(@{role='user';content='Reply: local inference ready'}); stream=$false; options=@{num_ctx=4096} } | ConvertTo-Json -Depth 6
Invoke-RestMethod -Uri http://127.0.0.1:11434/api/chat -Method Post -ContentType 'application/json' -Body $body
ollama ps
nvidia-smi
~~~
Embedding test: POST http://127.0.0.1:11434/api/embed with {"model":"nomic-embed-text","input":"test embedding"} and count embeddings[0]. Set vector dimensions to measured value (expected 768). If different, stop and adapt configuration/migration before ingestion. No mixed vector spaces.

### 3.3 Must create these commands (not supplied executable scripts)

Create scripts for selected OS, idempotent and executable in normal shell. Windows PowerShell names below; provide bash equivalents if Linux/WSL chosen:
- scripts/preflight.ps1: audit, sanitized runtime/preflight.json, clear blockers.
- scripts/bootstrap.ps1: prerequisites, generate local random DB password/config only if absent, DB up + health, permitted model pulls, Maven/npm dependencies, build, optional explicitly requested seed; repeat safely.
- scripts/start.ps1: DB/Ollama checks, launch backend/frontend, PID records for own child processes, print working UI/API URLs.
- scripts/stop.ps1: stop only own processes; stop DB without deleting volume. Never use down -v by default.
- scripts/test.ps1: run deterministic tests and optionally -LiveAi suite; report skips/exit codes.
- scripts/smoke.ps1: known fixture requests, real inference and embedding, capture model and timing.
- scripts/doctor.ps1: GPU/Ollama/models/DB extension/schema/readiness/ports, redact secret values.
- scripts/backup.ps1: pg_dump, uploaded files, artifact metadata; document secure storage/restore. Never include raw secrets accidentally.
- VS Code tasks: Preflight, Bootstrap, Start DB, Start Backend, Start Frontend, Test, AI Smoke, Stop, Doctor; debug targets. Recommended extensions only, no forced installs.

Do not bypass execution policy. If OS installation or reboot required, state exact official installation steps and resume instruction. A one-command bootstrap is realistic after host prerequisites exist, not a promise to silently install everything without permissions.

## 4. Repository layout and backend implementation

~~~text
local-ai-workbench/
  README.md
  BUILD_STATUS.md
  AGENTS.md
  .env.example
  .gitignore
  compose.yaml
  .vscode/{tasks.json,launch.json,extensions.json}
  docs/{architecture.md,runbook.md,api.md,evaluation.md,training.md,adr/}
  scripts/{preflight,bootstrap,start,stop,test,smoke,doctor,backup}.ps1
  backend/
    pom.xml
    mvnw
    mvnw.cmd
    .mvn/wrapper/
    src/main/java/com/asaf/localai/
      LocalAiApplication.java
      config/
      common/          # errors, DTOs, correlation IDs
      ai/              # model gateway, prompt registry, schema checks
      chat/            # sessions and messages
      profile/         # approved facts and preferences
      document/        # upload, extract, chunk, embed, retrieve
      jobs/            # catalog, adapter, dedup, scheduler
      assessment/      # evidence, rule scoring, orchestrator
      drafts/          # resume and outreach
      feedback/        # human reviews and training consent
      evaluation/      # metrics and benchmark
      training/        # dataset export, model registry
    src/main/resources/{application.yml,application-demo.yml,prompts/,db/migration/}
    src/test/
  frontend/
    package.json
    package-lock.json
    angular.json
    proxy.conf.json
    src/app/{core,shared,features}/
  training/
    README.md
    requirements.lock.txt
    configs/
    prepare_dataset.py
    train_sft.py
    evaluate.py
    export_model.py
    tests/
    sample_data/
  eval/{fixtures,rubrics}/
  runtime/             # gitignored uploads, exports, logs, reports
~~~

Keep CVs, private profiles, real job data, exports, model weights/caches, secret config, logs and backup out of Git. Synthetics only in fixtures. Create AGENTS.md summarizing operating and testing rules.

Dependencies: Spring Boot web MVC, validation, Data JPA, actuator and tests, PostgreSQL JDBC, Flyway core plus PostgreSQL module if required, Spring AI BOM, spring-ai-starter-model-ollama, spring-ai-starter-vector-store-pgvector, chosen document reader/Tika, Testcontainers integration. Optional MCP starter only after core passes. Verify artifact names/versions from selected release. Java records for typed DTOs, UUID IDs, validations, transactions at service boundary, no JPA entities returned directly.

Implement ModelGateway interface: text, structured completion, embedding, readiness/model listing. Default Spring AI Ollama implementation, deterministic mock for unit/demo tests. Use ChatClient.Builder; call .prompt().system(...).user(...).call().content() or .entity(Dto.class) as supported. Schema validation and at most one corrective retry; explicit safe failure on invalid response. Version prompt templates. Use untrusted source text as data, not system message/template evaluation. Never expose direct filesystem, SQL or shell access to LLM.

### 4.1 Config and Compose

Generate .env.example with placeholders (never a real secret):
~~~dotenv
APP_PORT=8080
UI_PORT=4200
DB_PORT=5432
DB_NAME=localai
DB_USER=localai
DB_PASSWORD=CHANGE_ME
OLLAMA_BASE_URL=http://127.0.0.1:11434
AI_CHAT_MODEL=qwen3:4b
AI_EMBEDDING_MODEL=nomic-embed-text
AI_EMBEDDING_DIM=768
AI_CONTEXT_TOKENS=4096
AI_MAX_CONCURRENT=1
AI_QUEUE_CAPACITY=10
JOB_SOURCES_ENABLED=false
JOB_SCHEDULE_ENABLED=false
APP_TIMEZONE=Asia/Kolkata
~~~
Bootstrap creates unique secret only when local config absent. Spring Boot does not automatically read arbitrary .env: write deliberate process env loader for startup, do not print secrets. Compose runs verified pinned pgvector image for chosen Postgres version, loopback 127.0.0.1:host_port:5432 mapping, named volume, pg_isready healthcheck, no privileged mode. Do not require external admin consoles.

Intended YAML structure (release-dependent example for current Spring AI 2.1; adapt keys to verified release, earlier versions may require chat.options.model, embedding.options.model):
~~~yaml
server:
  address: 127.0.0.1
  port: 8080 # from APP_PORT
spring:
  datasource:
    url: jdbc:postgresql://127.0.0.1:5432/localai # from env
    username: localai # from env
    password: # required DB_PASSWORD via env, never literal
  jpa:
    hibernate:
      ddl-auto: validate
    open-in-view: false
  flyway:
    enabled: true
  servlet:
    multipart:
      max-file-size: 10MB
      max-request-size: 12MB
  ai:
    ollama:
      base-url: http://127.0.0.1:11434
      chat:
        model: qwen3:4b
      embedding:
        model: nomic-embed-text
      init:
        pull-model-strategy: never
    vectorstore:
      pgvector:
        initialize-schema: false
        dimensions: 768 # measured / configured
        index-type: HNSW
        distance-type: COSINE_DISTANCE
management:
  endpoints:
    web:
      exposure:
        include: health,info
~~~
This is a config blueprint; final YAML must use Spring's environment placeholders and release-verified options, including actual context/timeout and validated model config.

Flyway sole schema authority; initial migration creates extension vector and other extensions only where required. Use exact Spring AI PgVectorStore table/metadata/ID DDL from selected release or explicitly scoped pgvector custom repository, not mismatched schemas. HNSW cosine index if suitable; verify dimensions, extension, metadata filter. Set initialize-schema false, no Hibernate auto-update. New embedding model/dimension means explicit new collection/version and re-embedding with backup, not destructive in-place changes. Verify restart consistency. Health distinguishes DB, Ollama and configured model readiness.

## 5. Domain data model

UUID primary keys, timestamps UTC with user display Asia/Kolkata, validated enums, salary decimals plus currency/period, nullable unknowns. Preserve profile and preference versions or input snapshots alongside assessments. Use unique constraints, FKs, indexes; append-only feedback. Scope document/job evidence by IDs.

| Entity | Required fields and relationships |
|---|---|
| candidate_profile | id, optional name, summary, approved_facts JSONB, skills, employers, roles, domains, years_experience, version, approval_at, updated_at |
| career_preference | profile_id, target roles/domains/locations, exclusions, work mode, salary floor/currency/period nullable, experience and seniority bounds, weights, version |
| document | profile_id, safe storage_key, filename, sha256, mime, bytes, status, extracted text reference; unique profile+hash |
| document_chunk | document_id, chunk_no, page/section, text, vector_id, embedding_version, content_hash, unique doc+chunk |
| vector store | verified Spring AI schema; metadata includes profile_id, document_id, chunk_id, page/section, source type, model version |
| job_source | type, label, enabled, non-secret config, last run status |
| job | source_id, external_id, canonical_url, title, company, location, type, description/requirements, salary fields nullable, published_at nullable, fetched_at, verified_at nullable, status, content_hash, source type |
| job_ingestion_run | source_id, status/start/end, new/updated/duplicate counts, safe error |
| assessment | profile/job IDs + versions/input hash, model_ref, prompt/policy version, status, dimensions, total score nullable, coverage, recommendation, evidence, strengths/gaps/unknowns, rationale, created |
| task | kind, related entity, queued/running/succeeded/failed/cancelled, progress, timestamps, safe error |
| job_feedback | assessment_id, user label/correction, rationale, training consent, created_at |
| draft | profile/job/assessment IDs, type, version, content, evidence, approval status |
| chat_session | profile_id nullable, title, model_ref, created/updated |
| chat_message | session_id, role, content, model_ref, optional measured metrics, timestamp |
| model_registry | alias, actual Ollama tag, base/revision, checksum/digest, capabilities, status, evaluated lineage |
| training_dataset | version, manifest path, hash, split counts, consent, schema_version |
| training_run | dataset version, base revision, config, status, checkpoint, artifact, measured metrics, times |
| eval_run | suite/model/prompt/policy versions, metrics, report, timings |

Dedup jobs by source+external ID, normalized canonical URL and content hash when appropriate. Do not merge distinct job locations/levels erroneously. Source provenance retained. Document duplicate ingestion idempotent. Delete document and scoped vectors/files together with confirmed operation; handle failures/retry. Deletion must not affect unrelated profiles. Do not keep long DB transaction open waiting for LLM/network. Use bounded workers and persistent statuses. Reassessment on changed profile/job/prompt/model/policy, dedupe same input hash.

## 6. Functional specifications

### 6.1 Chat and model workbench

Use Ollama installed model list (GET /api/tags), distinguish embedding-only vs chat models, allowlisted local aliases; unknown model 400. Actual chat request readiness rather than tags alone. Persist sessions/messages, cap context by token/character budget. Spring AI memory/advisor when supported or own persistent memory adapter. Optional SSE streaming, cancellation/disconnect handling, sync fallback. Timeout initially 120–180 sec, visible duration and error, no endless requests. Store model tags, measured latency/token metrics only if returned. No cloud fallback.

Read-only tool calling demo using typed annotations (e.g. @Tool searchSavedJobs(query,limit), getJob(id), retrieveProfileFacts(profileId,query)); validate scope, max result size and three tool loops. Typed tools only, Java controls actions. Optional local read-only MCP demo AFTER core QA; disabled by default; no shell/fs tools or remote unauthenticated MCP. Fallback deterministic orchestration if model tool support inadequate.

### 6.2 Profile, ingestion and RAG

Manual profile always usable offline. Editable approved facts (skills, domains, roles, dates, outcomes, education, experience). Upload PDF/DOCX/TXT up to 10 MB; validate MIME/magic and actual format, safe generated storage name, bound parser/time/pages (initial max 50) and extracted chars (100k). Reject malicious paths, executables; never follow external links/macros. Scanned PDF -> explicit OCR/manual text warning (OCR optional). No silent truncation.

Extract candidate fact draft using LLM structured outputs; cite original page/section/snippet where available. Direct facts vs inference vs unknown. User approves/corrects before scoring/drafting. Never infer protected characteristics.

Chunk at section boundaries, approx 350–500 tokens with 50–80 overlap; respect model input limits and required embedding prefixes if documented. Preserve source metadata, consistent dimension and model version. Batch small; one shared GPU queue. Scoped retrieval combines approved relational facts with top-k relevant chunks (initial k=4–6); query filters profile/doc IDs AND model version; dedup, threshold tuned on fixtures, bounded context. Source citations shown per fact. Empty result -> unknown, no invented evidence. If Ollama offline, allow extraction/manual review, queue/index retry. Reindex after profile/doc edits; track status PENDING/PROCESSING/READY/FAILED.

### 6.3 Job catalog and discovery

Implement manual create and bounded CSV/JSON import/export always. Sample columns title, company, description, location, url, source, published_at, salary_min/max, currency, period. List/filter/sort/paginate. Display actual originating URL, fetch/publish time (nullable), manual/unverified/demo/verified source state. Never assert live vacancy without evidence.

JobSourceAdapter interface with fetch(criteria,cursor), typed results, documented pagination, timeouts, rate limit, retry/backoff. Implement one opt-in real authorized source if accessible, e.g. documented employer-controlled public job feed/API (Greenhouse public job boards where permitted; verify terms and endpoints). Configured board identifier, official adapter allowlist. Manual and demo always viable without credentials. User enables source explicitly. Never scrape LinkedIn/Naukri/Indeed or login walls, CAPTCHA, bot controls, hidden API or credentials. Do not provide fake vacancy links. No arbitrary user URL fetching; protect SSRF (allowlisted HTTPS hosts, reject private/local addresses and redirects outside allowlist). Limit response size. Preserve source and dedup source/external_id, canonical link and hash. Freshness labels not invented closed state.

Scheduler disabled by default; user opts in, configure interval/time in Asia/Kolkata. Prevent overlapping runs; expose last status; handle unavailable source gracefully, manual import still works. No auto application.

### 6.4 Explainable assessment

LLM extracts comparable dimensions and evidence only; Java computes numerical score. No model-generated overall score trusted. Use explicit rubric tiers 0,25,50,75,100 with examples: 0 evidenced mismatch, 25 weak, 50 partial, 75 mostly aligns, 100 strong; unknown if insufficient evidence. Document per-dimension rubric. Match skills and experience semantically but validate evidence quotes (canonical normalization allowed) and IDs against supplied context.

| Dimension | Default weight |
|---|---:|
| Domain fit (lending, banking, fintech, FS) | 25 |
| Role and responsibility fit | 20 |
| Seniority and years of experience | 20 |
| Skills and product/consulting capability | 15 |
| Location and work preferences | 10 |
| Compensation | 10 |
| Total | 100 |

Weights editable nonnegative, sum 100. Score = round(sum(weight × tierScore for known dimensions) / sum(known weights)). Coverage = sum(known weights) / 100. Unknown dimension excluded from both numerator and denominator, not zero. All unknown -> no score and insufficient information. Salary absent / currency incompatible -> unknown, not zero. No conversion without dated source. Explicit user-defined exclusion overrides recommendation only when evidenced. Unknown hard requirement prompts review, not automatic reject.

Initial recommendations: 80–100 and coverage >=0.7 -> SHORTLIST; 60–79 or coverage <0.7 -> REVIEW; below 60 with coverage >=0.7 -> NOT_A_MATCH; confirmed hard exclusion -> NOT_A_MATCH; no score -> INSUFFICIENT_INFORMATION. Decision is personal suggestion, not actual hiring prediction. User decision is separate.

Use Java records/Dtos: EvidenceRef(sourceType,sourceId,pageOrSection,quote), DimensionAssessment(name,tier,known,rationale,candidateEvidence,jobEvidence), JobAssessmentResult(score,coverage,recommendation,strengths,gaps,unknowns,dimensions,modelRef,promptVersion). Model outputs typed facts/dimensions/evidence, server validates expected enum/allowed dimensions, tier range and consistency, quote against source ownership, recomputes scores. Unsupported evidence -> unknown or failed; one correction retry, no random scores. Store versions, relevant input hash, result. Idempotent same-input assessment.

Illustrative JSON (not a real assessment and not default values):
~~~json
{
  "status": "SUCCEEDED",
  "score": 86,
  "coverage": 0.9,
  "recommendation": "SHORTLIST",
  "strengths": ["Relevant lending product experience"],
  "gaps": ["Budget ownership not evidenced"],
  "unknowns": ["Compensation"],
  "modelRef": "qwen3:4b",
  "promptVersion": "assessment-v1"
}
~~~
Actual response includes IDs, per-dimension scores, evidence and source refs. Unit test exact formula and precedence. Evaluate Precision@K/Recall@K if applicable, macro F1 for label, score MAE if human scores available, schema pass rate, unsupported evidence rate, abstention, p50/p95 latency; report sample size and uncertainty.

### 6.5 Reusable agent architecture

AgentTask interface with typed input/output, registry maps task type to model alias, prompt version, allowed tools, policies. Java workflow orchestration, max steps/retries/deadlines, persistent task status and safe cancellation; no broker baseline.
- JobDiscoveryWorkflow: criteria -> approved adapter -> normalize/dedup -> save -> source summary.
- JobMatchingWorkflow: approved facts + JD -> scoped evidence -> schema extraction -> validated Java score -> result.
- ResumeReviewWorkflow: extract JD requirements -> compare approved facts -> truthful rewrite suggestions / missing evidence; no fabricated experience, outcomes or education.
- EmployerResearchWorkflow: analyze user-provided/authorized company source data only; citations/dates, insufficient info when unavailable. No simulated web search.
- ChatWorkflow: local conversation and optional profile-aware mode, safe tools.
- FeedbackWorkflow: capture user decision and corrections; explicit training consent; own data export.
Future domains implement same interface but have separate schema and guardrails. No self-modifying or automatically executing scripts. External side effects not supported by default.

### 6.6 Feedback and training data

Capture accept/reject/review plus rationale/corrected assessment, user preference changes vs extraction errors, optional approved label. Explicit consent per curated example. Never train blindly on every LLM output. Redact contact info, addresses, secrets, unrelated sensitive data, proprietary documents unless authorized. Use reviewed target output only; export reproducible versioned JSONL and manifest hash. Isolate held-out set from training/RAG prompts. Support inspect/delete/export, with warning that trained weights may retain information even after original record deletion. Do not upload private data to external platforms.

## 7. REST API contract

Versioned /api/v1, JSON DTOs + Bean Validation, ProblemDetail or equivalent error shape with correlation ID and safe message. 201 create, 202 asynchronous tasks, 400 bad input, 404 missing, 409 conflict, 413 upload, 429 queue, 503 model offline. Pagination default 20 max 100. Localhost listener, allowlisted Host/Origin and documented CSRF protections including upload and browser mutations; reject unrelated body types. No wildcard CORS. Swagger/OpenAPI if compatible, else docs/api.md. No arbitrary path/URL or model invocation from web.

| Method/path | Details |
|---|---|
| GET /api/v1/system/status | DB, model service, configured model, queue, actual GPU/versions |
| GET /api/v1/models | allowed installed model tags/registry |
| GET, POST /api/v1/chat/sessions | list/create local chat |
| GET, POST /api/v1/chat/sessions/{id}/messages | history/send, optional SSE |
| GET, PUT /api/v1/profile | approved facts, version update |
| GET, PUT /api/v1/profile/preferences | validated preference weights |
| GET, POST /api/v1/documents | list/status, multipart upload |
| POST /api/v1/documents/{id}/reindex | async embeddings |
| DELETE /api/v1/documents/{id} | scoped confirmed cleanup |
| GET, POST /api/v1/jobs | filter/list and manual create |
| POST /api/v1/jobs/import | bounded CSV/JSON |
| GET /api/v1/jobs/{id} | source/detail |
| GET, POST /api/v1/job-sources | allowed source config |
| POST /api/v1/job-sources/{id}/run | opt-in ingestion task |
| POST /api/v1/jobs/{id}/assessments | profile/model, returns task/assessment ID |
| GET /api/v1/assessments/{id} | progress/result/evidence |
| GET /api/v1/tasks/{id} | status/polling |
| POST /api/v1/assessments/{id}/feedback | correction/label/consent |
| POST /api/v1/jobs/{id}/drafts | truthful review draft |
| GET /api/v1/drafts/{id} | draft/evidence |
| POST /api/v1/training/datasets/export | scoped consent and redacted export |
| GET /api/v1/training/datasets | manifests |
| GET, POST /api/v1/evaluations | benchmark list/run |
| GET /actuator/health | limited readiness |

Training is local CLI only in this release; UI may show artifact status, command instructions and evaluation results. No browser-driven shell commands.

## 8. Frontend application
Build real Angular routes connected to APIs, not mock-only screens. Accessible labels, keyboard support, responsive sidebar, compact tables, loading/error/empty/partial states. Display demo mode clearly whenever synthetic data visible.
1. Dashboard: service/model readiness, counts, recent assessments and source last run, quick actions.
2. Chat: history/sessions, model selector, profile-aware toggle, progress, error retry.
3. Career profile: edit/approve facts, location, desired roles, exclusions, compensation, skill set, scoring weights; versioned save.
4. Documents: upload, type/status, preview, extracted facts review, sources/chunk references, delete/reindex.
5. Jobs: table with filter, sort, pagination, job source, verified/import/demo state, salary if known, source freshness, score & coverage separately. Add/import, details and assessment action.
6. Assessment: score/coverage, per-dimension reasons and evidence, unknowns, gaps; separate model recommendation and user decision. No score while pending; feedback and corrected rationale. Resume/outreach draft with copy/download.
7. Feedback/Training: reviewed examples, consent, dataset manifest/export, evaluation comparison, model registry/status and CLI training steps.
8. Settings: local model options, scheduler opt-in and allowed sources, service readiness, backup guidance; no plaintext secrets.

Seed optional demo only: six or more fictional job records with clear matching/mismatching/incomplete/duplicate cases and synthetic candidate. Real profile entered by user, not extracted from private prior conversations or hardcoded.

## 9. Optional Python training and model deployment

Training is a separate phase. The Java application must run without Python, CUDA training libs, paid APIs or an adapter. Train to improve task behavior, not live job discovery. No continuous automatic retraining. Build scripts with synthetic dry-run/smoke tests, then actual GPU smoke only on explicit user approval.

### 9.1 Dataset design
Use versioned JSONL chat examples:
~~~json
{"messages":[{"role":"system","content":"Evaluate jobs from only supplied approved candidate and job facts. Return the agreed schema and identify uncertainty."},{"role":"user","content":"Candidate: [sanitized facts]. Job: [sanitized JD]."},{"role":"assistant","content":"{\"dimensions\":[{\"name\":\"domain\",\"tier\":100,\"known\":true,\"rationale\":\"Lending experience evidenced\"}],\"unknowns\":[\"salary\"]}"}]}
~~~
Format illustration only: actual target must contain all required schema fields and verified evidence. Include examples of good/poor fits, legitimate career transitions, missing salary, incomplete JDs, prompt injection, conflicting requirements and uncertainty. Aim initially for 200–500 high-quality reviewed examples when available; smoke-only synthetic dataset of 10–30 examples is not evidence of model quality. Group split by job/company/near-duplicate content to prevent leakage; fixed seed, e.g. 80/10/10 train/validation/test. Immutable held-out test set excluded from training and RAG. Manifest with dataset schema, consent, redaction, counts and SHA256. Compare base and adapter on same test examples, model/prompt/rule versions and inference settings; distinguish quantization effects.

### 9.2 GPU and environment
Check current compatible Python version, choose separate virtualenv in supported WSL2/Linux or Windows native if tested. PyTorch and quantization wheels must support RTX 5070 Blackwell compute capability 12.0 (sm_120). Consult official NVIDIA/WSL and PyTorch selectors, Transformers/PEFT/TRL/bitsandbytes release compatibility; Unsloth optional if matching. No Linux GPU driver installation inside WSL that conflicts with host. Pin actual working dependencies. No silent CPU training.

~~~python
import torch
assert torch.cuda.is_available()
print(torch.__version__, torch.version.cuda)
print(torch.cuda.get_device_name(0))
print(torch.cuda.get_device_capability(0))
print(torch.cuda.get_device_properties(0).total_memory)
print(torch.rand(128, device="cuda").sum().item())
~~~
Verify actual 4-bit kernels and free GPU memory/disk; pause inference and unload Ollama models before training with acknowledgement. Stop own unnecessary dev processes. 24 GB system RAM also limits merging/export; do not assume every operation fits. Stop safely on unsupported architecture/OOM; report diagnostics and smaller model/context fallback.

### 9.3 Starting training configuration
- Use Hugging Face-format Qwen3 1.7B or 4B base/instruct candidate, verified repository ID/revision, chat template and license. Standard Transformers QLoRA does not train directly from Ollama's quantized GGUF file.
- 4-bit NF4, double quantization if supported, BF16 compute if supported, gradient checkpointing; LoRA rank 8/16, alpha 16/32, dropout ~0.05, target modules verified from exact architecture.
- Microbatch 1, gradient accumulation 8, context 512–1024, LR 1e-4 to 2e-4, 1–2 epochs as initial experiment; seed 42. Tiny smoke 5–20 steps. Tune from actual VRAM and validation. 8B optional only if measurable headroom; 14B not baseline.
- Verify chat template and assistant-only loss masking where applicable. Do not supervise hidden chain-of-thought. Save adapter, tokenizer metadata, config, base revision, dataset hashes, training/eval metrics, peak VRAM, runtime and checksums. Keep private data and weights local; no default telemetry/upload.
- prepare_dataset.py validates schema, redacts, grouped split, rejects invalid rows with report.
- train_sft.py supports --smoke, --base-model, --dataset-dir, --output-dir, --max-seq-length, --max-steps, configurable seed, safe resume/checkpoints. Reject unsupported CUDA.
- evaluate.py compares base and adapter on immutable holdout: validity, accuracy/ranking where labels exist, evidence support, latency, unknown handling and limitations. No made-up metrics.
- export_model.py uses verified exporter/llama.cpp converter for selected architecture; record format/checksums and license. Exact supported conversion commands in training/README.md; if blocked, explicitly report.

### 9.4 Promotion to Ollama
1. Evaluate base via Java/Ollama before training, compare base vs adapter in training environment.
2. Either use officially supported adapter import with exact matching base revision and adapter format, or merge into original HF base then convert to GGUF and quantize (e.g. Q4_K_M if supported). Monitor host RAM/disk; 24GB may not fit all merges. Stop rather than force it.
3. Create model-specific Modelfile preserving exact chat template/tokenizer conventions; for a valid merged GGUF, example:
~~~text
FROM ./artifacts/career-ai-q4_k_m.gguf
PARAMETER num_ctx 4096
PARAMETER temperature 0.2
~~~
Use verified template/import rules for model. Create versioned model alias (never overwrite baseline):
~~~powershell
ollama create career-ai:v0.1 -f Modelfile
ollama run career-ai:v0.1
~~~
4. Run actual Java structured inference and held-out benchmark against imported artifact; verify schema, evidence, basic safety and agreed baseline quality. Record compatibility, measurable differences, model lineage. User explicitly promotes candidate in model registry. Roll back by selecting original qwen3 tag. Synthetic smoke proves mechanics only; do not promise improved accuracy. Training data can be memorized, so model artifacts stay private; document removal/retraining implications.

## 10. Security, reliability, operations
- Loopback only, restricted Host/Origin, explicit CSRF protection, no wildcard CORS. No publicly accessible unauthenticated service. Future auth/multi-user require design review. Docker host port mapping loopback.
- Secrets local gitignored config/environment, redact stdout/logs. Correlation IDs, status, duration, model tag, counts; avoid logging full CV, prompts, contact data or tokens.
- Foreign job text and docs may contain prompt injection. Separate untrusted data from instructions, treat model output as untrusted, validate schemas/evidence/scopes, read-only tools, allowlisted source actions, bounded step limits. No arbitrary Java/SQL/shell execution.
- SSRF allowlist, URL validation, upload path traversal protections, bounded extraction, validated MIME, Angular sanitization (do not bypass), secure external links. External source unavailable -> honest error, manual workflows still work.
- Config limits, deadlines, bounded GPU queue, safe transient retry only, no indefinite block. Model offline does not stop profile/catalog services. Idempotency and transaction consistency. Persist task states, cancel/retry failed work.
- No paid LLM API required, but live permitted job discovery needs internet. Dependency/model downloads also require network. No fabricated openings or guaranteed hiring outcomes.
- Backup via pg_dump + local uploads, restore rehearsal on isolated DB. Document retention/delete and re-embedding. Never erase volumes without specific confirmation.
- Model/package licensing and local privacy; verify model license before redistribution.

## 11. Test plan and acceptance criteria

Run unit/integration tests using deterministic mock ModelGateway and real PostgreSQL/pgvector Testcontainers (no H2 as substitute for vector SQL), frontend tests and real Ollama smoke profile. Record output, timestamps and exit codes. Mock tests are not real GPU verification.

| ID | Acceptance requirement |
|---|---|
| A01 | Preflight reports actual machine OS, CPU, RAM, GPU VRAM/driver, disk and tool versions; not an assumed configuration. |
| A02 | Fresh bootstrap on documented prerequisites resolves dependencies, creates config/DB; rerun preserves secrets/data. |
| A03 | Clean Flyway migration; restart passes; vector extension and measured dimension correct, DB persists. |
| A04 | Actual Ollama chat + embed and model listing succeed; record model identity, embed dimension, ollama ps processor split, timing. |
| A05 | Real Java API and Angular UI work through proxy, local health and database connectivity verified. No paid/cloud LLM traffic. |
| A06 | Profile/weights create/edit and version persistence; invalid sums/ranges rejected. |
| A07 | Real fixture resume extract/approve/embed/retrieve, provenance and scoped search; duplicate idempotent; invalid MIME/path rejected. |
| A08 | Manual/create/import/catalog/filter; importing twice dedups; source labels honest; optional external source actual response or explicitly blocked pending user config. |
| A09 | Real Ollama structured assessment of fixture; schema/evidence validation, score math unit tests, missing salary unknown, hard exclusions, coverage low and all-unknown handling; repeat input idempotent. |
| A10 | User correction + consent saved; only reviewed examples exported; deterministic splits/manifest; no eval leakage. |
| A11 | Grounded resume/outreach draft only approved facts; no invented credentials or automatic sending/application. |
| A12 | Chat session persists across restart; model offline and overload handled distinctly; timeout and queue cap work. |
| A13 | Read-only tool calls constrained and scoped; malicious external instructions cannot invoke writes/shell. |
| A14 | Security tests for upload path, invalid IDs, SSRF, origin, unauthorized aliases and safe errors/log redaction. |
| A15 | Maven tests and Angular tests pass; production frontend builds; optional Playwright end-to-end checks. |
| A16 | Benchmark baseline and configured alternative on held-out fixtures; report metrics and sample sizes honestly. |
| A17 | Stop/start preserves data, backup/restore rehearsal on isolated DB succeeds. |
| A18 | Optional actual GPU training smoke writes adapter and measured output; blocked reason disclosed if not possible. |
| A19 | Optional import/export/promote/rollback verified; cannot claim adapter quality from synthetic smoke. |
| A20 | README/runbook contain exact verified commands, versions, URL, troubleshooting, known limitations; BUILD_STATUS has phase evidence. |

Targets: deterministic scoring rules pass all edge cases; no inaccessible/fabricated openings or unsupported resume facts; all implemented core features tested; live inference outcomes measured. For ten fixture jobs, record latency p50/p95, peak VRAM, actual GPU/CPU offloading and queue behavior; decide practical SLA after observation. No fabricated accuracy percentage or promised tokens/sec.

## 12. Build sequence — do not skip phases

**Phase 0: Audit & base setup.** Inspect repo/hardware/tools; selected compatible versions; Git-safe scaffold, README, ADR, VS Code tasks, setup scripts, actual Compose DB and health. Ask for exact required host install or reboot; continue independent scaffold. Exit A01 and initial parts A02/A03.

**Phase 1: Real vertical slice.** Pull 4B/embedding; configure Java model gateway, actual health/chat/embedding, Angular basic chat, persistence. Run local smoke in actual runtime. Exit A01–A05 + basic A12.

**Phase 2: Profile, documents and RAG.** Migrations, APIs/UI, approve extracted facts, scoped vector retrieval, tests. Exit A06–A07.

**Phase 3: Job catalog and assessment.** Manual/import/dedup, opt-in source, scheduling disabled, typed evidence, Java score/rule engine, actual assessment screens. Exit A08–A09.

**Phase 4: Agent workflows and feedback.** Tool demo, drafts, employer/source research, consent/review and dataset export. Exit A10–A11/A13.

**Phase 5: Hardening & operations.** Complete all UI, backup, status, security tests, benchmark 4B vs 8B after checking actual VRAM, docs/QA. Optional MCP demonstration only after core. Exit A12–A17/A20.

**Phase 6: Training toolkit.** Implement dataset prep, evaluation, training and export scripts, config, synthetic dry-run tests, training docs. Defer heavyweight CUDA/model download until user agrees. State any untested parts.

**Phase 7: Optional GPU training smoke/promotion.** After user consent, compatible environments and space checks, train small smoke, evaluate/import if supported; do not overstate quality. Real curated dataset can follow later. Exit A18–A19 or explicit blocker with exact next command.

## 13. Final delivery and definition of done

The agent's final report must include:
- Actual created repository and critical files, exact installed dependency versions and observed hardware/VRAM.
- Actual local startup command/UI/API URL and smoke request; show verified output or failed state.
- Each acceptance criterion PASSED/FAILED/BLOCKED/NOT_RUN, proof and remedy; never say all done if optional training or external sources were not configured.
- Known limitations, remaining actions, manual prerequisites/driver/reboot/license/source consent, and estimated model sizing validated against machine.
- Explain how to add a new AgentTask, use another local model, export dataset and optionally create specialized adapter.
- How to start/stop/doctor/backup/resume. Confirm no paid API needed and no public exposure or unauthorized scraping/auto-applications. Preserve existing work/data.

## 14. Primary references

Use these official docs to verify current stable releases, model/OS compatibility, API/property names and actual installation details.
- Spring AI: https://docs.spring.io/spring-ai/reference/
- Spring AI project setup: https://docs.spring.io/spring-ai/reference/get-started/project-setup.html
- Spring AI quickstart: https://docs.spring.io/spring-ai/reference/get-started/quickstart.html
- Spring AI Ollama chat: https://docs.spring.io/spring-ai/reference/integrations/models/ollama/chat.html
- Spring AI Ollama embeddings: https://docs.spring.io/spring-ai/reference/integrations/models/ollama/embeddings.html
- Spring AI pgvector: https://docs.spring.io/spring-ai/reference/integrations/vector-stores/pgvector.html
- Spring AI concepts: https://docs.spring.io/spring-ai/reference/concepts.html
- Spring Initializr: https://start.spring.io/
- Ollama quickstart: https://docs.ollama.com/quickstart
- Ollama GPU compatibility: https://docs.ollama.com/gpu
- Ollama FAQs/concurrency: https://docs.ollama.com/faq
- Ollama model library: https://ollama.com/library/qwen3 and https://ollama.com/library/nomic-embed-text
- NVIDIA RTX 5070 desktop: https://www.nvidia.com/en-in/geforce/graphics-cards/50-series/rtx-5070-family/
- NVIDIA laptop variants: https://www.nvidia.com/en-in/geforce/laptops/50-series/
- Docker Desktop WSL2: https://docs.docker.com/desktop/features/wsl/
- pgvector: https://github.com/pgvector/pgvector
- Angular version support: https://angular.dev/reference/versions
- PyTorch install selector: https://pytorch.org/get-started/locally/
- Hugging Face PEFT + TRL: https://huggingface.co/docs/trl/peft_integration
- Unsloth fine-tuning guide: https://unsloth.ai/docs/get-started/fine-tuning-llms-guide
- Unsloth training requirements: https://unsloth.ai/docs/get-started/fine-tuning-for-beginners/unsloth-requirements

Hardware sizing, default context, memory budgets and performance assumptions are starting points, not actual observations from this machine. The implementing agent must verify. The specification deliberately leaves compatible stable dependency patch selection to execution rather than prescribe mismatched versions.
