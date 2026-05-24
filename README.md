# Pruvo Job Service

An async job processing service built with Node.js, TypeScript, and PostgreSQL.

---

## Quick Start

```bash
# 1. Start PostgreSQL
docker compose up -d

# 2. Install dependencies
npm install

# 3. Copy and review config (defaults work with docker-compose)
cp .env.example .env

# 4. Apply database schema (run once, or whenever migrations change)
npm run migrate

# 5. Start the service
npm run dev
```

The service listens on `http://localhost:3000`.

> **Note**: The server does not auto-apply migrations. Step 4 must be run before step 5,
> and again after any schema change. See [Architecture Decisions](#key-architecture-decisions)
> for why this is intentional.

---

## API

### Create a job

```bash
POST /jobs
Content-Type: application/json

{
  "type": "webhook",
  "payload": {
    "url": "https://httpbin.org/post",
    "method": "POST",
    "body": { "hello": "world" }
  },
  "idempotencyKey": "optional-client-key",
  "maxRetries": 3
}
```

Returns `201 Created` for a new job, `200 OK` if the idempotency key already exists.

### Get job status

```bash
GET /jobs/:id
```

### Health check

```bash
GET /health
```

Returns DB connectivity, worker pool status, and queue depth.

### Prometheus metrics

```bash
GET /metrics
```

---

## Running Tests

```bash
# Unit tests only (no DB required)
npm run test:unit

# Integration tests (requires docker compose up -d && npm run migrate first)
npm run test:integration

# All tests
npm test -- --runInBand
```

Test scripts pass `ENV_FILE=.env.test` explicitly, so the test database URL is loaded from `.env.test` regardless of `NODE_ENV`. In production, no `.env` file is loaded — the platform injects env vars directly.

---

## Architecture

```
┌─────────────────────────────────────────────────────┐
│                    Node.js Process                   │
│                                                      │
│  ┌──────────────┐      ┌─────────────────────────┐  │
│  │  Fastify API │      │      Worker Pool         │  │
│  │              │      │  (N concurrent workers)  │  │
│  │  POST /jobs  │      │                          │  │
│  │  GET /jobs   │      │  Worker 1  Worker 2  ... │  │
│  │  GET /health │      │     │          │          │  │
│  │  GET /metrics│      │     └────┬─────┘          │  │
│  └──────┬───────┘      └─────────│─────────────────┘  │
│         │                        │                    │
│         │  JobService            │ poll / update      │
│         └──────────┬─────────────┘                    │
│                    │                                  │
│             JobRepository                            │
│                    │                                  │
└────────────────────│──────────────────────────────────┘
                     │
          ┌──────────▼──────────┐
          │     PostgreSQL      │
          │                     │
          │  jobs table         │
          │  SKIP LOCKED queue  │
          │  State transitions  │
          │  pg_notify wakeup   │
          └─────────────────────┘
```

**Request path**: `POST /jobs` → `JobService.createJob` → `JobRepository.create` (atomic `INSERT ... ON CONFLICT`) → row inserted with `status = pending` + `NOTIFY job_created`.

**Processing path**: Workers blocked on `pg_notify` wake immediately on INSERT → `pollNext()` (`SELECT ... FOR UPDATE SKIP LOCKED LIMIT 1`) claims a row atomically → processor executes → row updated to `completed` or `failed` (or back to `pending` for retry). `POLL_INTERVAL_MS` is only the fallback when no notification is received.

---

## Key Architecture Decisions

### PostgreSQL as both storage and queue (`SELECT ... FOR UPDATE SKIP LOCKED`)

**Why not BullMQ + Redis?** The assignment explicitly asks you to design and implement the async processing mechanism. Using BullMQ answers that question with "I called a library." Using SKIP LOCKED demonstrates the underlying primitive: row-level exclusive locks with non-blocking skip semantics. PostgreSQL's implementation is atomic — the lock acquisition and status update happen in a single transaction, so there is no window where two workers can claim the same job.

At thousands-of-jobs-per-minute scale, PostgreSQL SKIP LOCKED is entirely adequate. The bottleneck at this scale is not queue throughput — it is processing throughput (network I/O in the webhook case). Adding Redis/BullMQ would be a scaling evolution when the bottleneck is actually the queue, not an upfront requirement.

### Idempotency handled atomically at the database level

The `create()` method uses `INSERT ... ON CONFLICT (idempotency_key) DO NOTHING` inside a CTE with a `UNION ALL` fallback to return the existing row. This is a single round trip that is safe under any level of concurrency — no application-level SELECT + INSERT with a race window between them.

### Migrations are a separate deploy step, not server startup

`server.ts` does **not** run migrations. It calls `verifySchema()` on boot — a fast check that the `jobs` table exists — and fails immediately with a clear error if it does not. Migrations are applied by `npm run migrate` (a standalone CLI script) as an explicit step before rolling out a new server version.

**Why this matters for production**: If three pods start simultaneously and all run migrations, non-idempotent schema changes (e.g., `ALTER TABLE ADD COLUMN`) will fail on pods 2 and 3 with "column already exists." Long-running migrations (index builds on large tables) block all pods in `Starting` state, triggering health-check timeouts. The server process should only need `SELECT/INSERT/UPDATE/DELETE` — DDL privileges belong to the deploy pipeline, not the runtime.

In Kubernetes, this is an `initContainer`. In CI/CD, it's a step before the rollout. In local dev, it's `npm run migrate` once.

### `pg_notify` / `LISTEN` for sub-millisecond wake-up

After every successful job INSERT, the repository sends `SELECT pg_notify('job_created', id)`. Workers maintain a dedicated `pg.Client` (not a pool connection — `LISTEN` requires a persistent connection) and wake up immediately when a notification arrives. `POLL_INTERVAL_MS` remains as a fallback — if a notification is missed, the worker polls again after the interval.

This reduces average processing latency from `POLL_INTERVAL_MS / 2` (~250ms) to near-zero.

### In-process worker pool (not a separate process)

Workers run in the same Node.js process as the API server. This simplifies local development, deployment, and testing. The separation concern is managed by the `WorkerPool` abstraction — extracting workers to a separate service (e.g., Kubernetes Job or separate container) is a single-line change: remove `workerPool.start()` from `server.ts` and deploy separately.

**Tradeoff acknowledged**: A CPU-intensive processor could block the event loop and impact API latency. For I/O-bound work (webhooks), this is not a concern. For CPU-bound work, Node Worker Threads or a separate process is the right call.

### Manual dependency injection over a DI framework

All dependencies are wired explicitly in `server.ts`. No decorators, no IoC container, no magic. This makes the dependency graph visible at a glance and makes tests trivial to write (pass mocks directly to constructors). The cost is some boilerplate in `server.ts` — worth it for the clarity gain.

---

## Reliability Design

### Idempotency

Client provides an optional `idempotencyKey`. The repository atomically handles the check-and-insert via `INSERT ... ON CONFLICT DO NOTHING` in a CTE — a single round trip that is correct under concurrent requests. On conflict, the existing job is returned with HTTP 200. This allows clients to safely retry `POST /jobs` after a network timeout without creating duplicate work.

### Retry with exponential backoff

Failed jobs with `retry_count < max_retries` are reset to `pending` with `next_retry_at = NOW() + 2^retryCount * BASE_DELAY_SECONDS`. The queue poll filters on `next_retry_at <= NOW()`, so delayed retries are not claimed early. After exhausting retries, the job transitions to `failed` with the last error message stored.

### Crash recovery (stuck-job sweep)

On startup and every `RECOVERY_SWEEP_INTERVAL_MS` (default: 60s), the worker pool queries for jobs stuck in `processing` state beyond `STUCK_JOB_TIMEOUT_MINUTES`. Stuck jobs are re-queued (retry count incremented) or marked `failed` if retries are exhausted. This handles worker crashes, OOM kills, and ungraceful shutdowns.

### Graceful shutdown

On `SIGTERM`/`SIGINT`:
1. Fastify stops accepting new connections
2. Worker pool signals all workers to stop after their current job
3. Workers drain (max 30s timeout)
4. DB pool closes

In-flight jobs are never abandoned — they complete and their state is written to the DB before the process exits.

`uncaughtException` and `unhandledRejection` handlers log a `fatal` event in structured JSON and call `process.exit(1)` immediately — no drain attempt, because the heap may be partially corrupted and async cleanup risks hanging. Jobs that were in-flight are recovered by the stuck-job sweeper on the next restart.

---

## Scaling Considerations

### What breaks first and why

1. **DB connection pool** — at high concurrency, all `DB_POOL_MAX` connections are consumed by workers polling. Fix: add [pgBouncer](https://www.pgbouncer.org/) as a connection pooler in front of PostgreSQL; reduce per-request connection hold time.

2. **Single-process worker throughput** — the event loop can handle thousands of concurrent I/O-bound operations, but there's a practical ceiling per instance. Fix: run the worker pool as a separate horizontally-scaled service (multiple pods). SKIP LOCKED is safe across multiple Node processes hitting the same DB.

3. **`NOTIFY` fan-out at extreme scale** — with thousands of jobs inserted per second, each INSERT sends a `NOTIFY`. Workers all wake simultaneously and race to claim jobs via SKIP LOCKED (which is safe, but creates a thundering herd on the DB). Fix: batch inserts with a single NOTIFY, or use a channel-per-worker-type model.

4. **`updated_at` trigger overhead** — at very high insert/update rates, the trigger fires on every row modification. At tens of thousands of jobs/minute, this is negligible. At millions, consider removing the trigger and writing `updated_at` explicitly in queries.

### Horizontal scaling path

```
                    ┌──────────────┐
                    │  Load Balancer│
                    └──────┬───────┘
              ┌────────────┼────────────┐
      ┌───────▼──────┐   ┌─▼────────┐  │...
      │  API Service  │   │ API Svc  │  │
      │  + Workers    │   │ + Workers│  │
      └───────┬───────┘   └────┬─────┘  │
              └────────┬───────┘
                  ┌────▼────┐
                  │pgBouncer│
                  └────┬────┘
                  ┌────▼────┐
                  │PostgreSQL│
                  │ Primary  │
                  └─────────┘
```

SKIP LOCKED is safe across multiple pods — each worker atomically claims a different row. No coordination required. Each pod maintains its own dedicated `pg.Client` for `LISTEN`.

---

## AI Usage Notes

This project was built using Claude Code (claude-sonnet-4-6) as an AI pair programmer.

**Where AI was used:**
- Generating all boilerplate files (package.json, tsconfig.json, docker-compose.yml)
- Writing the initial implementation of all source files
- Writing all test files
- Drafting this README

**What was accepted as-is:**
- The overall architecture (PostgreSQL SKIP LOCKED queue pattern)
- The Zod validation schema in `src/config/env.ts`
- The retry backoff formula in `scheduleRetry`
- The graceful shutdown sequence in `server.ts`
- All test assertions

**What was modified or corrected:**
- **Fastify logger type**: AI passed the Pino instance directly to Fastify's constructor, causing a TypeScript type incompatibility (`pino.Logger` vs `FastifyBaseLogger`). Fixed by passing `{ level: env.LOG_LEVEL }` instead.
- **`WebhookResult` cast**: AI used `result as JobResult` which TypeScript rejected (missing index signature). Fixed with `as unknown as JobResult`.
- **Test pool teardown**: AI's initial `test-db.ts` closed the singleton pool in `teardownTestDb`, breaking subsequent suites. Fixed with a null-initialized lazy pool that is properly closed and re-created per suite.
- **Port conflict**: AI used `5432` in docker-compose.yml, conflicting with another container. Changed to `5433`.
- **Idempotency TOCTOU race**: AI's initial implementation did a SELECT then INSERT (two queries) for idempotency. Identified as a race condition under concurrent load; corrected to a single atomic `INSERT ... ON CONFLICT` CTE.
- **Migrations in server startup**: AI's initial design ran migrations on every server start. Identified as wrong for production (DDL race between multiple instances, privilege escalation). Corrected to a separate `npm run migrate` step with a `verifySchema()` guard on startup.
- **Missing crash handlers**: AI omitted `uncaughtException` / `unhandledRejection` process handlers. Added handlers that log `fatal` in structured JSON and exit immediately without attempting a drain.
- **Env file selection**: AI hardcoded `NODE_ENV === 'test' ? '.env.test' : '.env'` in `env.ts`. Corrected to use `ENV_FILE` env var for explicit file selection and skip file loading in `production` (platform-injected env vars).
- **INTERVAL string concatenation**: AI used `$N || ' seconds'::INTERVAL` in SQL queries. Replaced with `$N * INTERVAL '1 second'` — idiomatic PostgreSQL with no string concatenation involved.

**How correctness was validated:**
- TypeScript compiler (`tsc --noEmit`) after every change
- Unit tests for business logic (mocked dependencies, no I/O)
- Integration tests against real PostgreSQL for end-to-end correctness
- Manual smoke test: `POST /jobs`, `GET /jobs/:id`, `GET /health`, `GET /metrics`

---

## What I Would Improve With More Time

1. **Separate worker service**: Extract `WorkerPool` to a separate deployable that can be scaled independently of the API. A bursty-traffic scenario wants more workers, not more API replicas.

2. **Dead-letter queue**: Jobs that fail all retries currently stay in the `failed` state. A dead-letter queue (separate table or topic) would allow ops teams to inspect, edit, and requeue failed jobs without touching the main jobs table.

3. **Job priority**: Add a `priority` column (integer, lower = higher priority) to the queue poll `ORDER BY`. The index change is minimal; the behaviour change is significant for multi-tenant use cases.

4. **Cursor-based pagination for `GET /jobs`**: The current API only supports `GET /jobs/:id`. A list endpoint with cursor-based pagination (by `created_at + id`) would be necessary for any real UI or monitoring tool.

5. **OpenTelemetry tracing**: Add distributed trace spans across the API → repository → worker boundary. Combined with the existing Prometheus metrics and Pino logs, this completes the three pillars of observability.

6. **Config-driven job type registration**: Currently job types are hardcoded in `server.ts`. A plugin system (e.g., load processor classes from a `processors/` directory at startup) would allow adding job types without touching the entry point.
