# Vehicle Data Service

Ingests vehicle data from the NHTSA vPIC API (XML), transforms it to JSON, persists it in
PostgreSQL, and serves it through a single GraphQL endpoint.

TypeScript · NestJS · PostgreSQL · Prisma · Apollo GraphQL · Docker

---

## Quick start

```bash
docker compose up --build
```

Starts PostgreSQL, applies migrations, syncs the roster, and serves:

| URL | What |
|---|---|
| http://localhost:3000/graphql | The API |
| http://localhost:3000/health/live · `/health/ready` | Probes |
| http://localhost:9464/metrics | Prometheus metrics |

```bash
curl -s localhost:3000/health/ready
```

---

## Build and test

```bash
npm run build
npm run start:prod
npm run lint             # ESLint + Prettier
npm run typecheck        # tsc --noEmit
npm test                 # unit tests
npm run test:cov
npm run test:integration # requires PostgreSQL
```

Integration tests need a database (`docker compose up -d postgres`) and don't reach the real vPIC API.

---

## Environment variables

What wins, in order: **real env vars → `.env.$NODE_ENV` → `.env` → defaults.** Everything is
checked at startup, and if something's off the app exits and tells you *all* the problems at
once rather than one per restart. `.env.example` has the same list with notes.

### Runtime

| Variable | Default | What it does |
|---|---|---|
| `NODE_ENV` | `development` | `development`, `test` or `production` — also picks which `.env` file loads |
| `PORT` | `3000` | Port the API listens on |
| `LOG_LEVEL` | `info` (`silent` in test) | How much to log: `fatal` through `trace`, or `silent` |
| `DATABASE_URL` | — | **Required.** Where Postgres lives |

### Upstream vPIC

| Variable | Default | What it does |
|---|---|---|
| `VPIC_BASE_URL` | `https://vpic.nhtsa.dot.gov/api/vehicles` | Where we fetch from |
| `VPIC_TIMEOUT_MS` | `15000` | How long to wait on one request |
| `VPIC_MAX_RETRIES` | `3` | How many times to retry a request that failed for a reason worth retrying |

### Ingestion

| Variable | Default | What it does |
|---|---|---|
| `SYNC_CONCURRENCY` | `16` | How many upstream requests run at once. 16 is where it stops getting any faster |
| `TYPES_TTL_HOURS` | `24` | How long a make's types count as fresh |
| `SYNC_LAZY_TYPES` | `true` | Let queries fetch missing types themselves instead of waiting for the sweep |
| `SYNC_ONDEMAND_MAX_PER_REQUEST` | `25` | Most makes one query is allowed to go and fetch |
| `SYNC_ONDEMAND_TIMEOUT_MS` | `5000` | Give up and serve slightly stale data rather than leave a query hanging |
| `SYNC_ON_STARTUP` | `true` | Sync when the app boots |
| `SYNC_SWEEP_ON_STARTUP` | `false` | Also run the full sweep at boot — that's the slow one |
| `SYNC_SWEEP_CRON` | `0 3 * * *` | When the sweep runs. Leave it empty to turn it off |
| `SYNC_MAKE_LIMIT` | unset | Stop after this many makes — handy for a quick test run |
| `SYNC_FAILURE_THRESHOLD` | `0.05` | How much of a run can fail before we call the whole thing `FAILED` |

### API surface

| Variable | Default | What it does |
|---|---|---|
| `ADMIN_API_KEY` | unset | At least 16 characters. **Leave it unset and every `/internal/*` route answers 404** |
| `GRAPHQL_PLAYGROUND` | `true` outside prod | The in-browser query explorer. Production won't start with it on |
| `GRAPHQL_MAX_COMPLEXITY` | `1000` | How expensive one query is allowed to get |
| `GRAPHQL_MAX_DEPTH` | `10` | How deep a query can nest |
| `GRAPHQL_MAX_PAGE_SIZE` | `100` | Biggest page you can ask for with `first` |

### Metrics

| Variable | Default | What it does |
|---|---|---|
| `METRICS_ENABLED` | `true` | Whether to serve metrics at all |
| `METRICS_PORT` | `9464` | Its own port, never the public one. `0` grabs a free port |
| `METRICS_PREFIX` | `vehicle_svc_` | Goes in front of every metric name |

---

## Data model

```mermaid
erDiagram
    MAKE ||--o{ MAKE_VEHICLE_TYPE : has
    VEHICLE_TYPE ||--o{ MAKE_VEHICLE_TYPE : categorizes

    MAKE {
        int make_id PK "upstream Make_ID"
        string make_name
        string types_digest "sha256 of this make's types"
        timestamp types_synced_at "TTL predicate AND resume checkpoint"
        timestamp first_seen_at
        timestamp last_seen_at "roster presence only"
        timestamp deleted_at "soft delete"
    }
    VEHICLE_TYPE {
        int type_id PK
        string type_name
    }
    MAKE_VEHICLE_TYPE {
        int make_id PK, FK
        int type_id PK, FK
    }
```

---

## GraphQL API

Single endpoint: **`POST /graphql`**. The SDL in [`schema.graphql`](schema.graphql) is written out from the resolvers every time the app boots outside production, so it can't drift.

```graphql
type Query {
  makes(filter: MakeFilterInput, first: Int = 50, after: String): MakeConnectionDto!
  make(makeId: ID!): MakeDto
  vehicleTypes: [VehicleTypeDto!]!
  latestSync: SyncRunDto
  dataCompleteness: DataCompletenessDto!
}
```

## Further reading

| Document | Contents |
|---|---|
| [`docs/API.md`](docs/API.md) | Ingestion pipeline, error handling, logging, configuration, metrics |
| [`schema.graphql`](schema.graphql) | Generated SDL |
| [`docs/openapi.json`](docs/openapi.json) | OpenAPI spec for the `/internal/*` operational routes — same spec served live by Swagger UI at `/internal/docs` outside production |
