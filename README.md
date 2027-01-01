<p align="center">
  <img src="docs/banner.svg" alt="PrepVox — Your resume says it. Can you?" width="100%" />
</p>

<p align="center">
  <strong>Voice-first mock interviews built from your own resume.</strong><br/>
  Every question traces back to an exact line you wrote. Every score cites words you actually said.
</p>

<p align="center">
  <a href="https://github.com/RudraBhungaliya/PrepVox/actions/workflows/ci.yml">
    <img src="https://github.com/RudraBhungaliya/PrepVox/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" />
  </a>
  <img src="https://img.shields.io/badge/node-%E2%89%A522.18-1d4a38?logo=node.js&logoColor=white" alt="Node >= 22.18" />
  <img src="https://img.shields.io/badge/pnpm-11.1.2-1d4a38?logo=pnpm&logoColor=white" alt="pnpm 11" />
  <img src="https://img.shields.io/badge/TypeScript-monorepo-1d4a38?logo=typescript&logoColor=white" alt="TypeScript monorepo" />
  <img src="https://img.shields.io/badge/Next.js-16-111814?logo=next.js&logoColor=white" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/Fastify-5-111814?logo=fastify&logoColor=white" alt="Fastify 5" />
  <img src="https://img.shields.io/badge/LangGraph-agents-1d4a38" alt="LangGraph agents" />
</p>

<p align="center">
  <a href="#how-it-works">How It Works</a> ·
  <a href="#features">Features</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#zero-key-fallbacks">Fallbacks</a> ·
  <a href="#api-overview">API</a> ·
  <a href="#testing--ci">Testing</a> ·
  <a href="#deployment">Deployment</a> ·
  <a href="#roadmap--known-limits">Roadmap</a>
</p>

---

## How It Works

1. **Add your resume** — Upload a PDF or DOCX (up to 5 MB / 15 pages) or paste plain text. Review and edit anything that was misread before questions are built.
2. **Configure the round** — Pick your target role, round type (`TECHNICAL_DEEP_DIVE`, `PROJECT_EXPERIENCE`, `BEHAVIORAL_SYSTEM_DESIGN`, or `MIXED`), level (`NEW_GRAD`, `MID`, `SENIOR`), and length (`10`, `20`, or `30` min). Optionally paste a job description to target what the role asks for.
3. **Talk it through** — Join the dark-mode interview room by voice (hands-free or push-to-talk with `Space`) or switch seamlessly to typing at any time. Ask for a **hint**, a **repeat**, **clarification**, or a **moment to think** without burning a follow-up slot.
4. **Read your report & drill** — Review overall and 4-dimension scores, verbatim candidate quotes, missing points, stronger answer outlines, and full transcript. Export to Markdown, retry weak questions as 5-minute drills, and track improvement per resume claim on the progress page.

---

## Features

| Area | What’s included |
| --- | --- |
| **Resume Ingestion** | Magic-byte sniffing for PDF (`unpdf`) and DOCX (`mammoth` with zip-bomb guard), paste fallback, LLM or rule-based extraction, and an inline profile editor before blueprint generation. |
| **Job Description Match** | Extracts requested technologies from a pasted JD, highlights **matched** vs. **missing** skills, prioritizes matched stack topics, and weaves missing-skill questions into 20+ minute rounds. |
| **Grounded Planning** | LangGraph planner (`draft → ground → critique → redraft`) matches every question back to an exact resume line and drops ungrounded hallucinations. |
| **Depth & Fundamentals** | Explores projects up to **3 levels deep**, probes buzzwords and vague answers, and pulls stack fundamentals from a 28-topic built-in bank (plus LLM generation when configured). |
| **Live Voice Room** | WebSocket `/live` interview with sentence-level TTS streaming and `/listen` Deepgram Nova-3 relay injected with resume keyterms (so it hears *“Redis”*, not *“readies”*, and maps aliases like `PostgreSQL → Postgres`). A microphone test in the lobby shows you can be heard before the clock starts. |
| **Resilient Sessions** | Turn-by-turn persistence, 60-second signed WS tickets, automatic reconnect recovery, single-tab takeover across API instances, overdue session sweeping, and restart-safe report recovery. |
| **Quote-Backed Reports** | Parallel LangGraph answer reviewers + deterministic score arithmetic + summary node. Verbatim quote filter strips anything the candidate didn’t actually say. One-click Markdown download. A report scored by rules can be reviewed again once a model is available. |
| **Progress & Drills** | Trend chart across rounds, strong/weak claim tracking, averages by question type and skill axis, 5-minute single-question retries with score delta, and combined *“Practise your weakest”* rounds. |
| **Guest-First Accounts** | Works immediately with signed `HttpOnly` cookies — no sign-up required. Upgrading to an account preserves all prior work; supports password changes, sign-out everywhere (`authVersion`), email verification & reset (`#token` fragment links), JSON data export, single-interview delete, and full account deletion. |
| **Security Hardening** | CSP, HSTS (prod), `X-Frame-Options: DENY`, `Permissions-Policy`, query-string log redaction, per-email + per-IP rate limits (Redis-backed when configured), and `TRUST_PROXY` support. |

