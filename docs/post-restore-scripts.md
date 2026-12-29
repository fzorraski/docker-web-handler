# Post-Restore Scripts

## Overview

Post-restore scripts are SQL files that run automatically after a database dump or snapshot is restored. They allow you to apply environment-specific fixes, reset passwords, update URLs, disable integrations, or perform any other adjustments needed for the restored database to work in a development environment.

Scripts are organized into two categories: **mandatory** (always run) and **optional** (user-selectable).

---

## Script Types

### Mandatory Scripts

Stored in `<post-restore-scripts.dir>/<repo>/mandatory` (default `data/scripts/<repo>/mandatory`). These scripts run automatically after every restore — the user cannot skip them.

Use mandatory scripts for:
- Resetting admin passwords to dev defaults
- Updating API URLs to point to dev services
- Disabling email/SMS/webhook integrations
- Granting dev-specific database permissions

### Optional Scripts

Stored in `<post-restore-scripts.dir>/<repo>/optional` (default `data/scripts/<repo>/optional`). These scripts are presented to the user as checkboxes during the restore flow — the user selects which ones to run.

Use optional scripts for:
- Inserting test data
- Enabling debug features
- Running specific data transformations
- Applying feature-specific configuration

---

## Execution Order

```
Restore Dump/Snapshot
    → Scripts: every mandatory one plus the selected optional ones, as a single list
    → Migration (if configured)
```

The list is ordered by the number at the start of the filename (`01-`, `02-`,
...), then by filename; files without a leading number run last. Mandatory and
optional scripts are sorted **together**, so `03-optional.sql` runs before
`04-mandatory.sql`. A number too long to be an order (such as a timestamp)
counts as no number. When both directories hold a file with the same name, the
mandatory file is the one that runs.

Scripts are executed via `psql -v ON_ERROR_STOP=1 -f` against the target
database: the first SQL error ends the script with exit code 3, and psql's
`-f` mode does not run a transaction of its own. Wrap a script in
`BEGIN; ... COMMIT;` when it must apply atomically; on an error the open
transaction is rolled back when psql exits. Statements that cannot run inside
a transaction block (`VACUUM`, `CREATE INDEX CONCURRENTLY`) work as long as the
script does not wrap them.

---

## Failure Handling

A failing **mandatory** script always aborts the restore: no further script or
migration runs, and the target database is dropped (see below). Mandatory
scripts exist to strip production configuration out of the restored data, so
"always run" means "must succeed".

For **optional** scripts the behavior is controlled by `post-restore-scripts.on-failure`:

| Value | Behavior |
|-------|----------|
| `stop` | Abort the entire restore operation. No further scripts or migration will run. |
| `continue` | Log the error and continue with the next script. |

The value is validated at startup (case and surrounding whitespace are
ignored). Any other value makes the application refuse to start, because an
unrecognized setting used to let a failed script pass as success.

### What failed, not only the exit code

The failure event and the audit `reason` carry the PostgreSQL error lines the
script printed (the first five, plus a count), e.g.
`Script '02-master-ip-and-port-cleaner.sql' failed with exit code 3. PostgreSQL reported 1 error(s): psql:/scripts/mandatory/02-master-ip-and-port-cleaner.sql:4: ERROR:  relation "master_config" does not exist`.
The same line is written to the server log at `ERROR` level. A script is a
failure when psql exits non-zero **or** when any `ERROR:` / `FATAL:` /
`PANIC:` line was printed, whatever the exit code, so an SQL error can never
pass as success. The restore command itself (`psql` / `pg_restore`) gets the
same error detail in its failure message.

### No database is left behind

Once the dump has landed in the target database, the data it holds is a raw
copy of the source: integrations, endpoints, credentials and licenses are still
the production ones until the mandatory scripts sanitize them. A restore that
stops before that point (a failing script, a restore error, a cancellation)
therefore **drops the target database**, whether it was created by that run or
was an existing database being overwritten (its previous contents were already
destroyed by the restore). This keeps unsanitized copies out of the
"existing database" list, where no script ever runs.

