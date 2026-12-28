# Reliability checklist

Load this when reviewing a diff. Each section has what to look for, red-flag patterns and the usual fix. Only report an item when you can describe how it fails in production.

## 1. Timeouts and deadlines

Look for: every outbound HTTP, gRPC, DB, cache, queue, SMTP, cloud SDK or subprocess call on a request path, in a worker or holding a lock.

Default timeouts that are effectively "none":

| Stack | Default | Fix |
|---|---|---|
| Node `fetch` / undici | no overall timeout (header and body timeouts are long) | `fetch(url, { signal: AbortSignal.timeout(5000) })` |
| Node `http.request`, axios | axios `timeout: 0` = none | set `timeout`, and handle `ECONNABORTED` |
| Python `requests` / `httpx` | `requests`: none; `httpx`: 5 s | `requests.get(url, timeout=(3.05, 10))` |
| Go `http.Client{}` | `Timeout: 0` = none | `http.Client{Timeout: 10 * time.Second}` or a `context.WithTimeout` per request |
| Java `HttpClient`, OkHttp, JDBC | `HttpClient` none; OkHttp 10 s connect/read; JDBC driver-specific | `.connectTimeout()` plus a per-request `.timeout()`; JDBC `socketTimeout` and `queryTimeout` |
| Postgres | `statement_timeout = 0` | set `statement_timeout` and `lock_timeout` per role or per migration |
| AWS SDK | long or infinite socket timeouts in some SDKs | configure connection and socket timeouts plus `maxAttempts` |

Red flags:
- An inner timeout longer than the outer one. A 30 s DB timeout behind a 10 s load balancer means wasted work and retries piling up. Budgets must shrink inward.
- Timeout set on connect only, not on read.
- A request handler awaiting a background job with no deadline.

## 2. Retries

Good retries are bounded (max attempts **and** a total deadline), use exponential backoff with **full jitter** (`sleep = random(0, min(cap, base * 2^attempt))`), retry only on retryable errors (timeouts, 429, 502/503/504, connection reset), honour `Retry-After`, and happen at one layer only.

Red flags:
- Retry loops with no cap, a fixed sleep, or no jitter. These cause synchronized retry storms after a blip.
- Retrying non-idempotent operations (POST payment, send email, increment) without an idempotency key.
- Retries at several layers: SDK × service × client × load balancer gives multiplicative amplification (3 × 3 × 3 = 27 calls).
- Retrying 4xx validation errors.
- No circuit breaker or retry budget on a hot dependency. Rule of thumb: retries should stay under about 10% of requests.

## 3. Idempotency and exactly-once illusions

Look for: payment and charge flows, webhooks (providers redeliver), queue consumers (at-least-once delivery), cron jobs, "create" endpoints called by mobile clients that retry.

Fixes:
- An idempotency key from the client, stored with a unique constraint and the original response.
- `INSERT … ON CONFLICT DO NOTHING/UPDATE` instead of check-then-insert.
- Consumer dedupe table keyed by message ID, written in the same transaction as the side effect.
- Webhook handlers that verify the signature, store the event ID, return 2xx fast and process async.

Red flags: ack before processing (message lost on crash); process then ack outside a transaction (duplicate on crash); visibility timeout shorter than worst-case processing time (duplicate concurrent processing).

## 4. Null, empty and missing paths

- Indexing into results without checking length: `rows[0].id`, `items.first()!`.
- Optional chaining that hides a bug but then passes `undefined` downstream into a write.
- Missing config read lazily at request time. Fail fast at startup instead.
- Parsing external JSON without a schema. Validate at the trust boundary (zod, pydantic, JSON Schema).
- Division by a count that can be zero; empty-list `max()`/`min()`.
- Time zones and DST: `new Date()` local time in servers, naive datetimes in Python, day-boundary jobs.

## 5. Unbounded work and resource exhaustion

- `SELECT` without `LIMIT` on a growing table; ORM `findAll()` / `.all()`; export endpoints that build the whole result in memory.
- Offset pagination on large tables (slow at depth). Prefer keyset pagination (`WHERE id > $last ORDER BY id LIMIT n`).
- `Promise.all(items.map(call))`, `asyncio.gather(*tasks)` or an unbounded goroutine fan-out over user-sized input. Use a concurrency limit (p-limit, a semaphore, a worker pool).
- Reading request bodies or uploads fully into memory without a size cap.
- Unbounded in-memory caches, maps keyed by user input, listeners added per request (memory leak).
- Regex on user input with nested quantifiers (ReDoS).
- Log volume: logging inside hot loops; debug logging enabled in prod.

## 6. N+1 queries and chatty calls

- A DB query, cache get or HTTP call inside a loop over a result set.
- ORM lazy loading in templates or serializers (`order.customer.name` per row).
- Fixes: eager loading (`include`, `select_related`/`prefetch_related`, `JOIN FETCH`), batch endpoints, DataLoader-style batching, `WHERE id IN (...)` with chunking.

## 7. Database migrations and backfills