---

## Architecture

### System Overview

```mermaid
flowchart LR
  subgraph Client["apps/web · Next.js 16"]
    UI["App Router Pages<br/>(10 routes, Tailwind v4)"]
    Room["Interview Room<br/>(Voice · Push-to-talk · Text)"]
  end

  subgraph Server["apps/api · Fastify 5"]
    REST["REST API<br/>(32 endpoints)"]
    LiveWS["/live WebSocket<br/>(InterviewRunner)"]
    ListenWS["/listen WebSocket<br/>(Audio relay)"]
    Agents["LangGraph Agents<br/>(Planner · Reviewer)"]
    Sweep["Sweep & ReportService<br/>(5-min recovery loop)"]
  end

  subgraph Data["State & Shared Contracts"]
    PG[("PostgreSQL 16<br/>(Prisma 7 · 6 models)")]
    Redis[("Redis 7<br/>(Optional: cache,<br/>locks, rate limits)")]
    Shared["packages/shared<br/>(Zod · prompts · protocol)"]
  end

  subgraph External["Optional External Providers"]
    LLM["OpenAI-compatible LLM<br/>(Gemini default + fallback)"]
    DG["Deepgram<br/>(Nova-3 STT · Aura-2 TTS)"]
    SMTP["SMTP Mailer<br/>(Verify & reset)"]
  end

  UI -->|"/api/* rewrite<br/>(same-origin cookie)"| REST
  Room -->|"60s signed ticket"| LiveWS
  Room -->|"16-bit PCM stream"| ListenWS

  REST --> PG
  LiveWS --> PG
  LiveWS --> Redis
  ListenWS --> DG
  Agents --> LLM
  Sweep --> PG
  Sweep --> Redis
  REST --> SMTP
  REST -.-> DG
  Client -.-> Shared
  Server -.-> Shared
```

### Agent Graphs & Turn Control

