# API and Operations

How the thing actually runs.

---

## 1. How data gets in

```mermaid
sequenceDiagram
    participant C as Client
    participant L as DataLoader + single-flight
    participant DB as PostgreSQL
    participant V as vPIC

    C->>L: makes(first: 50) { vehicleTypes }
    L->>DB: one batched SELECT (types + types_synced_at)
    alt fresh (within TTL)
        L-->>C: from DB — zero upstream calls
    else stale (past TTL)
        L-->>C: serve immediately
        L->>V: refresh behind the response
    else cold (never synced)
        L->>V: fetch now — bounded pool, tighter deadline
        V-->>L: XML → parse → digest → persist
        L-->>C: fresh data
    end
```

Three ways data arrives:

| Tier | When it runs | What it does |
|---|---|---|
| **Roster** | startup, cron, admin | One request for all makes, diffed and written in a single transaction |
| **On-demand types** | while a GraphQL query is resolving | Just the makes being asked for, and only if they're past `TYPES_TTL_HOURS` |
| **Sweep** | cron `0 3 * * *`, admin | Grinds through whatever's still cold |

---

## 2. When things break

| Error | What causes it | Do we retry? |
|---|---|---|
| `TransientUpstreamError` | 5xx, 408, 429, timeout, ECONNRESET | Yes |
| `PermanentUpstreamError` | 4xx other than 408/429 | No |
| `XmlParseError` | malformed XML / empty body / an HTML error page | No |
| `SchemaValidationError` | it parsed, but the shape is wrong | No |
| `PersistenceError` | DB constraint or connection trouble | Yes |

---

## 3. Logging

Pino, structured JSON to stdout, pretty-printed only in production.

| What | How |
|---|---|
| Following a request | `x-request-id` per request |
| Following a sync | every ingestion line carries `runId` |
| Finding things later | a stable `event` field |
| Not leaking secrets | secrets are redacted |
| Not drowning in noise | health probes aren't logged |

---

## 4. Configuration

One Zod schema is the source of truth, it checks everything at boot and if something is wrong we
exits with non-zero.

Order of precedence: **real env vars → `.env.$NODE_ENV` → `.env` → defaults.** so containers and CI
override things without anyone editing a file.

The schema also enforces a few rules that aren't really about types:

- Production won't start with the GraphQL playground turned on.
- `METRICS_PORT` has to be different from `PORT`.
- `ADMIN_API_KEY` has to be at least 16 characters.
- `SYNC_CONCURRENCY` is range-checked rather than quietly clamped.

---

## 5. Metrics

Prometheus format on `METRICS_PORT` (9464).

| Metric | Why we bothered |
|---|---|
| `types_resolution_total{outcome}` | The whole design bets that lazy loading converges |
| `vpic_concurrency_limit` | Tells you "we throttled ourselves" apart from "upstream got slow" |
| `sweep_last_success_timestamp_seconds` | Alert on its **age**. A failure counter never fires for a sweep that simply stopped being scheduled |
| `types_singleflight_coalesced_total` | If this is near zero under load, coalescing is broken and nobody would otherwise notice |
| `data_completeness_ratio` | Same number as the export `X-Sync-Completeness` header |
| `graphql_query_complexity` | Tells you whether the limit is calibrated or just for show |
| `nodejs_eventloop_lag_seconds` | XML parsing is synchronous CPU work |

---

## 6. Health probes

| Endpoint | What it checks |
|---|---|---|
| `GET /health/live` | the process |
| `GET /health/ready` | DB reachable |

---

## 7. Operational endpoints

Swagger UI at `/internal/docs` when you're not in production.

| Route | What it's for |
|---|---|
| `POST /internal/sync` | Kick off a run. `dry_run` waits and writes nothing, `apply` returns 202 and runs in the background |
| `GET /internal/sync/:runId` | Check on a run |
| `GET /internal/export` | Stream the whole unified dataset (`json` or `ndjson`) |

All behind `x-admin-key`, compared in constant time.
