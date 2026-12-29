# Managed Databases

## Overview

The Managed Databases feature provides a UI for viewing and managing live PostgreSQL databases directly from the Database page. It connects to configured PostgreSQL servers, displays real-time metrics (size, active connections, idle time), and allows dropping databases, bulk deletion, cleanup by idle time, and protection of critical databases from accidental deletion.

---

## Features

### List Databases

All PostgreSQL databases (excluding `postgres` and templates) are displayed in a table with live metrics:

| Column | Description |
|--------|-------------|
| Database Name | Name of the PostgreSQL database |
| Size | Database size from `pg_database_size()` with a relative usage bar |
| Active Connections | Number of current connections from `pg_stat_activity` |
| Idle Since | Combined idle time (see [How Idle Tracking Works](#how-idle-tracking-works)) |
| Protected | Whether the database is protected from deletion |
| Actions | Delete button (disabled for protected databases) |

When multiple repositories are configured, each gets its own sub-tab.

### Filters

- **Text search:** Filter databases by name
- **With connections:** Toggle to show only databases with active connections
- **Idle since:** Dropdown to filter by idle time (> 7 days, > 14 days, > 30 days, > 60 days, Never used)

### Protection Flag

Mark databases as "protected" to prevent them from being deleted — either individually or via cleanup. Toggling protection requires the operations password. Protected databases are:

- Excluded from single and bulk delete (server returns 409 Conflict)
- Excluded from idle cleanup operations
- Visually marked with a shield icon in the UI

Protection belongs to the physical database: when several repositories point at the same PostgreSQL server (see [Repositories sharing a PostgreSQL server](#repositories-sharing-a-postgresql-server)), a database protected through one repository tab is protected in every sibling tab as well.

### Delete Databases

- **Single delete:** Drop one database (requires operations password, rejects if protected)
- **Bulk delete:** Select multiple databases via checkboxes and drop all at once (protected databases are skipped)
- **Right-click context menu:** Toggle protection or delete individual databases

All delete operations terminate active connections before dropping (`pg_terminate_backend`).

### Cleanup by Idle Time

Automatically drop databases that have been idle for more than a specified number of days. The cleanup dialog shows:

- A slider to set the minimum idle time (1-90 days)
- A live preview of which databases will be affected
- Protected databases are always skipped

### Summary Card

Displays total database count, total size across all databases, and number of protected databases.

### Database Description

Add a description to any database for identification purposes. Click the description field in the database row to edit it. Descriptions are stored in the metadata file and persist across restarts.

---

## Database Insights

Click a database name to open the insights dialog with detailed health, activity, and performance data.

### Health Overview

| Metric | Description |
|--------|-------------|
| Size | Database size from `pg_database_size()` |
| Cache Hit Ratio | Buffer cache effectiveness (`hits / (hits + reads) * 100`) |
| Active Connections | Current active sessions |
| Waiting Connections | Sessions waiting for locks |
| Long-Running Queries | Queries running longer than expected |
| Dead Tuples | Rows marked for deletion but not yet vacuumed |
| Transaction ID Age | Age of `datfrozenxid` — high values indicate vacuum needs |
| Commits / Rollbacks | Cumulative transaction counts |
| Temp Bytes / Files | Temporary file usage indicating memory pressure |

### Activity Monitoring

- **Active Sessions** (top 20): User, state, query, client address, duration, and wait type
- **Top Users by Connection Count**: Breakdown of active, idle, and total connections per user
- **Blocked Processes** (top 20): Deadlock detection showing blocking/blocked PIDs with wait duration

### Top Queries (pg_stat_statements)

Requires the `pg_stat_statements` extension. If not installed, the UI provides a one-click button to enable it (runs `CREATE EXTENSION IF NOT EXISTS pg_stat_statements`).

| Column | Description |
|--------|-------------|
| Query | Normalized query text |
| Calls | Total execution count |
| Total Time | Cumulative execution time |
| Mean Time | Average execution time per call |
| Rows | Total rows returned |
| Temp Files | Temp file I/O (indicates queries spilling to disk) |

### Temp File Queries

A dedicated view showing queries that generate temporary files, sorted by temp file size. These queries exceed `work_mem` and write intermediate results to disk, which is significantly slower than in-memory processing.

### Table & Index Statistics

| Column | Description |
|--------|-------------|
| Table Name | Schema-qualified table name |
| Total Size | Combined data + index size |
| Data Size | Table data only |
| Index Size | All indexes on the table |
| Live / Dead Tuples | Current row estimates |
| Seq Scans | Sequential scan count |
| Index Scans | Index scan count |
| IDX Usage | `idx_scan / (seq_scan + idx_scan) * 100` — low values indicate missing indexes |
| Last Vacuum/Analyze | Timestamps for manual and auto vacuum/analyze |

**Unused Indexes:** Indexes with `idx_scan = 0` (excluding primary keys and unique constraints) are listed separately with wasted disk space. See [Database Index Analysis](database-index-analysis.md) for interpretation guidance.

**Index Impact:** Per-table analysis showing unused index count, wasted space, total writes, and estimated write overhead (~2-5% per unused index).

### SQL Query Runner

When `database.query.enabled=true`, a query runner is available in the insights dialog:

- **Read-only mode** (default): Only SELECT queries are allowed
- **Write mode** (`database.query.write-enabled=true`): INSERT, UPDATE, DELETE also allowed
- **EXPLAIN / ANALYZE**: Run EXPLAIN on any query to see the execution plan
- **Pagination**: Results paginated with configurable max page size (default 500 rows)
- **Timeout**: Query execution timeout protection (default 30 seconds)
- **Row count caching**: Total row count from the first page is reused on subsequent pages

### Statistics Reset

When `database.query-stats.reset-enabled=true`, reset buttons appear in the insights dialog (all require operations password):

- **Reset Query Stats** (Top Queries tab): Calls `pg_stat_statements_reset()` scoped to the current database
- **Reset Table Stats** (Tables tab): Calls `pg_stat_reset()` for the current database
- **Reset Single Table Stats** (per-row button): Calls `pg_stat_reset_single_table_counters()` for one table

All resets are scoped to the current database — other databases on the same server are not affected. The `statsResetAt` date shown in the UI indicates when the counters started accumulating.

### HTML Reports

Generate downloadable self-contained HTML reports from the insights dialog. Reports include:

- Health metrics (size, cache hit ratio, connections, dead tuples)
- Activity (sessions, blocked processes, top queries, users)
- Table statistics (sizes, vacuum status, index usage)
- Temp file queries (memory pressure indicators)
- Server health (PostgreSQL version, uptime, connection limits)

---

## How Idle Tracking Works

The "Idle Since" value comes from **two sources combined**:

### 1. PostgreSQL Stats (real-time)

The backend queries `pg_stat_activity` for each database and takes the most recent timestamp from `state_change`, `query_start`, and `xact_start`, restricted to client-backend sessions (`backend_type = 'client backend'`, so autovacuum and other internal processes don't masquerade as activity). This captures SQL activity from **any client** — not just this application.

**Limitation:** `pg_stat_activity` only reports the snapshot of **currently open connections**. Once a connection closes, its timestamps disappear from the view — that's why the persistent tracking and background poller below exist.

**Permission requirement:** The configured PG role must be a superuser OR a member of the built-in `pg_read_all_stats` role. Without that, PostgreSQL returns `NULL` for `state_change`/`query_start`/`xact_start` on sessions owned by other users, and the poller can't observe their activity. The application logs a loud WARN at startup if the role is missing this privilege, including the exact `GRANT pg_read_all_stats TO <user>;` statement to run.

### 2. App-Level Tracking (persistent)

A JSON file (`data/managed-databases.json`) stores an `appLastUsedAt` timestamp per database. The same `ManagedDatabaseUsageTracker` helper is invoked by every code path that touches a managed database, so the value is updated when:

- A **container is started** using the database (the database name is also persisted to the container as a `docker-web-handler.database-name` label so the upgrade flow can rediscover it later)
- A **dump is restored** into the database
- A **snapshot is taken** from the database
- A **standalone migration** is run successfully
- A **container is upgraded** (with or without an accompanying migration)

This persists across restarts, so even after all connections close, the application remembers when a database was last touched.

### 3. Background Activity Poller (persistent, all clients)

A `DatabaseActivityPoller` runs once every `database.activity.poll.interval-seconds` (default 60s) per configured repository. Each cycle:

1. Issues one `pg_stat_activity` query per repository (filtered to client backends).
2. Calls `bulkMarkUsed` on the managed-database repository, which does one read + one mutate + one atomic JSON file rewrite under a single write lock, only when something actually changed.
3. Skips updates whose proposed timestamp would regress an existing newer value.

Net effect: even databases used **only by external clients** (psql, IDE, other applications, app servers connecting directly) get their `appLastUsedAt` persisted before sessions disconnect, so the "Idle Since" column keeps working long after they close.

Performance is shaped for multi-user hosts: zero impact on user-facing reads (no cache invalidation — the existing 15s cache TTL handles freshness), single-threaded scheduler, per-repository isolation so one bad PG can't break the cycle, and the Docker/SQL I/O runs outside the JSON file's write lock.

### Combined Result

The backend computes: `effectiveLastUsedAt = max(pgLastActivity, appLastUsedAt)` — whichever is more recent wins.

- If both are null **and** at least one container is currently attached to the database, the UI shows **"In use by container"** (purple chip with a container icon; the same purple marks any database with an attached container, so it is never confused with the blue "7 to 30 days" age color) — a running container by itself proves the database is in use right now.
- If both are null **and** there are no attached containers, the database shows **"Never used"**.
- "Never used" databases are always considered eligible for idle cleanup.

### Data Refresh

The frontend fetches live data from PostgreSQL **on demand**:

- When the Databases tab is opened.
- Every 30 seconds while the tab remains open.

The backend caches the result for `database.managed.cache.ttl-seconds` (default 30s) per repository — all users share the same cache, so PostgreSQL is queried at most once per TTL period regardless of user count.

### Case sensitivity

PostgreSQL folds unquoted identifiers to lowercase (`CREATE DATABASE MyDB` actually stores `mydb`). The managed-database repository matches `(repository, name)` case-insensitively in every code path so user-typed CamelCase from container creation and PostgreSQL-canonical lowercase from the activity poller converge on a single record. The originally typed case is preserved when an entry is updated.

### Repositories sharing a PostgreSQL server

Two repositories whose `repository.pg-host.<repo>` and `repository.pg-port.<repo>` match (host compared case-insensitively, port defaulting to 5432; the PG user is ignored) list the same physical databases, so they are treated as **siblings**: there is one metadata record per database for the whole server, and it is visible and enforced through every sibling tab. This covers the protected flag, the creator and tenant used by "delete only what you created", the description, the restore stamp, and the app-level last-used time. Deleting a database through any sibling tab removes the record for all of them. Nothing needs to be configured; the grouping is derived from the connection settings.

A record keeps the repository that first wrote it. Writes through a sibling land on that stored record, and a new record is created under the acting repository only when no sibling holds one. Sibling membership also counts repositories that still hold records and keep their `pg-host`, even after they leave `allowed.run.repositories`, so dropping a repository from the allowed list does not orphan the metadata it consolidated. Removing its `pg-host` as well, or repointing it to a different server, does: clear or re-home its metadata rows first, otherwise same-named databases on the new server inherit the old attributes (including protection, which fails safe). If several records for one database are ever found at write time (for example after the startup merge was disabled), the write folds them first, so a protection seen on read can always be cleared.

**One-time merge at startup.** Records that forked before this sharing existed (a blank `mywms-spk-qa` row next to the real `mywms-spk` row) are merged once when the application starts, after the JSON-to-PostgreSQL import and before the background timers. Rule: the record that knows its creator wins the descriptive fields; with no or several creators the oldest record wins; protection is kept if either side had it; the latest usage and earliest creation time are kept; a field the winner lacks is filled from the other record. The winner is written before the losers are removed, so an interrupted merge is simply finished on the next boot. The summary is logged as `Managed databases: merged N duplicate record(s) across sibling repositories (...)`. Set `database.managed.sibling-merge-at-startup=false` to skip the merge while investigating a deployment. Take a backup of the `managed_database` table (or `data/managed-databases.json`) before the first start with this feature.

### Configuration

| Property | Default | Purpose |
|---|---|---|
| `database.managed.cache.ttl-seconds` | `30` | Shared cache TTL for the databases-tab listing. |
| `database.activity.poll.enabled` | `true` | Toggle the background activity poller. |
| `database.activity.poll.interval-seconds` | `60` | Poller cycle interval. Lower values surface activity faster but increase PG and file I/O proportionally. |
| `database.activity.poll.initial-delay-seconds` | `30` | Delay before the first poll cycle after startup. |

---

## API Endpoints

### Check if Enabled

```
GET /api/database/managed/enabled
```

**Response:** `true` or `false`

### List Repositories

```
GET /api/database/managed/repositories
```

**Response:** Array of repository names with PG configuration. Repositories on the same PostgreSQL server appear separately but list the same databases with the same metadata.

### List Databases

```
GET /api/database/managed/list/{repository}
```

**Response:** Array of `ManagedDatabaseInfo` objects:

```json
[
  {
    "name": "myapp_db",
    "repository": "myapp",
    "sizeBytes": 1073741824,
    "activeConnections": 3,
    "pgLastActivity": "2026-04-17T10:30:00Z",
    "appLastUsedAt": "2026-04-15T08:00:00Z",
    "effectiveLastUsedAt": "2026-04-17T10:30:00Z",
    "protectedFlag": false,
    "createdAt": "2026-04-10T12:00:00Z"
  }
]
```

### Delete Database

```
DELETE /api/database/managed/{repository}/{databaseName}
X-Dump-Password: operations-password
```

Returns 409 if the database is protected.

### Bulk Delete

```
DELETE /api/database/managed/{repository}/bulk
X-Dump-Password: operations-password
Content-Type: application/json

["db_name_1", "db_name_2"]
```

**Response:**

```json
{ "success": true, "deleted": 2, "skipped": 1 }
```

Protected databases and invalid names are skipped (counted in `skipped`).

### Toggle Protected

```
PUT /api/database/managed/{repository}/{databaseName}/protected
X-Dump-Password: operations-password
```

**Response:**

```json
{ "success": true, "protected": true }
```

### Cleanup Idle Databases

```
POST /api/database/managed/{repository}/cleanup-idle
Content-Type: application/json

{ "password": "operations-password", "minDays": 30 }
```

**Response:**

```json
{ "success": true, "deleted": 5 }
```

### Update Description

```
PUT /api/database/managed/{repository}/{databaseName}/description
Content-Type: application/json

{ "description": "Main application database" }
```

### Database Insights Endpoints

```
GET /api/database/managed/activity/{repository}/{databaseName}    - Activity details (sessions, users, blocked)
GET /api/database/managed/health/{repository}/{databaseName}      - Health metrics
GET /api/database/managed/health/{repository}                     - Server-wide health
GET /api/database/managed/tables/{repository}/{databaseName}      - Table & index statistics
GET /api/database/managed/queries/{repository}/{databaseName}/{tableName}  - Top queries for table
GET /api/database/managed/temp-queries/{repository}/{databaseName} - Temp file queries
GET /api/database/managed/details/{repository}/{databaseName}     - Detailed database info
GET /api/database/managed/{repository}/{databaseName}/report      - Download HTML insights report
```

### pg_stat_statements & Stats Reset

```
POST /api/database/managed/{repository}/{databaseName}/enable-pgss  - Enable pg_stat_statements extension
POST /api/database/managed/{repository}/{databaseName}/reset-query-stats  - Reset query statistics
POST /api/database/managed/{repository}/{databaseName}/reset-table-stats  - Reset all table stats
POST /api/database/managed/{repository}/{databaseName}/reset-table-stats/{schemaName}/{tableName}  - Reset single table
```

All reset endpoints require the operations password via `X-Dump-Password` header.

### Query Runner Endpoints

```
POST /api/database/managed/{repository}/{databaseName}/query    - Execute SQL query
POST /api/database/managed/{repository}/{databaseName}/explain  - Run EXPLAIN on query
```

---

## Configuration

| Property | Description | Default |
|----------|-------------|---------|
| `database.managed.enabled` | Enable the Managed Databases tab | `false` |
| `database.managed.metadata.file` | JSON file for per-database metadata (protected flags, app-level tracking) | `data/managed-databases.json` |
| `database.managed.cache.ttl-seconds` | Cache TTL for database queries (shared by all users) | `30` |
| `database.managed.sibling-merge-at-startup` | Merge metadata records that forked across repositories on the same PostgreSQL server, once per start | `true` |
| `database.query.enabled` | Enable SQL query runner in insights dialog | `false` |
| `database.query.write-enabled` | Allow write queries (INSERT/UPDATE/DELETE) | `false` |
| `database.query.timeout-seconds` | Query execution timeout (runtime-editable) | `30` |
| `database.query.max-page-size` | Maximum rows per result page (runtime-editable) | `500` |
| `database.query.cache-total-rows` | Reuse row count from first page on subsequent pages | `true` |
| `database.query-stats.reset-enabled` | Enable statistics reset buttons in insights | `false` |

The feature also requires per-repository PostgreSQL connection settings:

| Property | Description | Default |
|----------|-------------|---------|
| `repository.pg-host.<repo>` | PostgreSQL host | (required) |
| `repository.pg-port.<repo>` | PostgreSQL port | `5432` |
| `repository.pg-user.<repo>` | PostgreSQL user | `postgres` |
| `repository.pg-password.<repo>` | PostgreSQL password | (empty) |

Environment variable overrides: `DATABASE_MANAGED_ENABLED`, `DATABASE_MANAGED_METADATA_FILE`, `DATABASE_MANAGED_CACHE_TTL_SECONDS`, `DATABASE_QUERY_ENABLED`, `DATABASE_QUERY_STATS_RESET_ENABLED`.

---

## UI

The Managed Databases tab is accessible on the Database page alongside the Dumps and Snapshots tabs (only visible when `database.managed.enabled=true`). It provides:

- **Repository sub-tabs** for each configured PostgreSQL connection
- A **summary card** with total count, total size, and protected count
- **Filter controls:** text search, connections toggle, idle-since dropdown
- A **sortable, paginated table** with live metrics
- **Right-click context menu** for quick actions
- **Bulk selection** with checkboxes for mass delete
- **Cleanup dialog** with idle time slider and live preview of affected databases
- **Password-gated operations** for all destructive actions