Two jobs run as [LangGraph](https://docs.langchain.com/oss/javascript/langgraph/overview) state graphs inside `apps/api/src/agents`:

```mermaid
flowchart LR
  subgraph Planner["Question Planner (question-graph.ts)"]
    direction LR
    P1["draft"] --> P2["ground<br/>(match resume)"] --> P3["critique"]
    P3 -.->|"if short<br/>(max 2 drafts)"| P1
  end

  subgraph Reviewer["Answer Reviewer (review-graph.ts)"]
    direction LR
    R1["review<br/>(parallel per answer)"] --> R2["strip fake quotes<br/>+ sum scores"] --> R3["summarize"]
  end
```

- **Turn-taking stays deterministic.** Code (`apps/api/src/interview/controller.ts`) chooses the next action (`REPEAT`, `CLARIFY`, `HINT`, `WAIT`, `REDIRECT`, `PROBE_VAGUE`, `PROBE_BUZZWORD`, `PROBE_STRONG`, `NEXT_QUESTION`, `WRAP_UP`) from the transcript and remaining clock. The model only phrases the line; if it is slow or fails, a prepared line takes over.
- **Model hedging & failover.** `LLM_MODEL` and `LLM_LIVE_MODEL` back each other up on timeouts, `5xx`, or `429` quota exhaustion (with cool-down windows) so a busy model never stalls a live round.
- **Session lifecycle.** Sessions transition strictly via database-guarded updates: `CREATED → LIVE → COMPLETED` (or `FAILED`).
- **Privacy note.** Leaving `LANGSMITH_TRACING` unset keeps resume text out of LangSmith.

### Repository Layout

```text
PrepVox/
├── apps/
│   ├── web/              # Next.js 16 App Router (setup, room, report, progress, account)
│   └── api/              # Fastify 5 REST API, /live & /listen WebSockets, LangGraph agents
├── packages/
│   ├── db/               # Prisma 7 schema (6 models, 5 migrations) & seed script
│   └── shared/           # Zod schemas, live protocol types, Markdown export, prompts
├── docs/
│   └── banner.svg        # README hero artwork
├── docker-compose.yml    # Postgres 16 + Redis 7, plus full-stack `app` profile
└── Dockerfile            # Single Node 24 image used by api, web, and migrate
```

| Package | Files | Lines (TS/TSX) | Tests |
| --- | ---: | ---: | ---: |
| `apps/api` | 51 | ~5,170 | 138 (12 files) |
| `apps/web` | 42 | ~3,470 | 5 E2E (Playwright) |
| `packages/shared` | 12 | ~927 | 14 (1 file) |
| `packages/db` | 3* | ~102* | — |

<sub>*Excludes generated Prisma client output under <code>packages/db/src/generated</code>.</sub>

---

## Quick Start

### Prerequisites

- **Node.js** `>= 22.18` (22 or 24 LTS recommended)
- **pnpm** `11`
- **PostgreSQL** `16` (included in Docker Compose)

### Run locally

```bash
docker compose up -d                    # Start Postgres 16 and Redis 7
cp .env.example .env                    # Update DATABASE_URL if not using Docker
pnpm install
pnpm --filter @prepvox/db run deploy    # Apply all 5 Prisma migrations
pnpm dev                                # Start web (:3000) and api (:4000)
```

Open **http://localhost:3000**. If you change the web port, update `WEB_ORIGIN` to match.

### Run everything in Docker

```bash
SESSION_SECRET=$(openssl rand -hex 32) docker compose --profile app up -d --build
```

Then open **http://localhost:3000**. Put `SESSION_SECRET` in `.env` to keep users signed in across restarts. Postgres and Redis bind to `127.0.0.1` only.

---

## Zero-Key Fallbacks

No API keys are required to run or test PrepVox. Every external service degrades gracefully:

| Service | With a key | Without a key |
| --- | --- | --- |
| **Language model** (`LLM_API_KEY`) | Any OpenAI-compatible endpoint (Gemini by default). `LLM_MODEL` and `LLM_LIVE_MODEL` hedge and fail over for each other. Note: Gemini’s free plan allowed 20 `gemini-3.6-flash` requests/day when tested (~2 interviews). | Built-in rules parse resumes, pick questions from the 28-topic bank, choose follow-ups, and score answers. |
| **Speech** (`DEEPGRAM_API_KEY`) | Deepgram **Nova-3** (STT) and **Aura-2** (TTS), relayed server-side so the key never reaches the browser. Resume tech names are passed as keyterms. | Browser `SpeechRecognition` and `speechSynthesis`. Works in Chrome, Edge, and Safari (Chrome sends audio to Google). |
| **Shared state** (`REDIS_URL`) | Redis caches live transcripts, shares rate limits, coordinates report locks, and hands over active sockets across API instances. | In-memory store for single-instance setups. |
| **Email** (`SMTP_URL` + `MAIL_FROM`) | Sends optional email verification and single-use password reset links (`#token` fragment keeps tokens out of logs). | Email verification and password reset UI are cleanly hidden. |

> [!TIP]
> The rule-based fallback is ideal for local development, CI, and rough practice runs. Add `LLM_API_KEY` for nuanced follow-ups and detailed feedback.

<details>
<summary><strong>Environment variables reference</strong> (full docs in <code>.env.example</code>)</summary>

| Variable | Required | Default | Purpose |
| --- | :---: | --- | --- |
| `DATABASE_URL` | Yes | — | PostgreSQL connection string |
| `TEST_DATABASE_URL` | For tests | — | Separate migrated database for `pnpm test` |
| `TEST_REDIS_URL` | Optional | — | Enables multi-instance Redis test suite |
| `API_HOST` / `API_PORT` | No | `127.0.0.1` / `4000` | Fastify bind address and port |
| `WEB_ORIGIN` | No | `http://localhost:3000` | Allowed frontend origin & email link base |
| `SESSION_SECRET` | Prod | dev-only fallback | Signs cookies and 60s WS tickets (`32+` chars in prod) |
| `COOKIE_SECURE` | Prod | `false` | Set `true` behind HTTPS |
| `TRUST_PROXY` | Prod | off | Comma-separated proxy IPs/ranges (`loopback`, `uniquelocal`) |
| `LLM_API_KEY` | No | — | Enables LLM parsing, planning, live replies & review |
| `LLM_BASE_URL` | No | Gemini OpenAI endpoint | OpenAI-compatible base URL |
| `LLM_MODEL` | No | `gemini-3.6-flash` | Main model (parsing, planning, reports) |
| `LLM_LIVE_MODEL` | No | `gemini-3.5-flash-lite` | Fast model (live replies & failover) |
| `LLM_REASONING_EFFORT` | No | `low` | Passed to models that support `reasoning_effort` |
| `DEEPGRAM_API_KEY` | No | — | Enables Deepgram Nova-3 STT & Aura-2 TTS |
| `DEEPGRAM_TTS_MODEL` | No | `aura-2-thalia-en` | Deepgram voice model |
| `REDIS_URL` | No | — | Redis URL for multi-instance scale |
| `SMTP_URL` / `MAIL_FROM` | No | — | Set both to enable verification & password reset emails |
| `API_URL` | Build-time | `http://127.0.0.1:4000` | Where Next.js server proxies `/api/*` |
| `NEXT_PUBLIC_WS_URL` | Build-time | `ws://127.0.0.1:4000` | Browser WebSocket origin (`wss://` in prod) |

</details>

---

## API Overview

PrepVox exposes **34 routes** (32 REST endpoints + 2 WebSockets), proxied through Next.js at `/api/*` for first-party cookies:

| Group | Endpoints |
| --- | --- |
| **System** | `GET /health` · `GET /capabilities` |
| **Resumes** | `POST /resumes` (PDF/DOCX/JSON) · `GET /resumes` · `GET /resumes/:id` · `PUT /resumes/:id/profile` · `DELETE /resumes/:id` |
| **Blueprints** | `POST /resumes/:id/blueprints` · `GET /blueprints/:id` |
| **Sessions & Live** | `POST /blueprints/:id/sessions` · `GET /sessions` (cursor-paged) · `GET /sessions/:id` · `DELETE /sessions/:id` · `POST /sessions/:id/ticket` · `POST /sessions/:id/end` · `GET /sessions/:id/report` · `POST /sessions/:id/report/rescore` · `POST /sessions/:id/drills` · `POST /sessions/:id/voice/speak` · `WS /live` · `WS /listen` |
| **Progress** | `GET /progress` · `POST /progress/practice` |
| **Accounts & Data** | `GET /me` · `GET /me/export` · `DELETE /me` · `POST /auth/register` · `POST /auth/login` · `POST /auth/logout` · `POST /auth/password` · `POST /auth/forgot` · `POST /auth/reset` · `POST /auth/verify` · `POST /auth/verify/resend` |

---

## Testing & CI

```bash
pnpm typecheck                  # Typecheck all 4 workspace packages
pnpm test                       # 152 unit & integration tests (shared + api)
pnpm test:e2e                   # 5 Playwright flows in Chrome (add E2E_LLM=1 for stand-in LLM)
pnpm build                      # Production build across all apps
pnpm --filter @prepvox/db seed  # Seed sample data
```

Create and migrate the test database when using Docker:

```bash
docker compose exec postgres createdb -U prepvox prepvox_test
DATABASE_URL=postgresql://prepvox:prepvox@localhost:5432/prepvox_test pnpm --filter @prepvox/db run deploy
```

GitHub Actions (`.github/workflows/ci.yml`) runs **4 CI jobs** on every push to `main` and pull request:
- `verify` — Postgres 16 + Redis 7 services, migrate, seed, `typecheck`, `test` (including multi-instance Redis tests), and `build`
- `browser (rules)` — Playwright E2E suite against the rule-based engine
- `browser (model)` — Playwright E2E suite with `E2E_LLM=1` stand-in OpenAI-compatible server
- `docker` — Boots the full Docker Compose `app` profile and smoke-tests `/api/health`, `/`, and `/api/resumes`

---

## Deployment

1. Build all packages with production build-time URLs set beforehand:
   - `API_URL` (internal URL where Next.js reaches the API)
   - `NEXT_PUBLIC_WS_URL` (public `wss://` origin for `/live` and `/listen`)
2. Run `pnpm start` in `apps/api` and `apps/web` (or use `docker compose --profile app up -d --build`).
3. Set required runtime env vars:
   - `NODE_ENV=production`
   - `SESSION_SECRET` (random 32+ character string)
   - `COOKIE_SECURE=true`
   - `WEB_ORIGIN` (public HTTPS origin)
   - `TRUST_PROXY` (reverse proxy IPs/ranges so rate limits isolate each visitor)
   - `REDIS_URL` (required when running multiple API instances for shared rate limits, socket handoff, and report locking)
4. Monitor `GET /health` (returns `200` once PostgreSQL responds). At startup and every 5 minutes, the API automatically closes overdue live sessions and recovers any report interrupted by a restart.

---

## Roadmap & Known Limits

PrepVox is feature-complete for single-user voice & text interview loops, with a few deliberate boundaries and high-value next steps:

- **System design scratchpad** — Add a notes/diagram canvas in the interview room for `BEHAVIORAL_SYSTEM_DESIGN` rounds.
- **Voice options** — Voice and speed selector, and optional turn audio replay on reports.
- **Long histories** — Paginate `GET /resumes` and `GET /progress` past their current caps (20 resumes, 100 scored interviews).
- **Engineering hygiene** — Add ESLint/Prettier (`pnpm lint`), a `LICENSE` file, a multi-stage `Dockerfile`, and stale guest cleanup.
- **Known limits** — Scanned image-only PDFs are not OCR’d; speech recognition currently defaults to English; the microphone picker needs Deepgram, as browser recognition always uses the default device; no OAuth sign-in or PDF report export yet.

---

<p align="center">
  <sub>Built with care · TypeScript, Next.js, Fastify, LangGraph, Prisma, PostgreSQL & Redis</sub>
</p>
