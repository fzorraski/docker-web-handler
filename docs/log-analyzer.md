# Log Analyzer

## Overview

The Log Analyzer allows you to upload log files or analyze container logs directly from the browser. It parses log lines, pairs API request/response calls with timing data, tracks job executions, detects repeated failures, provides anomaly detection with correlation analysis, multi-signal system health monitoring, performance insights, orphan request tracking, user-defined custom field extraction, HTML report generation, and endpoint stats comparison — all without modifying application code.

The feature is disabled by default. Enable it with:

```properties
log.analyzer.enabled=true
```

---

## Features

### Upload & Analyze Log Files

Upload plain-text log files for offline analysis through a tabbed configuration dialog. Any filename is accepted (`server.log`, `server.log.2026-05-11`, `catalina.out`, a file with no extension); what is checked is the content. A file whose first 8 KB carry a gzip/zip/bzip2/xz/zstd/7z signature or a NUL byte (binary or UTF-16 content) is refused, in the browser before the upload and again on the server, so compressed logs must be extracted first:

- **Tabbed dialog:** Upload tab (file selection + preset + threshold), Analyses tab (enable/disable features), Advanced tab (regex overrides + custom fields)
- **File selection:** Select or drag-and-drop a file; the dialog shows the selected file with size and an optional label field
- **Label:** Optional name (max 50 chars) for the analysis — shown in the analysis card tooltip and reports
- **Preset selection:** Choose a parsing preset (WildFly, Quarkus, Spring Boot, Nginx, Custom)
- **Analysis options:** Toggle individual analysis features (API calls, jobs, failures, critical issues, NPE, exceptions, custom fields) with cost indicators
- **Custom regex:** Override any regex field per upload via the Advanced tab
- **Large file support:** Up to 500 MB per file (configurable)
- **Auto-eviction:** Analyses are automatically removed after 2 hours (configurable)
- **Drag-and-drop:** Drop files on the main page to open the dialog with the file pre-loaded, or drop inside the dialog

### Analyze Container Logs

Click the **Deep Analysis** button in the Container Logs Dialog footer to navigate to the Log Analyzer with the upload dialog pre-configured:

- Opens the tabbed dialog with the container source pre-selected
- User can choose a preset, adjust the slow threshold, and configure analysis options before starting
- Takes a snapshot of the logs (does not follow the live stream)
- Strips ANSI color/formatting codes automatically
- Configurable line count via `log.analyzer.container-tail` (default: 100,000)

### API Call Pairing

The analyzer detects API request/response pairs from log messages and computes response times:

- **With correlation ID:** `CustomerOrderResource/update 73938 Request = ...` pairs with `CustomerOrderResource/update 73938 Response = ...` by matching `(thread, endpoint, correlationId)`
- **Without correlation ID:** `OrderWS/getOrders Request = ...` pairs by thread using a FIFO queue — the first unmatched Request pairs with the next Response for that endpoint on the same thread
- **Noise before the endpoint (WildFly preset):** a `System.out.print` without a line break can glue text in front of the call, e.g. `V26384 2.0000; OrderWS/verifyUnitLoad Response = "1"` or `-----OrderWS/verifyUnitLoad Request = ...`. The WildFly API call regex skips such a prefix (as long as it has no `{`, `"` or `=`, so an endpoint quoted inside a payload is never taken for a call), and these lines still pair.
- **Requests that never log a Response (WildFly preset):** a WildFly worker thread serves one request at a time, so when the same endpoint starts again on a thread, the call still open on it is reported as an orphan request (it usually ended in an exception) instead of pairing with a later, unrelated Response. Controlled by `log.analyzer.preset.wildfly.request-per-thread` (default `true`), also editable at runtime in the admin **Settings** tab; it is not applied when an upload replaces the log line or API call regex, and never across different files.
- **Single-line mode:** For log formats where each line is a complete request (e.g., Nginx access logs), the parser detects that the API call regex has no `direction` group and creates one `ApiCallPair` per matching line. Duration is extracted from the line if an optional `duration` named group is present (in seconds, converted to milliseconds). This mode produces no orphan requests since every line is self-contained.
- **Slow call detection:** Calls at or above the slow threshold (default 1000ms) are highlighted in red
- **Content search:** Search across all request/response payloads to find specific values (order numbers, user names, etc.)
- **Sortable headers:** Click column headers (Endpoint, Thread, Request Time, Duration) to sort with direction toggle

### Endpoint Statistics

Per-endpoint aggregates with sortable columns:

| Metric | Description |
|--------|-------------|
| Count | Total number of paired calls |
| Avg | Average response time |
| Min / Max | Fastest and slowest calls |
| P50 | Median response time: what a typical call takes, unaffected by a few very slow ones |
| P95 | 95th percentile response time |
| Slow | Number of calls exceeding the slow threshold, with its rate. Plain text below 1 %, an amber chip up to 10 %, a red chip above |
| No response | Requests of the endpoint with no response in the log (orphan requests), with the rate over calls plus those requests; the tooltip says how many ended in HTTP 500. Shown only when the log has any |
| Total time | Count × average: the time spent in the endpoint over the whole log, with its share of the time spent in all endpoints |

Features:
- **Summary cards** showing total calls, weighted average, total time, and total slow count
- **Health border** — color-coded left border per endpoint (green/yellow/orange/red)
- **Total time and share** — sorting by it shows where the server's time goes: an endpoint that is fast but called often can cost more than a slow one
- **Sort indicators** — `TableSortLabel` arrows on all columns
- **Export Stats** — download endpoint stats as JSON for comparison (icon in table header)

### Job Tracking

Detects job lifecycle events (start/end) using configurable regex patterns. The WildFly preset detects Quartz scheduler jobs by default:

- Start: `Job [JobName] vai ser disparado pelo trigger [TriggerName]`
- End: `Job [JobName] executou em ... and reports: result`

Computes job duration and displays trigger name and result.

**Job health.** Above the execution list, the Jobs tab shows one row per job (`GET /{id}/jobs/health`), ordered by total time spent:

- **Executions / Failures:** how many runs ended, and how many of them failed (count and rate). A job whose every execution failed (two or more) is flagged **always fails**.
- **Average / Max / Total time:** duration of the finished runs.
- **Interval:** median time between two consecutive starts, so one late or skipped run does not distort it. Starts less than a second apart (several triggers firing the same job together) count as one.
- **Occupancy:** average duration as a share of that interval, i.e. how much of its own schedule the job spends running. A job that runs every 10 minutes and takes 2.5 minutes has 25 % occupancy; it is highlighted from 25 % and shown in red from 75 %.
- **Unfinished:** starts with no end in the log (see Orphan Jobs). A job that never finished a run still gets a row, with zero executions.

Click a row to filter the executions below by that job.

### Screen Metrics (Web Client)

Reads the metric lines the web client writes when a screen is opened or a search is run. Unlike an API call there is no request and response to pair: each event is **one line** that already carries its timings, in the form `<marker> {json}`:

```
08:56:56,124 INFO  [br.com.sparkag.wms2.metrics] (default task-3) WMS2_METRIC {"action":"OPEN","screen":"CustomerOrder","user":"admin","client":"System","durationMs":1332,"status":"OK","open":{"source":"MENU","firstOpen":true,"ms":949},"grids":[{"grid":"CustomerOrder","search":"QUERY","filters":1,"total":13,"countMs":32,"pages":[{"offset":0,"limit":40,"rows":13,"ms":224}]}]}
```

The **Screen Metrics** tab (and a dashboard card) appears when the log has at least one such line. It has three views, all filterable by action and user:

- **By screen** — events, errors, average / P95 / max duration, average open time (building the screen, `open.ms`), average data time (grid count queries plus page fetches), and the average of the first open of a session versus later reopens. Slowest first; click a screen to see its events.
- **By grid** — one row per grid of a screen: search types seen, average count-query and fetch time, average / P95 / max total, and the largest row total. This is where a slow query shows up.
- **Events** — every event with screen, user, source (`MENU`, `URL`, `LINK`), duration, open and data time and status, sortable and filterable by screen and status. Expand a row to see each grid with its count query and pages; the line number jumps to the Raw Log.

**Performance Insights for screens.** Right-click a screen (in *By screen* or *Events*) and choose **View Performance Insights** to plot that screen over time. The Performance Insights tab also has an **API calls / Screens** selector whenever the log has screen events; in *Screens* mode every event is one call named after its screen, starting at the log timestamp minus the duration. The two sources are never mixed: a screen opening already contains the time of the calls behind it. From a time bucket, **View Screen Events** opens the *Events* view limited to that period (shown as a chip you can remove), slowest first. When the log has no API calls the tab starts in *Screens* mode.

Notes:

- The timestamp is when the line was written, i.e. the end of the action.
- An event counts as an error when its `status` is anything other than `OK`.
- Lines with unreadable JSON (for example a truncated line) or without a `screen` are skipped.
- Detection works with any preset, since it only looks at the parsed message (blanks before the marker are ignored). The marker is set by `log.analyzer.screen-metrics.marker` (default `WMS2_METRIC`).
- The events also feed **System Health** and **Anomaly Detection** as the signals `SCREEN_LATENCY`, `SCREEN_COUNT` and `SCREEN_ERROR`, so a period of slow or failing screens can be read next to slow queries, GC pauses, pool exhaustion and API latency.
- At most `log.analyzer.screen-metrics.max-events` events (default 15000, `0` = no limit) are kept per analysis, in log order. An admin can change the limit in the Settings tab without a restart; it applies to analyses made after the change. When a log has more, the tab shows a warning and the numbers cover only the events kept.

### Repeated Failure Detection

Groups recurring failures by entity ID and reason. The WildFly preset detects patterns like:

```
ORDEM ORDER 252730 FALHA AO INICIAR UNSUFFICIENT_AMOUNT: [0, 34603]
```

Shows occurrence count, first/last seen timestamps, time span, and paginated detail expansion.

### Performance Insights

Time-bucketed analysis of API call performance over the log timeline:

- **Endpoint selection:** Analyze all endpoints or drill into a specific one
- **Time buckets:** Auto-bucketed timeline showing request count, average response time, and P95
- **Drill-down:** Click a bucket bar to see per-endpoint breakdown for that time window; right-click to open the detail dialog
- **Sortable detail dialog:** Sort endpoints by count, avg duration, or P95 within a selected time bucket
- **Cross-tab navigation:** Jump to Performance Insights from the Endpoint Stats tab or the API Calls context menu with auto-selected endpoint/timestamp
- **Brush zoom:** Drag the brush control on duration and concurrency charts to zoom into a time range

### Anomaly Detection (Experimental)

Statistical anomaly detection across multiple signal types extracted from log patterns:

- **Signal types:** Select which signal to analyze — errors, latency, GC pauses, pool issues, deadlocks, job durations, orphan requests, and more (see [Signal Types](#signal-types) below)
- **Detection methods:**
  - **Ratio (variable baseline):** Compares each bucket to a rolling baseline window; flags buckets where the ratio exceeds the threshold
  - **Z-Score:** Compares each bucket to the global mean/standard deviation; flags buckets beyond N standard deviations
- **Metrics:** Analyze by count, P95, max, or avg
- **Bucket sizes:** 5 min, 15 min, 30 min, or 1 hour
- **Threshold:** Configurable sensitivity (1.5 to 20.0)
- **Baseline window:** Number of preceding buckets used for ratio baseline (2–50)
- **Correlation detection:** When anomalies are found, the system automatically extracts all other signal types and detects correlated anomalies — showing causal chains with severity scoring and temporal overlap across signal types
- **Visualization:** Bucket timeline chart with color-coded bars (normal, elevated, anomaly) and a list of detected anomalies with baseline comparisons
- **Synchronized charts:** Anomaly and correlation charts share the same X-axis via syncId for linked zoom/pan

### System Health (Experimental)

Multi-signal timeline showing all detected signal types on a single dual-axis chart:

- **Automatic signal discovery:** Extracts all available signals from the log and displays them together
- **Dual-axis chart:** Dominant signal on the left Y-axis, secondary signals on the right — prevents high-count signals from squashing low-count ones
- **Signal toggling:** Click signal chips to hide/show individual signals
- **Duration-aware:** Signals with meaningful duration values (API_LATENCY, SLOW_QUERY, GC_PAUSE, POOL_EXHAUSTION, JOB_DURATION, SCREEN_LATENCY) display in milliseconds when using P95/max/avg metrics
- **Metrics and bucket sizes:** Same configurable options as Anomaly Detection

### Orphan Requests

Tracks API requests that were logged but never received a matching response:

- **Dashboard card:** Shows orphan request count with warning color; also shown as a chip on the API Calls tab
- **Paginated table:** Endpoint, thread, request timestamp, and payload preview
- **Filters:** Filter by endpoint or thread
- **Expandable rows:** Click to see the full request payload
- **Cross-tab navigation:** Click the orphan chip on the API Calls tab to jump directly to this tab

### HTTP 500 Requests

Lists the requests the server answered with HTTP 500 because an exception escaped the handler. Undertow (WildFly) logs these as `UT005023: Exception handling request to <url>: <exception>` followed by the stack trace.

- **By URL:** count, first and last occurrence, and the most frequent root causes of each URL. Click a URL to filter the list.
- **Root cause:** the last `Caused by` of the stack trace (the exception itself when there is none), so `UnhandledException` wrappers do not hide what actually failed.
- **Request link:** each error is linked to the orphan request (a Request with no Response) the same thread left just before it; the **Request** column jumps to that line in the raw log. No link is made when the thread completed another call between that request and the error, or when an earlier error already took that request, since the orphan then belongs to another failure. Requires API call pairing.
- **Limit:** `log.analyzer.http-errors.max-events` (default `50000`), or the value set in the admin Settings tab; a warning is shown when the log has more.

The tab and its dashboard card appear only when the log has such errors.

### Transaction Contention

Finds transactions that failed because of contention and says which EJB component failed with it:

| Type | Detected from |
|------|---------------|
| Idle in transaction | PostgreSQL `idle-in-transaction timeout` (the session was closed while a transaction sat open) |
| Marked for rollback | `IJ031070`, `STATUS_MARKED_ROLLBACK` (work attempted on a transaction already marked for rollback) |
| Deadlock | `deadlock detected`, `Deadlock found when trying to get lock` |
| Lock timeout | `Lock wait timeout exceeded`, `canceling statement due to lock timeout`, `LockTimeoutException`, `PessimisticLockException` |
| Optimistic lock | `StaleStateException`, `StaleObjectStateException`, `OptimisticLockException`, `Batch update returned unexpected row count` |

One failure is logged several times: by Hibernate, by each EJB up the call chain (`WFLYEJB0034 ... on component X for method ...`) and again in the stack trace. Counting lines would overstate it, so records of the same type written by the same thread within one second of each other (five seconds at most in total) are folded into **one incident**, which carries every `Component.method` that failed in it. A loop that fails on every iteration is counted per iteration: a new incident starts when a component shows up a second time or when a record that names no component repeats a log message the incident already has. When a record matches several types (a `PessimisticLockException` whose `Caused by` says `deadlock detected`), the order of the table above decides, with optimistic lock last.

- **By type:** incident count per type; click a chip to filter.
- **Timeline:** incidents per window (5, 10, 30 or 60 minutes), stacked by type, with the peak window called out. Click a bar to list the incidents of that window.
- **By component:** the 50 component/type pairs with most incidents. An incident counts once for each component in its chain; incidents that name no EJB appear as "(no EJB component)".
- **By table:** when the log quotes the statement that failed (Hibernate's batch errors: `... SQL: /* update org.mywms.model.StockUnit */ update mywms_stockunit set ...`), the incident carries its table. The chips show incidents per table and filter the list, which separates, say, stock unit contention from sequence or device contention and matches the statement a database monitor reports as waiting on a row lock. Incidents whose log shows no SQL have no table.
- **Incident list:** time, type, components, table, thread, the first matching message and a link to the line.
- **Limit:** `log.analyzer.transaction-contention.max-events` (default `50000`), or the value set in the admin Settings tab; the first incidents of the log are kept.

The same patterns are available to Anomaly Detection and System Health as the signals `OPTIMISTIC_LOCK`, `TX_MARKED_ROLLBACK` and `IDLE_IN_TRANSACTION` (one signal per matching line, not per incident), and to Critical Issues as the category `CONTENTION`.

### Duplicate Request Detection

Identifies repeated identical API requests that may indicate client-side retries, stuck loops, or misconfigured load balancers:

- **Grouping:** Requests are grouped by endpoint and payload content — identical requests within a configurable time window are flagged as duplicates
- **Dashboard card:** Shows duplicate group count with a warning color when duplicates are found
- **Paginated table:** Each group shows the endpoint, payload preview, occurrence count, and time span
- **Expandable rows:** Click to see all individual occurrences with timestamps and threads
- **Filters:** Filter by endpoint or minimum occurrence count

### Custom Fields

User-defined regex extractors for domain-specific log patterns. See [Custom Fields](#custom-fields-1) section below for full documentation.

Features:
- **Search:** Text search across messages, thread, and group values
- **Thread filter:** Filter by thread
- **Sortable headers:** Sort by line, timestamp, thread, or any dynamic group column
- **Expandable rows:** Click to see full log message with card-style detail panel

### Critical Issues

Grouped critical log patterns with configurable burst detection:

- **Category and pattern filters:** Filter by issue category or specific pattern
- **Text search:** Search across messages, patterns, categories, and source files
- **Burst analysis:** Detect rapid concentrations of errors in configurable time windows
- **Truncated message tooltips:** Hover over truncated messages to see the full text

### Exception Analysis

Exception grouping by type and origin:

- **Type filter:** Filter by exception type
- **Text search:** Search across exception types, origins, classes, methods, and source files
- **Expandable stack traces:** Click to view full stack trace with copy button
- **Truncated message tooltips:** Hover over truncated NPE messages to see full text

### Raw Log Viewer

Themed log viewer matching the Container Logs Dialog styling:

- **Virtualized rendering:** Uses react-window for efficient display of thousands of lines; the viewer takes the height of the window
- **Continuous scrolling:** There are no pages. Lines load 500 at a time as you scroll, in both directions; at most 10,000 stay in memory and the farthest are dropped. The footer shows which stretch is loaded and has buttons for the first and last line; the scrollbar covers the loaded stretch, the error map covers the whole log
- **Columns:** Time, time since the previous line, level, thread, logger and source file can be shown beside the message (columns button). The time-since-previous column (`+2.3s`) turns amber from 5 seconds and red from 1 minute, so pauses stand out. The choice, and word wrap, are remembered in the browser
- **Level chips:** Click ERROR, WARN, INFO, DEBUG, TRACE to filter; several can be on at once. SEVERE and FATAL count as ERROR, WARNING as WARN; any other level the log uses (FINE, NOTICE, CRITICAL…) gets its own chip
- **Clickable dashboard levels:** Click any level chip on the dashboard to jump directly to the Raw Log filtered by that level
- **Search — filter or find:** The icon at the left of the search box switches between *filter* (only matching lines are shown) and *find* (every line stays; Enter / Shift+Enter walk through the matches and the box shows "3/128"). Matches are highlighted in both modes
- **Match case and regular expressions:** The `Aa` and `.*` toggles in the search box. Expressions use Java syntax, are limited to 500 characters and are cut off after 3 seconds. An expression that arrives in a shared link filters the lines but is not highlighted until you edit it, because the browser cannot interrupt a slow one
- **Exclude:** Comma-separated texts; lines containing any of them are hidden
- **Thread filter:** Filter by specific thread
- **Stack traces follow their line:** A level, thread or search filter keeps the stack trace of every line it keeps, since those lines have no level or thread of their own. A search also finds text inside a stack trace, and an exclude text still hides single lines of it; excluding the line itself removes its stack trace too. In an analysis of several files the lines are ordered by time, and a stack trace stays right after the line that logged it
- **Show one request:** Right-click a line → *Show this request* keeps only the lines of that API call: its thread, from the request line to the response line (the innermost call when calls nest). It needs the call to have been paired by the analysis
- **Source file:** In an analysis composed from several files, right-click → *Filter by this file*, and the file column shows where each line came from
- **Time range:** The clock button filters lines between two times, or jumps to a time without hiding anything. Lines without a timestamp (stack traces) follow the line before them
- **Context lines:** With a filter on, `±N` keeps N neighbouring lines around every match, shown dimmed
- **Line details:** Click a line to open a panel with its timestamp, level, thread, logger and the whole message (JSON inside the message is formatted; lines cut by `log.analyzer.payload-truncate-threshold` can be loaded in full or downloaded). Ctrl+click (⌘+click) opens the line in another tab of the panel, so several lines stay open; the split button beside the tabs shows up to three of them side by side; the line number in the panel scrolls the log back to that line; the compare button checks the open lines against the leftmost one, or the one named with "Use as reference": as JSON when both carry JSON (key order ignored, array order not), word by word as text otherwise; it says whether each is identical and paints what differs in red and what is equal in green; numbers too large for JavaScript (19-digit ids) are compared and shown digit by digit, not rounded; lines cut by the truncate threshold are loaded in full first; drag the panel's top edge to resize it
- **Right-click menu:** View details, show in context (clears the filters and stays on the line), bookmark, copy the line (with the columns on screen) or only its message, copy a link to the line, show its request, filter by its thread or file, and highlight / find / filter / exclude the selected text
- **Highlights:** Double-click a word, or use *Highlight selected text*, to keep it marked everywhere; up to four terms at once, each in its own colour, removed from their chips or all together with Esc
- **Saved filters:** The star button saves the current search, exclude, levels, thread and file under a name and applies it on any analysis (kept in the browser, up to 30)
- **Links and bookmarks:** *Copy link to this line* gives an address that opens the analysis on that line with the same filters, for someone who can open the analysis. Bookmarks are kept in the browser per analysis
- **Download:** The download button saves every line the filters keep as a text file — the whole selection, not only the loaded stretch
- **Keyboard:** Ctrl+F (⌘F) find, F3 / Shift+F3 next and previous match, Ctrl+G (⌘G) go to line, Esc closes the highlights, then the detail tab
- **Stack trace folding:** Lines the log pattern does not recognise (stack trace frames, the rest of a multi-line message) collapse under the line that logged them; the `▸ N` button on that line opens them, and the fold button in the toolbar turns folding off. A jump or a found match inside a fold opens it
- **Error map:** The strip at the right edge shows where errors (red) and warnings (amber) are along the whole filtered log; the frame is the stretch that is loaded, and a click goes to that part
- **Word wrap toggle:** Wrapped lines are virtualized too, so the page size is the same in both modes
- **Copy all:** Copies the loaded lines, with the columns on screen
- **Line numbers:** Shown in the left gutter; click one to bookmark the line. In an analysis of several files the numbers restart in each file, so the viewer tells lines apart by their position in the analysis (`position` in the API): bookmarks, folds, detail tabs and jumps never mix two lines that share a number. A number typed in "go to line" goes to the first line with that number
- **How to use:** The `?` button in the toolbar opens a short guide to the viewer: search and filters, moving around, line details and comparison, the right-click menu, view options and keyboard shortcuts

### Multi-File Composition

Merge multiple uploaded analyses into a single combined analysis:

1. Select 2 or more analyses using the checkboxes
2. Click the **Compose** button
3. Lines are sorted by timestamp across all files
4. API calls, jobs, and failures are re-paired on the merged timeline

### Reports

Generate downloadable self-contained HTML reports from any analysis:

- **Compact Report:** Summary cards, log level distribution, top 10 endpoints (by call count), critical issues summary, top 20 exceptions, job summary
- **Complete Report:** All compact sections plus full endpoint stats, detailed critical issues (top 10 per category), NPE analysis, all exceptions, repeated failures (top 50), orphan requests (top 50), top 100 slowest API calls, custom field summaries
- **Dark theme:** Self-contained HTML with inline CSS, matching the application's dark theme
- **Access:** Report dropdown button on the dashboard with compact/complete options

### Endpoint Stats Comparison

Compare endpoint performance between two log analyses to measure optimization impact:

- **Export:** Download endpoint stats as JSON from the Endpoint Stats tab (icon in table header)
- **Compare page:** Open **Logs → Compare Logs** in the navbar (`/compare`) to import two JSON files or load from active analyses
- **From the Log Analyzer:** tick two analysis cards and click **Compare** (shown to users with `LOGS_COMPARE`); the compare page opens with both loaded, the earlier log as side A. The address has the form `/compare?a=<id>&b=<id>` and follows what is on screen (a changed or swapped side updates it), so it can be reloaded or shared while both analyses exist
- **Swap:** the arrows between the two source cards turn the comparison around (A becomes B); each side keeps its selected day and the window stays
- **Insights cards:** Total calls, weighted average duration, total slow calls, endpoints, and slowest endpoint — with percentage differences
- **Interactive table:** Side-by-side comparison with sortable columns (calls, avg, P95, deltas, percentage change, verdict)
- **Verdict badges:** "B Faster", "B Slower", "Similar" based on ±5% threshold
- **Filter chips:** Toggle visibility of Faster, Slower, Similar, New, Removed rows
- **Endpoint filter:** Autocomplete filter to focus on specific endpoints
- **Charts:** Optional side-by-side bar charts showing avg and P95 duration for top 15 endpoints
- **Downloadable report:** HTML comparison report with insights table and verdict badges — reflects current filters
- **Access:** **Logs → Compare Logs** in the navbar (`/compare`); the two log pages share the **Logs** menu, and a user who can only open the analyzer sees a plain **Log Analyzer** entry. With RBAC it needs `LOGS_VIEW` and `LOGS_COMPARE`, both, for the page and for the two endpoints only it uses (`time-profile` and `compare-stats`). Built-in roles have both. On the first start of a release that knows `LOGS_COMPARE`, every stored role that holds `LOGS_VIEW` (custom roles and edited built-in roles included) receives it once, so nobody loses the page by upgrading; it can be taken away afterwards in the role editor and is not handed back. Only when all four built-in roles were edited is nothing granted automatically

#### Comparing by time of day

Two more tabs on the compare page answer "when" and "what changed in how the system is used". They need the individual calls, so both sides must be loaded from an active analysis; an imported JSON file only carries totals.

- **Timeline tab:** both sides are folded onto the clock and lined up bucket by bucket (13:00 of one day next to 13:00 of the other), with 5 min, 15 min, 30 min or 1 h buckets. Two charts (requests per bucket; average, P50 or P95 response time per bucket, where P50 is the median, the value half of the calls stayed under, which a few very slow calls do not move) and a table with calls, average and P95 per side. The difference in calls is shown as an absolute number and a percentage, for example `+120 (+35.0%)`; the Usage mix has the same column.
  - **Load:** "B more load" / "B less load" when B's calls differ from A's by more than 10%, otherwise "Same load".
  - **Speed:** "B Slower" / "B Faster" when the average differs by more than 5%.
  - **Slower without more load:** B is slower in a bucket where it did not receive more requests, so volume does not explain the slowdown. These buckets are counted above the table; click the count to list only them, and again to list all. A bucket is only flagged when both sides have at least 5 calls in it.
  - Click a row to open the Usage mix for that bucket.
- **Usage mix tab:** for each endpoint, its share of all calls on each side and the change in percentage points, plus average duration per side. Shares are compared instead of raw counts, so a busier day does not make every endpoint look "more used". An endpoint is "More used in B" / "Less used in B" when its share moves by at least 1 point; "New in B" / "Gone in B" when only one side called it. The **Window** selector restricts the mix to a part of the day (for example 13:00 to 15:00); see *Window* below. The **Endpoint** list narrows the tab to one endpoint. The two over-the-day charts (requests and average response time per bucket) follow that choice, so they show when the endpoint was called more on each side; the window is shaded on them. With one endpoint selected the charts show the average only, because P50 and P95 are kept per bucket and not per endpoint. The ranking chart below them shows one view at a time, chosen with the **Share / Number of calls** switch in its header: **Share** (the default) plots the 12 endpoints whose share moved most; **Number of calls** ranks them by the difference in calls (B − A), where a bar to the right, in the colour of B, means more calls in B and one to the left, in the colour of A, more calls in A. Both follow the window and the endpoint choice.
- **Findings panel:** above both tabs, the comparison stated as sentences, for the whole day or the selected window. Click its title to collapse or expand it; the choice is remembered in the browser. Collapsed, it keeps one line with the change in calls and in speed. Expanded, it names the file behind A and B:
  - how many more or fewer calls B handled, and whether B is slower or faster overall;
  - where a speed difference comes from: the part caused by endpoints responding at a different speed, and the part caused by a different mix of endpoints (B's mix priced at A's per-endpoint averages). An endpoint only B calls counts as mix;
  - slow calls on each side, and the busiest time bucket of each side;
  - how many buckets are slower without more load and which is the worst, or the biggest slowdown when more load does accompany it;
  - the three endpoints that add the most time in B and the three that save the most, ranked by total time (calls in B × change in average) and not by percentage, so a rarely called endpoint does not outrank a busy one;
  - the three endpoints used more and the three used less.
  Speed findings ignore buckets and endpoints with fewer than 5 calls on either side.
- **Window:** on both tabs, **From** and **To** pick a period of the day in bucket steps; From is included and To is not. Dragging across either over-the-day chart (also in full screen) sets the same window; a plain click on a chart selects nothing. It applies to both sides. With no window the selectors show how far the data goes and a "Whole day" chip is displayed; with a window the chip shows the period and its length (`13:00 – 15:00 · 2 h`) and **Clear window** removes it. The findings and the tables cover only the window; the charts keep the whole day and shade it; the Timeline table lists only the buckets inside it. Changing the bucket width keeps the window, widened outwards to the new boundaries. Replacing a source or switching between API calls and Screens clears the window, with a notice. The Endpoints tab is not affected.
- **Days:** when a side's log covers more than one day, a day selector appears for that side. Without a day selected, the side is shown as its average day (calls and slow calls divided by the number of days), so several days of traffic do not read as several times the load; P95 is still that of all the days. The calls columns are then headed "calls / day" and the findings panel says which side is averaged; the 5-call minimum is checked against the calls really observed, not the average. Loading the same analysis on both sides and picking a different day on each compares two days of one log.
- **Screens:** when a loaded analysis has screen metrics, an **API calls / Screens** switch appears beside the tabs and applies to all three. With **Screens** the first tab compares the totals per screen (calls, average, P95; nothing counts as slow; events without a timestamp are counted here, while the time tabs leave them out and say how many) and its report covers the screens, and the time tabs run the same comparison on the web-client screen events: each screen takes the place of an endpoint, the load is the number of events and the speed is their duration. Switching clears the day and the window. Screen events have no slow-call flag, so that finding is not shown.
- **Charts:** each over-the-day chart has a full-screen button in its top right corner; Esc or the same button closes it. The response-time chart has a **Cut peaks** switch, off by default, that ends the scale below extreme peaks so the rest of the day stays readable; a cut peak is drawn on the top line (hover it for the real value). The switch only appears when there is such a peak. When the two sides share no time of day (for example a morning log against an afternoon log), a warning says so, because no bucket can then be compared.
- **Left out:** calls without a request timestamp. P95 is shown per bucket only, because it cannot be combined across a window.
- **API:** `GET /api/logs/analyzer/{id}/time-profile?bucketMinutes=15&from=&to=&source=` returns one side's profile; `GET /api/logs/analyzer/{id}/api-stats/export?source=screens` returns the per-screen totals in the stats-export shape (`source=screens` for the screen metrics; `bucketMinutes`: 5, 10, 15, 30 or 60; `from` inclusive and `to` exclusive, ISO local date-time). The 150 most-called endpoints keep their own name; any others are grouped into one `(other endpoints)` slice per bucket and counted in `foldedEndpoints`, which the Usage mix tab mentions. Because each side picks its own 150, the page moves an endpoint named on one side only into that group when the other side grouped anything, so it is not reported as new or gone; the group itself is never named in a finding.

---

## Presets

Each preset defines regex patterns for parsing a specific log format. All patterns use **Java named groups** (`(?<groupName>...)`).

### Available Presets

| Preset | Log Format | Example Line |
|--------|-----------|--------------|
| **WildFly** | `TIMESTAMP LEVEL [logger] (thread) message` | `2026-03-30 07:31:13,938 INFO [stdout] (default task-1) ...` |
| **Quarkus** | Same as WildFly | `2026-03-30 07:31:13,938 INFO [io.quarkus] (main) ...` |
| **Spring Boot** | `TIMESTAMP LEVEL PID --- [thread] logger : message` | `2026-03-30T07:31:13.938-03:00 INFO 12345 --- [main] c.e.App : ...` |
| **Nginx** | Combined / cache_log access log format | `10.0.0.1 - [03/May/2026:10:15:30 +0000] "GET /api/users HTTP/1.1" 200 1234 ...` |
| **Custom** | All fields blank — user fills everything | — |

### Required Named Groups

| Regex Field | Required Groups | Optional Groups |
|-------------|----------------|-----------------|
| Log line | `timestamp`, `level`, `logger`, `thread`, `message` | — |
| API call (paired) | `endpoint`, `direction` (Request\|Response), `payload` | `correlationId` |
| API call (single-line) | `endpoint` | `duration` (in seconds) |
| Job start | `jobName` | `trigger` |
| Job end | `jobName` | `result` |
| Failure | `entityId` | `reason` |

**Note:** The parser auto-detects single-line mode when the API call regex has no `direction` group. In single-line mode, each matching log line produces one complete API call pair. The Nginx preset uses this mode.

### Customizing Presets

Override any preset field via `application.properties`:

```properties
# Override the WildFly API call regex
log.analyzer.preset.wildfly.api-call-regex=^(?<endpoint>\\w+/\\w+)\\s+(?<direction>Request|Response)\\s+=\\s+(?<payload>.*)$
```

Or via environment variables:

```bash
LOG_ANALYZER_PRESET_WILDFLY_API_CALL_REGEX="^(?<endpoint>\\w+/\\w+)..."
```

### Nginx Preset Details

The Nginx preset handles both **combined** and **cache_log** (labeled) access log formats:

- **Combined:** `$remote_addr - $remote_user [$time_local] "$request" $status $body_bytes_sent "$http_referer" "$http_user_agent"`
- **Cache log:** `$remote_addr - [$time_local] "$request" $status $body_bytes_sent cache=$upstream_cache_status rt=$request_time ...`

**Field mapping:**

| Nginx Field | Mapped To | Description |
|-------------|-----------|-------------|
| `$remote_addr` | `thread` | Client IP address — enables per-client analysis |
| `$time_local` | `timestamp` | Request timestamp |
| `$request` (method + path) | `logger` / `endpoint` | HTTP method and path (query params stripped) |
| `$status` | `level` | HTTP status code — treated as log level for filtering |
| Full log line after timestamp | `message` | Complete message for search and custom fields |

**Single-line API call pairing:** Since each Nginx log line contains the complete request with response status and duration, the parser uses single-line mode. If `rt=` (request time) is present, it is extracted as the duration in seconds and converted to milliseconds.

**Pre-configured custom fields:** The Nginx preset includes security-focused custom fields for detecting suspicious paths, SQL injection attempts, XSS attempts, scanner/bot user agents, cache status, and upstream response times. These can be modified or removed per upload in the Advanced tab.

---

## Signal Types

Signal types are the categories of events that the Anomaly Detection and System Health features can extract and analyze. Available types depend on what patterns are found in the log.

| Signal Type | Source | Duration? | Description |
|-------------|--------|-----------|-------------|
| `ERROR_COUNT` | Log lines with level ERROR | No | General error frequency |
| `API_LATENCY` | API call pairs | Yes (ms) | Response time of paired API calls |
| `JOB_DURATION` | Job executions | Yes (ms) | Duration of detected job executions |
| `SCREEN_LATENCY` | Screen metric events | Yes (ms) | Duration of web-client screen openings and searches |
| `SCREEN_COUNT` | Screen metric events | No | How many screens were opened or searched |
| `SCREEN_ERROR` | Screen metric events | No | Screen events whose status is not `OK` |
| `SLOW_QUERY` | Log messages | Yes (ms) | Slow database query warnings |
| `GC_PAUSE` | Log messages | Yes (ms) | Garbage collection pause events |
| `POOL_EXHAUSTION` | Log messages | Yes (ms) | Connection pool exhaustion events |
| `POOL_LEAK` | Log messages | No | Connection pool leak detections |
| `THREAD_REJECTION` | Log messages | No | Thread pool task rejection events |
| `OOM` | Log messages | No | Out-of-memory errors |
| `DEADLOCK` | Log messages | No | Deadlock detections |
| `OPTIMISTIC_LOCK` | Log messages | No | `StaleStateException` / `OptimisticLockException` lines |
| `TX_MARKED_ROLLBACK` | Log messages | No | Work on a transaction marked for rollback (`IJ031070`) |
| `IDLE_IN_TRANSACTION` | Log messages | No | Sessions closed by the idle-in-transaction timeout |
| `NPE` | Log messages | No | NullPointerException occurrences |
| `SQL_EXCEPTION` | Log messages | No | Database exception events |
| `HTTP_ERROR` | Log messages | No | HTTP error responses |
| `ORPHAN_REQUEST` | API call pairing | No | Requests without matching responses |

Duration signals display values in milliseconds when using P95/max/avg metrics. Non-duration signals use count-based analysis.

---

## Custom Fields

Custom fields are user-defined regex extractors that run against the parsed log **message** (the text after the timestamp, level, logger, and thread have been extracted). They produce named result sets displayed as additional tabs in the analysis.

### Why Custom Fields?

Built-in analysis covers common patterns (API calls, jobs, failures), but every application has domain-specific log patterns. Custom fields let you extract and aggregate these patterns without modifying code:

- **Entity audit trails:** Track database entity updates/deletions with who made the change
- **Stock adjustments:** Extract quantity changes with item and location details
- **Business events:** Capture domain events with structured data
- **Error codes:** Count specific error patterns across the log

### How It Works

1. You define a **name**, a **regex pattern**, and a **count-only** flag
2. The regex runs against each parsed log message
3. Named groups in the regex (`(?<groupName>...)`) become **table columns** in the results
4. Matches are displayed in a dedicated tab with the field name as the title

### Configuration

#### Via `application.properties`

Format: `name|regex|countOnly` entries separated by semicolons.

```properties
# Note: backslashes must be doubled in .properties files
log.analyzer.preset.wildfly.custom-fields=Entity Changes|Updated -> (?<entity>\\w+):.*by User:.*\\[name=(?<user>\\w+)\\]|false;Stock Adjustments|GOING TO SET amount.*\\[id=(?<id>\\d+)\\].*\\[amount=(?<fromAmount>[\\d.]+)\\].*\\*{3} to \\*{3} (?<toAmount>[\\d.]+)|false
```

Each entry has three parts separated by `|`:

| Part | Description | Example |
|------|-------------|---------|
| **name** | Tab title and summary card label | `Entity Changes` |
| **regex** | Java regex applied to log messages | `Updated -> (?<entity>\w+):` |
| **countOnly** | `true` = count only; `false` = store match details | `false` |

#### Via the UI

1. Open the upload dialog and switch to the **Advanced** tab
2. Click **+ Add Custom Field**
3. Fill in:
   - **Field Name:** Display name (e.g., `Entity Changes`)
   - **Regex Pattern:** Java regex with named groups (e.g., `Updated -> (?<entity>\w+):`)
   - **Count Only:** Toggle on to only count matches without storing details
4. Add more fields as needed, or remove with the **X** button
5. Switch to the Upload tab and start the analysis

When a preset is selected, its configured custom fields are automatically loaded into the form. You can modify or remove them before uploading.

### Named Groups and Columns

Named groups in the regex define the columns shown in the results table:

**Example regex:**
```
Updated -> (?<entity>\w+):.*changed to.*by User:.*\[name=(?<user>\w+)\]
```

**Resulting columns:**

| Line | Timestamp | Thread | entity | user |
|------|-----------|--------|--------|------|
| 13304 | 2026-03-30 11:10:33.891 | default task-1 | User | admin |
| 13383 | 2026-03-30 11:29:29.913 | default task-1 | LOSSystemProperty | admin |

The fixed columns (Line, Timestamp, Thread) are always shown. Named group columns appear after them in the order defined by the regex.

Clicking a row expands to show the full log message in a card-style detail panel with an orange accent border and a copy button.

### Examples

#### Track Entity Changes

Match pattern: `Updated -> User: [...] changed to User: [...] by User: admin`

```
Entity Changes|Updated -> (?<entity>\\w+):.*changed to.*by User:.*\\[name=(?<user>\\w+)\\]|false
```

Columns: `entity`, `user`

#### Track Entity Removals

Match pattern: `Removed -> LOSStocktakingOrder: [...] by User: admin`

```
Entity Removals|Removed -> (?<entity>\\w+):.*by User: (?<user>\\w+)|false
```

Columns: `entity`, `user`

#### Track Stock Quantity Changes

Match pattern: `GOING TO SET amount of StockUnit [...][amount=113.0000]... *** to *** 111.0000`

```
Stock Adjustments|GOING TO SET amount.*\\[id=(?<id>\\d+)\\].*\\[amount=(?<fromAmount>[\\d.]+)\\].*\\*{3} to \\*{3} (?<toAmount>[\\d.]+)|false
```

Columns: `id`, `fromAmount`, `toAmount`

#### Count Error Occurrences (Count Only)

Just count matches without storing individual details:

```
Error Codes|error code=(?<code>\\d+)|true
```

The summary card shows the count, but no tab is created since there are no detail rows.

#### Multiple Custom Fields

Combine multiple fields with semicolons:

```properties
log.analyzer.preset.wildfly.custom-fields=Entity Changes|Updated -> (?<entity>\\w+):|false;Entity Removals|Removed -> (?<entity>\\w+):|false;Stock Adjustments|GOING TO SET amount.*\\[amount=(?<from>[\\d.]+)\\].*to \\*{3} (?<to>[\\d.]+)|false
```

### Limits and Safety

| Limit | Value | Description |
|-------|-------|-------------|
| **Field name** | Max 50 chars | Alphanumeric, spaces, and hyphens only |
| **Match cap** | 10,000 per field (configurable) | Count continues but detail storage stops after the cap — see [Memory Limits](#memory-limits) |
| **Regex validation** | 2-second timeout | Each regex is tested against diverse strings to detect catastrophic backtracking |
| **Count-only fields** | No tab created | Summary card shows count; no detail tab is rendered |

Invalid field names or unsafe regex patterns are silently skipped with a server-side warning log.

---

## Configuration

| Property | Default | Description |
|----------|---------|-------------|
| `log.analyzer.enabled` | `false` | Enable the Log Analyzer feature |
| `log.analyzer.max-file-size-mb` | `500` | Maximum upload size per file (MB). Editable at runtime in the admin Settings tab (1 to 5000); the whole upload stays limited to 5 GB by `quarkus.http.limits.max-body-size`. |
| `log.analyzer.max-files` | `5` | Maximum analyses kept in memory, for all users. Editable at runtime in the admin Settings tab (1 to 50); a new analysis beyond the limit evicts the oldest one, and lowering the limit evicts nothing by itself. |
| `log.analyzer.file-ttl-minutes` | `120` | Auto-eviction time (minutes) |
| `log.analyzer.slow-threshold-ms` | `1000` | API call slow threshold (ms) |
| `log.analyzer.container-tail` | `10000` | Lines fetched for container analysis |
| `log.analyzer.default-preset` | `WILDFLY` | Default parsing preset |
| `log.analyzer.screen-metrics.marker` | `WMS2_METRIC` | Prefix of the single-line web-client metric events |
| `log.analyzer.screen-metrics.max-events` | `15000` | Screen metric events kept per analysis (`0` = no limit). Editable at runtime in the admin Settings tab (applies to analyses made after the change). |
| `log.analyzer.http-errors.max-events` | `50000` | HTTP 500 requests kept per analysis (`0` = no limit). Editable at runtime in the admin Settings tab (applies to analyses made after the change). |
| `log.analyzer.transaction-contention.max-events` | `50000` | Transaction contention incidents kept per analysis (`0` = no limit). Editable at runtime in the admin Settings tab (applies to analyses made after the change). |

All properties can be overridden via environment variables (dots/hyphens become underscores, all uppercase).

### Memory Limits

Each analysis stores match details in server memory. To prevent a single noisy log from exhausting the JVM heap — especially with multiple concurrent users — each analyzer caps the number of stored detail objects. **Counts are always accurate**; only the browsable detail rows are capped.

| Property | Default | What it caps |
|----------|---------|-------------|
| `log.analyzer.critical-issues.max-matches` | `10000` | Total critical issue matches across all categories |
| `log.analyzer.custom-fields.max-matches` | `10000` | Stored matches per custom field (count-only fields unaffected) |
| `log.analyzer.npe-analysis.max-occurrences` | `5000` | NPE occurrences with stack traces |
| `log.analyzer.exception-analysis.max-occurrences` | `5000` | Exception occurrences with stack traces |

**Why these limits exist:** A 2M-line log with 500K "could not prepare statement" errors would create 500K `CriticalIssue` objects (~500 bytes each = ~250 MB). With 5 concurrent analyses, that's 1.25 GB for critical issues alone. Stack trace analyzers (NPE, Exception) are even heavier — each occurrence stores multi-line stack traces at 1-5 KB each.

The caps are a safety net, not a feature limitation. If you have 7K+ identical errors, the summary still reports the exact count — you just can't browse all 7K individually in the table (the first N are enough to understand the pattern). Increase the caps if your server has sufficient memory and you need full detail browsability.

---

## API

### Upload & Analyze

```
POST /api/logs/analyzer/upload
Content-Type: multipart/form-data

Form fields:
  files          - Log file
  label          - Optional analysis label (max 50 chars)
  preset         - Preset name (WILDFLY, QUARKUS, SPRING_BOOT, NGINX, CUSTOM)
  slowThresholdMs - Slow call threshold in ms (optional)
  options        - JSON analysis options: {"apiCalls":true,"jobs":true,...}
  customFields   - JSON array of custom field definitions (optional)
  logLineRegex   - Override log line regex (optional)
  apiCallRegex   - Override API call regex (optional)
  ...            - Other preset field overrides
```

### Analyze Container Logs

```
POST /api/logs/analyzer/from-container/{containerId}
Query params:
  containerName  - Container name for the filename
  lines          - Number of lines (100-100000, default: from config)
  direction      - "tail" (last N lines) or "head" (first N lines)
  preset         - Preset name (optional)
  slowThresholdMs - Slow call threshold (optional)
```

### Query Results

```
GET /api/logs/analyzer/{id}/api-calls?endpoint=&thread=&search=&sort=time&sortDir=asc&page=0&size=50
GET /api/logs/analyzer/{id}/api-stats
GET /api/logs/analyzer/{id}/lines?thread=&level=&search=&exclude=&regex=false&caseSensitive=false&timeFrom=&timeTo=&context=0&sourceFile=&lineFrom=0&lineTo=0&page=0&size=500
GET /api/logs/analyzer/{id}/lines/resolve-page?line=120&lineFile=&position=&size=1000   (same filters; page and position of the line, found by number — within lineFile when given — or by position)
GET /api/logs/analyzer/{id}/lines/matches?find=timeout               (same filters except search; line numbers and positions of the matches, first 10,000)
GET /api/logs/analyzer/{id}/lines/at-time?time=2026-03-30T10:00:00   (same filters; first line at or after the time)
GET /api/logs/analyzer/{id}/lines/density?slices=200                 (same filters; errors and warnings per slice of the filtered lines)
GET /api/logs/analyzer/{id}/lines/request?line=120&sourceFile=       (the paired API call around the line: thread, sourceFile, fromLine, toLine; sourceFile tells files apart when line numbers repeat)
GET /api/logs/analyzer/{id}/lines/export                             (same filters; every filtered line as text/plain)
GET /api/logs/analyzer/{id}/lines/range?from=0&to=100
GET /api/logs/analyzer/{id}/threads
GET /api/logs/analyzer/{id}/endpoints
GET /api/logs/analyzer/{id}/jobs?jobName=&page=0&size=50
GET /api/logs/analyzer/{id}/api-stats/failures
GET /api/logs/analyzer/{id}/jobs/filters
GET /api/logs/analyzer/{id}/jobs/health
GET /api/logs/analyzer/{id}/http-errors?url=&cause=&thread=&page=0&size=50
GET /api/logs/analyzer/{id}/http-errors/summary
GET /api/logs/analyzer/{id}/transaction-contention?type=&component=&table=&thread=&timeFrom=&timeTo=&page=0&size=50
GET /api/logs/analyzer/{id}/transaction-contention/summary?bucketMinutes=10
GET /api/logs/analyzer/{id}/screen-metrics?action=&screen=&user=&status=ok|error&timeFrom=&timeTo=&sort=time|duration|open|data|screen&sortDir=asc&page=0&size=50
GET /api/logs/analyzer/{id}/screen-metrics/filters
GET /api/logs/analyzer/{id}/screen-metrics/stats?action=&user=
GET /api/logs/analyzer/{id}/failures?page=0&size=50
GET /api/logs/analyzer/{id}/orphan-requests?endpoint=&thread=&page=0&size=50
GET /api/logs/analyzer/{id}/critical-issues?category=
GET /api/logs/analyzer/{id}/critical-issues/bursts?threshold=&windowSize=
GET /api/logs/analyzer/{id}/critical-issues/bursts/{category}?page=0&size=20
GET /api/logs/analyzer/{id}/critical-issues/bursts/{category}/{burstIndex}?page=0&size=50
GET /api/logs/analyzer/{id}/npe-analysis?page=0&size=50
GET /api/logs/analyzer/{id}/npe-analysis/{origin}/occurrences?page=0&size=20
GET /api/logs/analyzer/{id}/exception-analysis?page=0&size=50
GET /api/logs/analyzer/{id}/exception-analysis/{origin}/occurrences?page=0&size=20
GET /api/logs/analyzer/{id}/custom-fields/{fieldName}?search=&thread=&sort=&sortDir=asc&page=0&size=100
GET /api/logs/analyzer/{id}/duplicate-requests?endpoint=&minCount=&page=0&size=50
```

### Performance & Anomaly Analysis

```
GET /api/logs/analyzer/{id}/performance-insights?endpoint=&source=api|screens
GET /api/logs/analyzer/{id}/bucket-endpoints?timestamp=&endpoint=&limit=
GET /api/logs/analyzer/{id}/anomaly-detection?signalType=ERROR_COUNT&bucketSize=300&threshold=3.0&baselineWindow=8&metric=count&method=ratio
GET /api/logs/analyzer/{id}/anomaly-detection/signal-types
GET /api/logs/analyzer/{id}/system-health?bucketSize=300&metric=count
```

### Reports & Export

```
GET  /api/logs/analyzer/{id}/report/compact     - Download compact HTML report
GET  /api/logs/analyzer/{id}/report/complete     - Download complete HTML report
GET  /api/logs/analyzer/{id}/api-stats/export    - Download endpoint stats as JSON
GET  /api/logs/analyzer/{id}/time-profile        - Time-of-day traffic profile (compare by time)
POST /api/logs/analyzer/compare-stats            - Generate HTML comparison report
     Body: {"labelA":"...","labelB":"...","endpointsA":[...],"endpointsB":[...]}
```

### Management

```
GET  /api/logs/analyzer/status          - Feature status + preset list
GET  /api/logs/analyzer/list            - All active analyses
GET  /api/logs/analyzer/{id}            - Analysis summary
POST /api/logs/analyzer/compose         - Merge analyses (body: {"ids": [...], "preset": "..."})
DELETE /api/logs/analyzer/{id}          - Remove analysis
```

---

## UI

1. Navigate to the **Log Analyzer** page (visible in the navbar when the feature is enabled)
2. Click **Select file** or drag-and-drop a log file — this opens the **upload dialog**
3. In the dialog:
   - **Upload tab:** See the selected file, add an optional label, choose preset and slow threshold
   - **Analyses tab:** Toggle analysis features on/off (API calls, jobs, critical issues, etc.) with processing cost indicators
   - **Advanced tab:** Override regex patterns, configure sensitive fields, add custom field extractors
4. Click **Start Analysis** to begin processing
5. After analysis, the **dashboard** shows summary cards (Total Lines, API Calls, Orphan Requests, Threads, Endpoints, Errors, Jobs, Failures, Critical Issues, Exceptions, and any custom field counts)
6. **Level distribution chips** show log level counts — click any chip to jump to the Raw Log filtered by that level (SEVERE and FATAL appear separately when present; in the Raw Log they filter as ERROR)
7. **Report button** on the dashboard provides compact and complete HTML report downloads
8. **Tabs** provide detailed views:

   **Always visible:**
   - **API Calls** — paired requests/responses with rainbow brackets, expandable JSON payloads, content search, sensitive field masking, sortable column headers, and orphan request count chip
   - **Endpoint Stats** — sortable table with response time metrics, total time and share per endpoint, health border, summary cards, and JSON export button
   - **Performance Insights** — time-bucketed response time analysis with drill-down by endpoint and time window, brush zoom
   - **Anomaly Detection** — statistical anomaly detection with configurable signal types, methods, and correlation analysis (experimental)
   - **System Health** — multi-signal dual-axis timeline showing all detected signals over time (experimental)
   - **Raw Log** — virtualized log viewer with optional time/level/thread/logger columns, level chips, filter or find with regex, time range, context lines, line details, word wrap, and copy

   **Conditional (shown when data exists):**
   - **Critical Issues** — grouped critical log patterns with burst detection and text search (if critical issues found)
   - **NPE Analysis** — NullPointerException grouping by origin with stack traces and truncated message tooltips (if NPEs found)
   - **Exception Analysis** — exception grouping by type/origin with stack traces and text search (if exceptions found)
   - **HTTP 500** — requests that ended in an unhandled exception, grouped by URL with root cause (if any found)
   - **Contention** — transaction contention incidents by type, time window and EJB component (if any found)
   - **Jobs** — per-job health (failure rate, interval, occupancy) and job executions with duration and trigger/result (if preset has job patterns)
   - **Failures** — repeated failures grouped by entity with detail expansion (if preset has failure pattern)
   - **Orphan Requests** — API requests without matching responses (if orphans detected)
   - **Duplicate Requests** — repeated identical API requests grouped by endpoint and payload (if duplicates detected)
   - **Custom field tabs** — one tab per custom field with matches > 0, featuring search, thread filter, and sortable columns (named after the field)