If the drop itself fails, an `ERROR` event and a server log line flag the
database as containing **UNSANITIZED** data so it can be removed by hand.

Every outcome is written to the audit trail:

| Action | When | Detail |
|--------|------|--------|
| `DATABASE_RESTORE` | Restore, scripts and migration all completed | `source=<dump>` |
| `DATABASE_RESTORE_FAILED` | Any step failed | `source=…; repository=…; database=dropped|drop-failed|untouched; reason=<last error>` |
| `DATABASE_RESTORE_CANCELLED` | The user cancelled | same as above |

`database=untouched` means the failure happened before anything was written
(for example while decompressing the dump), so nothing was dropped.
`database=kept` means the scripts had already completed and only the optional
migration failed: the data is sanitized, so the database stays for a retry.

---

## API Endpoints

### Get Post-Restore Scripts

```
GET /api/database/dumps/post-restore-scripts?repository=myapp
```

**Response:**

```json
{
  "enabled": true,
  "mandatory": [
    "01-reset-passwords.sql",
    "02-update-urls.sql"
  ],
  "optional": [
    "insert-test-data.sql",
    "enable-debug-logging.sql",
    "setup-feature-flags.sql"
  ],
  "onFailure": "stop"
}
```

---

## Configuration

| Property | Description | Default |
|----------|-------------|---------|
| `post-restore-scripts.enabled` | Enable post-restore scripts | false |
| `post-restore-scripts.on-failure` | Behavior when an **optional** script fails: `stop` or `continue`; mandatory failures always stop (runtime-editable) | `stop` |
| `post-restore-scripts.dir` | Base directory; each repository uses `<dir>/<repo>/mandatory` and `<dir>/<repo>/optional` | `data/scripts` |
| `repository.post-restore-mandatory-dir.<repo>` | Optional override of the mandatory directory of one repository | `<dir>/<repo>/mandatory` |
| `repository.post-restore-optional-dir.<repo>` | Optional override of the optional directory of one repository | `<dir>/<repo>/optional` |

No per-repository setting is needed: the folders follow the convention and are
created when the first script is saved from the UI. To make several repositories
run the same scripts, link them in the UI (see *Sharing scripts between
repositories*) rather than pointing their overrides at the same folder.

### Example Configuration

```properties
post-restore-scripts.enabled=true
post-restore-scripts.on-failure=continue

# scripts of "myapp" are read from data/scripts/myapp/{mandatory,optional}
```

---

## Managing Scripts from the UI

Scripts can be maintained from **Database → Scripts** instead of editing the
data volume by hand. The tab lists the mandatory and optional scripts of the
selected repository and offers:

- **New script** — type a filename and the SQL.
- **Upload .sql** — pick a file; its text opens in the editor for review before
  saving. A file named like an existing script replaces that script's content.
- **Edit** — change the SQL of an existing script.
- **Rename or move** — change the filename (and with it the execution order) or
  switch the script between mandatory and optional.
- **Delete**.

A change applies to the next restore of the repository. Files are replaced
atomically, so a restore running at that moment gets either the old script or
the new one, never part of it.

### Sharing scripts between repositories

A repository either has its own scripts or **uses the scripts of another
repository** (for example `myapp-qa` uses those of `myapp`). Choose *Use scripts
of another repository* on the tab; *Use own scripts* undoes it.

- A linked repository runs exactly the scripts of its source, mandatory and
  optional. They are shown read-only there and edited in the source repository.
- Its own files stay on disk and are used again if the link is removed.
- Links are one level deep: a linked repository, or one that others are linked
  to, cannot be linked again.
- Linking needs access to both repositories. From then on, whoever may edit the
  source's scripts decides what runs on the linked repository's restores. For
  that reason two repositories that are not used by exactly the same tenants
  can only be linked by an administrator with access to all tenants
  (`TENANTS_VIEW_ALL`). The linked repository's admins see the source's name and
  scripts, and can always go back to their own scripts.