Deploy order: code must work with both the old and the new schema during a rolling deploy. Use **expand → migrate → contract**:
1. Expand: add a nullable column or new table; deploy code that writes both and reads old.
2. Backfill in batches; switch reads to new.
3. Contract: drop the old column in a later deploy.

Postgres lock hazards:
- `ADD COLUMN … DEFAULT <volatile expr>` (e.g. `gen_random_uuid()`, `clock_timestamp()`) rewrites the table. Non-volatile defaults are metadata-only on PG 11+.
- `CREATE INDEX` without `CONCURRENTLY` blocks writes (note: `CONCURRENTLY` cannot run inside a transaction block, so many migration tools need a flag for it).
- `ALTER COLUMN TYPE` usually rewrites the table. `SET NOT NULL` scans under an ACCESS EXCLUSIVE lock; use a `CHECK … NOT VALID` constraint then `VALIDATE`.
- Adding a foreign key validates immediately. Use `NOT VALID` then `VALIDATE CONSTRAINT`.
- Any DDL waits behind long transactions and then blocks everything queued behind it. Set `lock_timeout` (e.g. `SET lock_timeout = '5s'`) and retry.

MySQL: check that the `ALTER` can run with `ALGORITHM=INSTANT` or `INPLACE, LOCK=NONE`; otherwise use gh-ost or pt-online-schema-change for big tables.

Backfills: batch by primary key range (1–10k rows), commit per batch, sleep between batches, make them resumable and idempotent, and watch replication lag.

Red flags: renaming or dropping a column in the same release as the code change; enum value removal; a migration that also does a data backfill in one transaction; a migration without a down/rollback plan when the change is irreversible.

## 8. Error handling and observability

- Swallowed errors: `catch (e) {}`, `catch { return null }`, `except Exception: pass`, `_ = err`, `.catch(() => {})`, Go `if err != nil { log; continue }` after a failed write.
- Errors converted to 200 OK responses, or 500 for client errors (breaks alerting and retries).
- Lost context: re-throwing a new error without a `cause`.
- Unhandled promise rejections; fire-and-forget async work with no error path.
- New code paths with no log, metric or trace span; you cannot alert on what you cannot see.
- Health checks that call dependencies (one dependency outage restarts the whole fleet). Liveness should check the process only.

## 9. Secrets and PII

- Logging full request or response bodies, headers (`Authorization`, `Cookie`), config objects, env dumps or user objects.
- Secrets in error messages returned to clients, in URLs (query strings end up in logs) or in metric labels.
- High-cardinality metric labels (user ID, email, full URL), which is both a cost and a privacy issue.
- New third-party calls that send user data. Flag for privacy review.
- Hard-coded credentials, tokens or keys in code, tests or fixtures.

## 10. Resource leaks

- Streams, files, sockets, DB cursors or connections not closed on error paths. Use `try/finally`, `with`, `using` or `defer`.
- Go: `defer` inside a loop (defers pile up until the function returns); response bodies not closed; goroutines blocked forever on channels.
- A new client or connection pool created per request instead of reused.
- Pool sizing: (instances × pool size) larger than the DB's `max_connections`.
- Timers or intervals never cleared; event listeners never removed.

## 11. Concurrency and races

- Check-then-act: `if not exists: insert`, `if balance >= x: debit`. Use constraints, atomic updates (`UPDATE … SET n = n - 1 WHERE n > 0`), `SELECT … FOR UPDATE` or optimistic version columns.
- Read-modify-write of shared state (counters, JSON blobs, caches) without locking.
- Module-level mutable state shared across concurrent requests in Node or Python async servers.
- Cron jobs that can overlap when a run is slow. Add a lock (advisory lock, lease) or a "skip if running" guard.
- Distributed locks without expiry and fencing tokens.
- Cache stampede on expiry for hot keys: use request coalescing or early refresh, and add jitter to TTLs.

## 12. Queues, jobs and scheduling

- Poison messages: no max-receive count or dead-letter queue, so one bad message blocks a partition forever.
- Ordering assumptions on a queue that does not guarantee order.
- Job payloads holding large blobs instead of references.
- Scheduled jobs in UTC vs local time; DST double runs or skipped runs.
- Producers without back-pressure when consumers are slow.

## 13. Rollout safety and compatibility

- A risky change without a feature flag or kill switch; flags defaulting to on.
- API changes that break old clients: removed or renamed fields, new required fields, changed enum values, changed error codes.
- Event, message and cache format changes: old and new versions run side by side during a deploy. Readers must accept both formats; serialize new fields as optional.
- Config changes deployed separately from the code that needs them.
- Infrastructure: resource limits lowered, autoscaling min reduced, health check paths changed, security groups or network policies tightened.

## 14. Dependencies

- Major version bumps (read the changelog for breaking runtime behaviour, not just API).
- Floating versions (`^`, `latest` image tags, unpinned GitHub Actions) on deploy paths.
- New dependencies with native builds, postinstall scripts or tiny maintainer counts on critical paths.
- Removed polyfills or changed Node/Python/Go runtime versions in Dockerfiles or CI.
