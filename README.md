# PrepVox

Voice-first mock interviews built from your own resume. PrepVox reads your resume, asks about the specific projects, decisions and numbers on it, and then tells you which answers held up.

1. **Add a resume** as a PDF, DOCX or pasted text, and correct anything that was misread.
2. **Set up a round**: role, type, level and length. Every question is tied to an exact line on your resume.
3. **Talk it through.** The interviewer follows up on vague answers, digs into strong ones and keeps an eye on the time. You can type instead.
4. **Read your report**, with the quotes it is based on, then retry weak questions as five-minute drills.

Paste a job description to focus on what a role asks for, and watch each resume line improve on the progress page. An account is optional, and you can delete any interview, or download or delete everything, at any time.

## Run it locally

You need Node 22.18 or later (22 or 24 LTS recommended), pnpm 11, and PostgreSQL.

```bash
docker compose up -d          # Postgres and Redis; skip if you run your own
cp .env.example .env          # set DATABASE_URL if you skipped Docker
pnpm install
pnpm --filter @prepvox/db run deploy   # create the tables
pnpm dev
```

Open http://localhost:3000. If you change the web port, set `WEB_ORIGIN` to match.

No API keys are needed to try it. Each service has a built-in fallback:

| Service | With a key | Without |
| --- | --- | --- |
| Language model (`LLM_API_KEY`) | Any OpenAI-compatible endpoint, Gemini by default. `LLM_MODEL` and `LLM_LIVE_MODEL` cover for each other when one is busy or out of quota (Gemini's free plan allowed 20 `gemini-3.6-flash` requests a day when tested, about two interviews) | Rules parse the resume, write questions, choose follow-ups and score answers |
| Speech (`DEEPGRAM_API_KEY`) | Deepgram Nova-3 and Aura-2, relayed by the API so the key never reaches the browser. It is told the technologies and names on the resume, so it hears “Redis” and not “readies” | The browser's speech recognition and voices |
| Live sessions and rate limits (`REDIS_URL`) | Redis, shared by every API instance | In memory, for one instance |

The rule-based fallback is useful for development and a rough practice run. For real feedback, add an LLM key. Browser speech recognition works in Chrome, Edge and Safari; in Chrome, audio is processed by Google. Other browsers can type answers or use Deepgram.

Every variable is described in [.env.example](.env.example).

### Or run everything in Docker

```bash
SESSION_SECRET=$(openssl rand -hex 32) docker compose --profile app up -d --build
```

Then open http://localhost:3000. Put `SESSION_SECRET` in `.env` to keep people signed in between restarts.

## How it fits together

```
apps/web         Next.js app: setup, interview room, report
apps/api         Fastify API and the live interview WebSocket
packages/db      Prisma schema, migrations, seed
packages/shared  Zod schemas, live protocol, prompts
```

- **Grounding.** Questions from the model are matched back to resume lines, and any that cannot be matched are dropped.
- **Agents.** Two jobs run as [LangGraph](https://docs.langchain.com/oss/javascript/langgraph/overview) graphs in `apps/api/src/agents`. Setting `LANGSMITH_TRACING` sends resume text to LangSmith, so leave it unset unless you want that.
  - *Question planner:* draft → ground → critique → redraft what was rejected.
  - *Reviewers:* one per answer in parallel → summary. Quotes the candidate never said are removed.
- **What gets asked.** Each round follows a plan: every project in depth (up to three follow-ups, each a level further in), fundamentals of the technologies on the resume, then experience, behavioral and design questions. Without a model, fundamentals come from a question bank in `apps/api/src/blueprint/fundamentals.ts`.
- **Turn-taking.** Code decides the next move (probe, redirect, move on, wrap up) from the answer and the time left. The model only phrases it. If it is slow or fails, a prepared line is used.
- **Live connection.** The browser fetches a signed 60-second ticket and opens `/live`. Replies stream as text, and speech starts at the first full sentence. Transcripts are saved turn by turn, so a dropped connection or reload can resume.
- **Sessions** move `CREATED → LIVE → COMPLETED`, or to `FAILED`, with each change guarded in the database.
- **Accounts.** Visitors start as guests identified by a signed cookie. Creating an account keeps their work. Changing the password signs out every other browser. With `SMTP_URL` and `MAIL_FROM` set, a forgotten password can be reset from an emailed link. New accounts are also sent a link to confirm their address, which is optional.

## Development

```bash
pnpm typecheck
pnpm test        # API tests need TEST_DATABASE_URL, a separate migrated database
pnpm test:e2e    # full interviews in Chrome; add E2E_LLM=1 to use a stand-in model
pnpm build
pnpm --filter @prepvox/db seed
```

To create and migrate the test database when using Docker:

```bash
docker compose exec postgres createdb -U prepvox prepvox_test
DATABASE_URL=postgresql://prepvox:prepvox@localhost:5432/prepvox_test pnpm --filter @prepvox/db run deploy
```

## Deploying

Run `pnpm build`, then `pnpm start` in `apps/api` and `apps/web`. In production:

- Set `NODE_ENV=production`, `SESSION_SECRET`, `COOKIE_SECURE=true` and `WEB_ORIGIN`.
- Set `API_URL` and a `wss://` address for `NEXT_PUBLIC_WS_URL` before building, as both are fixed at build time.
- Put a reverse proxy with HTTPS in front, and list it in `TRUST_PROXY` so rate limits apply to each visitor.
- To run more than one API instance, give them all the same `REDIS_URL`. They use it to share rate limits, hand over open interviews and avoid writing a report twice.

`GET /health` on the API answers once the database is reachable. Every five minutes, and at startup, the API closes interviews that were left open and writes any reports a restart interrupted.