- A restore keeps the scripts it listed when it started, even if the link is
  changed while it runs.
- Links are stored in `<post-restore-scripts.dir>/.links.json`. If that file
  cannot be read, or a link points at a repository that has no script folder
  any more, restores fail instead of running without scripts. A file replaced
  on disk (for example from a backup) is picked up without a restart.
- Audited as `POST_RESTORE_SCRIPT_LINK` and `POST_RESTORE_SCRIPT_UNLINK`.

The tab warns when a repository has no mandatory scripts, since its restores
would keep the production configuration of the restored data.

**Moving from shared directory overrides to links:** where two repositories
have `repository.post-restore-*-dir` pointing at the same folder, link the
second repository to the first in the UI *before* removing its override.
Removing the override first leaves it with an empty folder of its own.

### Access

- The tab and its endpoints require the `POST_RESTORE_SCRIPTS_MANAGE`
  permission. The built-in **SUPER_ADMIN** and **ADMIN** roles hold it;
  **OPERATOR** and **VIEWER** do not. Grant it to other roles in
  **Admin → Roles**. A built-in role that was customized before this permission
  existed does not receive it automatically.
- RBAC must be on (`app.auth.mode=rbac`). Without RBAC every permission check
  passes, so the endpoints answer `404` and the tab is hidden.
- `post-restore-scripts.enabled` must be `true`.
- Only repositories listed in `allowed.run.repositories` that have a PostgreSQL
  server (`repository.pg-host.<repo>`) are offered, limited to the caller's
  tenant entitlements.

### Rules

- Filenames: letters, digits, `.`, `-` and `_`, starting with a letter or digit
  and ending in lower-case `.sql` (restores only discover `*.sql`).
- Content: UTF-8 text, at most 1 MB. An existing file that is larger, not
  UTF-8 or a symbolic link is listed and still runs, but cannot be opened in
  the editor. An uploaded file in another encoding is refused, not converted.
- Two people editing the same script: the second save is refused with
  `409 STALE_EDIT` rather than overwriting the first.
- When several repositories read the same directories (linked, or through
  directory overrides), the tab names them: a change is shared by all of them. If one of those repositories
  shares them through a directory override and is outside the caller's
  tenants, the scripts are read-only for that caller (`403`) and the other
  repository is not named.
- Every change is audited: `POST_RESTORE_SCRIPT_CREATE`, `_UPDATE`, `_DELETE`
  and `_MOVE`, with the target `<repository>/<mandatory|optional>/<filename>`.

### Management Endpoints

All under `/api/database/post-restore-scripts`; `{type}` is `mandatory` or
`optional`.

| Method | Path | Body | Purpose |
|--------|------|------|---------|
| `GET` | `/repositories` | — | `{enabled, repositories}` |
| `GET` | `?repository=` | — | `{mandatory, optional, sharedWith, writable, usesScriptsOf, linkCandidates}` |
| `PUT` | `/link?repository=` | `{source}` | Use the scripts of `source` |
| `DELETE` | `/link?repository=` | — | Use own scripts again |
| `GET` | `/{type}/{filename}?repository=` | — | `{filename, mandatory, content, fileSize, lastModified}` |
| `POST` | `/{type}?repository=` | `{filename, content}` | Create (`409` if it exists) |
| `PUT` | `/{type}/{filename}?repository=` | `{content, lastModified}` | Update (`409 STALE_EDIT` if it changed) |
| `DELETE` | `/{type}/{filename}?repository=` | — | Delete |
| `POST` | `/{type}/{filename}/move?repository=` | `{type, filename}` | Rename and/or move (`409` if the target exists) |

---

## UI

When restoring a dump (either standalone or during container creation):

1. If post-restore scripts are enabled and the selected repository has scripts configured, a **Scripts** section appears
2. Mandatory scripts are listed with a lock icon — they will always run
3. Optional scripts are listed as checkboxes — select the ones you want to run
4. During execution, the progress log shows each script being executed and its output
