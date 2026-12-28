# Log query dialects: syntax, recipes, gotchas

Field names below are common defaults (ECS for Elastic, Datadog standard attributes, App Insights workspace tables, Cloud Logging LogEntry). Always confirm against a real sample line before trusting a query.

Recipes per dialect:
- **A**: recent errors for one service (raw lines).
- **B**: 5xx count per endpoint over time.
- **C**: error rate.
- **D**: p95 latency per endpoint.
- **E**: follow one request or trace ID.
- **F**: top error messages.

---

## 1. AWS CloudWatch Logs Insights

Essentials: commands are piped with `|`. `fields`, `filter`, `stats`, `sort`, `limit`, `parse`, `display`, `dedup`, `pattern`. System fields: `@timestamp`, `@message`, `@logStream`, `@log`. JSON log fields are discovered automatically (nested as `a.b`). Regex in `/…/`; `like` for substring or regex; `=~` for regex match. Time range is set outside the query (console picker or `--start-time/--end-time`). CloudWatch also offers OpenSearch PPL and SQL as alternative query languages; the recipes below use the Logs Insights language.

```
# A
fields @timestamp, @logStream, @message
| filter level = "error" or @message like /(?i)exception|error/
| sort @timestamp desc
| limit 100

# B
filter status >= 500
| stats count(*) as errors by bin(5m), path
| sort errors desc

# C  (message-based; strcontains returns 1 or 0)
fields strcontains(@message, "ERROR") as is_err
| stats sum(is_err) / count(*) * 100 as error_pct by bin(5m)

# D
filter ispresent(duration_ms)
| stats pct(duration_ms, 95) as p95, pct(duration_ms, 50) as p50, count(*) as n by path
| sort p95 desc

# E
fields @timestamp, @log, @message
| filter @message like "req_8f3a2c" or requestId = "req_8f3a2c"
| sort @timestamp asc

# F
filter level = "error"
| stats count(*) as n by msg
| sort n desc
| limit 20

# Unstructured lines: extract with parse (glob or named-group regex)
parse @message /status=(?<status>\d{3}) path=(?<path>\S+) dur=(?<dur>\d+)ms/
| filter status >= 500

# Lambda: cold starts, duration and memory (REPORT lines; memory in bytes)
filter @type = "REPORT"
| stats count(*) as invocations, pct(@duration, 99) as p99_ms,
        max(@maxMemoryUsed / 1000 / 1000) as max_mem_mb,
        sum(ispresent(@initDuration)) as cold_starts by bin(15m)
```

Gotchas:
- Billed per GB scanned across all selected log groups. Select the fewest groups and the shortest range.
- Queries time out after 60 minutes, and result sets are capped (10,000 rows), so aggregate instead of pulling raw lines.
- Field names are case-sensitive. Fields absent from a log event are null, so `filter ispresent(x)` before stats.
- `pattern @message` clusters similar lines; it is useful for "what errors are there?" when there are no structured fields.

---

## 2. Datadog Logs (search syntax + analytics)

Essentials: reserved attributes without `@` (`service`, `env`, `status` = log level, `host`, `source`, `trace_id`); everything else is a facet with `@`. Boolean `AND`, `OR`, `NOT` or `-`. Numeric ranges `[a TO b]` or `>=`. Wildcards `*`. Free text in quotes searches the message. Aggregations (count, unique count, percentiles, group-by) are set in Log Explorer analytics, log-based metrics or the `POST /api/v2/logs/analytics/aggregate` API.

```
# A
service:checkout env:prod status:error

# B  (search, then Group by @http.url_details.path, Visualize as Timeseries, rollup 5m)
service:checkout env:prod @http.status_code:[500 TO 599] -@http.url_details.path:"/health"

# C  (two queries in a Timeseries widget: a = errors, b = all; formula a / b * 100)
a: service:checkout env:prod @http.status_code:>=500
b: service:checkout env:prod

# D  (Measure: pc95 of @duration, Group by @http.url_details.path)
service:checkout env:prod @duration:*
#   @duration is the standard attribute in NANOSECONDS: 1 s = 1000000000

# E
trace_id:7d3b9a1c5f20e4a8 OR @request_id:req_8f3a2c

# F  (Patterns view, or Group by @error.message, Top list)
service:checkout env:prod status:error
```

Gotchas:
- A facet must exist before you can group or measure on it. Attributes that are not faceted are only searchable as free text.
- `status` is the log level, not the HTTP status. HTTP status is usually `@http.status_code`.
- Special characters (`: " ( ) [ ] { } / \ * ?` and spaces) in values need escaping or quotes.
- Wildcard searches on non-faceted text are slow; prefer facets.
- Excluded or archived logs (exclusion filters, Flex tier) may not appear in live search; check the index.

---

## 3. Grafana Loki LogQL

Essentials: every query starts with a stream selector on labels `{label="value"}` (at least one non-empty matcher). Then line filters `|=`, `!=`, `|~` (RE2 regex), `!~`; then parsers `| json`, `| logfmt`, `| pattern`, `| regexp`; then label filters (`| status >= 500`); formatting `| line_format`, `| label_format`. Metric queries wrap a log query with a range: `count_over_time(...[5m])`, `rate(...[1m])`, `sum by (x) (...)`, `quantile_over_time(0.95, ... | unwrap field [5m])`.

```
# A
{namespace="prod", app="checkout"} |= "error" != "healthcheck"

# B
sum by (path) (count_over_time({namespace="prod", app="checkout"} | json | status >= 500 [5m]))

# C
  sum(rate({app="checkout"} | json | status >= 500 [5m]))
/
  sum(rate({app="checkout"} | json [5m]))

# D  (unwrap needs a numeric value; use unwrap duration(field) for values like "1.5s")
quantile_over_time(0.95, {app="checkout"} | json | __error__="" | unwrap duration_ms [5m]) by (path)

# E
{namespace="prod"} |= "req_8f3a2c" | json | line_format "{{.app}} {{.level}} {{.msg}}"

# F
topk(10, sum by (msg) (count_over_time({app="checkout"} | json | level="error" [1h])))

# Unstructured nginx-style line
{app="ingress"} | pattern `<ip> - - [<_>] "<method> <uri> <_>" <status> <size> <_>` | status >= 500
```

Gotchas:
- Labels are for low-cardinality stream identity. Never put user IDs or request IDs in labels; search them with line filters.
- Put line filters (`|=`) before parsers. They are much cheaper.
- Parser failures add an `__error__` label; filter `__error__=""` before `unwrap` or results are dropped or the query errors.
- `rate()` is per second; `count_over_time()` is per range window.
- Very wide selectors (`{namespace=~".+"}`) over long ranges hit query limits. Narrow the selector first.

---

## 4. Elasticsearch / OpenSearch

### ES|QL (Elasticsearch 8.11+)

Essentials: `FROM <index pattern>` then piped commands: `WHERE`, `EVAL`, `STATS … BY`, `SORT`, `LIMIT`, `KEEP`, `DROP`, `DISSECT`, `GROK`, `RENAME`. Default result limit is 1000 rows.

```
// A
FROM logs-*
| WHERE @timestamp >= NOW() - 1 hour AND service.name == "checkout" AND log.level == "error"
| KEEP @timestamp, host.name, message
| SORT @timestamp DESC
| LIMIT 100

// B
FROM logs-*
| WHERE @timestamp >= NOW() - 6 hours AND http.response.status_code >= 500
| STATS errors = COUNT(*) BY bucket = BUCKET(@timestamp, 5 minutes), url.path
| SORT bucket

// C
FROM logs-*
| WHERE @timestamp >= NOW() - 6 hours AND service.name == "checkout"
| EVAL is_err = CASE(http.response.status_code >= 500, 1.0, 0.0)   // doubles: integer SUM/COUNT would truncate to 0
| STATS error_rate = SUM(is_err) / COUNT(*) BY bucket = BUCKET(@timestamp, 5 minutes)

// D  (event.duration is in nanoseconds in ECS)
FROM logs-*
| WHERE @timestamp >= NOW() - 1 hour AND service.name == "checkout"
| STATS p95_ms = PERCENTILE(event.duration, 95) / 1000000 BY url.path
| SORT p95_ms DESC

// E
FROM logs-*
| WHERE trace.id == "7d3b9a1c5f20e4a8" OR message LIKE "*req_8f3a2c*"
| SORT @timestamp ASC

// F
FROM logs-*
| WHERE @timestamp >= NOW() - 24 hours AND log.level == "error"
| STATS n = COUNT(*) BY error.message
| SORT n DESC
| LIMIT 20

// Unstructured
FROM logs-nginx-*
| DISSECT message "%{client} - - [%{ts}] \"%{method} %{path} %{proto}\" %{status} %{size}"
| WHERE TO_INTEGER(status) >= 500
```

### Kibana KQL (Discover search bar; not Azure KQL)

```
service.name : "checkout" and log.level : "error" and not url.path : "/health"
http.response.status_code >= 500 and url.path : /api/checkout*
trace.id : "7d3b9a1c5f20e4a8"
```

Gotchas:
- Kibana KQL filters only; it cannot aggregate. Use ES|QL, Lens or aggregations for counts.
- `text` fields match analysed terms, `keyword` fields match exact values. Use `field.keyword` for exact matches on dynamic mappings.
- Leading wildcards are slow or disabled. `LIKE "*x*"` in ES|QL scans; prefer structured fields or `MATCH()` on newer versions.
- OpenSearch uses PPL/SQL instead of ES|QL. Its PPL is similar: `source=logs-* | where status >= 500 | stats count() by span(@timestamp, 5m)`.

---

## 5. Splunk SPL

Essentials: start with `index=` plus the time range (`earliest=-1h latest=now`) and indexed fields, then pipe to commands: `stats`, `timechart`, `eval`, `where`, `rex`, `spath`, `table`, `sort`, `head`, `dedup`, `tstats`.

```
# A
index=prod sourcetype=app:json service=checkout level=ERROR earliest=-1h
| table _time host message
| sort -_time | head 100

# B
index=prod sourcetype=access_combined status>=500 earliest=-6h
| timechart span=5m count by uri_path limit=10

# C
index=prod sourcetype=access_combined earliest=-6h
| eval is_err=if(status>=500,1,0)
| timechart span=5m avg(is_err) as error_rate

# D
index=prod sourcetype=app:json service=checkout earliest=-1h
| stats perc95(duration_ms) as p95 perc50(duration_ms) as p50 count by uri_path
| sort -p95

# E
index=prod (request_id="req_8f3a2c" OR "7d3b9a1c5f20e4a8") earliest=-24h
| sort _time | table _time index sourcetype host service message

# F
index=prod level=ERROR earliest=-24h
| stats count by message | sort -count | head 20

# Extract from raw text
index=prod sourcetype=app earliest=-1h "payment failed"
| rex field=_raw "user=(?<user>\S+) amount=(?<amount>[\d.]+)"
| stats count sum(amount) by user

# Fast counts on indexed fields
| tstats count where index=prod sourcetype=access_combined by _time span=5m
```

Gotchas:
- Always set `index=` and a time range. `index=*` over "All time" is the classic search-head killer.
- Filter as early as possible; `rex`, `spath` and `eval` run per event.
- `transaction` is expensive. Prefer `stats values(...) by request_id`.
- Field extraction depends on the sourcetype (`KV_MODE=json` or `spath`). If a field is empty, check extraction before the filter.
- `| delete` and `| collect`/`| outputlookup` write data. Never run them without explicit confirmation.

---

## 6. Azure Monitor / Log Analytics KQL (Kusto)

Essentials: `Table | where … | summarize … by bin(TimeGenerated, 5m) | order by … | take N`. Workspace-based Application Insights tables: `AppRequests` (`Name`, `Url`, `ResultCode` string, `DurationMs`, `Success`, `OperationId`, `AppRoleName`), `AppExceptions` (`ProblemId`, `ExceptionType`, `OuterMessage`), `AppTraces` (`Message`, `SeverityLevel`), `AppDependencies`. AKS container logs: `ContainerLogV2` (`PodName`, `PodNamespace`, `ContainerName`, `LogMessage`). Classic App Insights uses lowercase tables (`requests`, `exceptions`, `timestamp`, `resultCode`, `duration`).

```
// A
AppTraces
| where TimeGenerated > ago(1h) and AppRoleName == "checkout" and SeverityLevel >= 3
| project TimeGenerated, Message, OperationId
| order by TimeGenerated desc
| take 100

// B
AppRequests
| where TimeGenerated > ago(6h) and ResultCode startswith "5"
| summarize errors = count() by bin(TimeGenerated, 5m), Name
| render timechart

// C
AppRequests
| where TimeGenerated > ago(6h) and AppRoleName == "checkout"
| summarize total = count(), failed = countif(Success == false) by bin(TimeGenerated, 5m)
| extend error_pct = round(100.0 * failed / total, 2)

// D
AppRequests
| where TimeGenerated > ago(1h)
| summarize percentiles(DurationMs, 50, 95, 99), n = count() by Name
| order by percentile_DurationMs_95 desc

// E
union AppRequests, AppDependencies, AppExceptions, AppTraces
| where TimeGenerated > ago(24h) and OperationId == "7d3b9a1c5f20e4a8"
| project TimeGenerated, Type, Name, Message, OuterMessage, ResultCode
| order by TimeGenerated asc

// F
AppExceptions
| where TimeGenerated > ago(24h)
| summarize n = count() by ProblemId, OuterMessage
| top 20 by n

// AKS JSON logs
ContainerLogV2
| where TimeGenerated > ago(1h) and PodNamespace == "prod" and ContainerName == "checkout"
| extend d = parse_json(LogMessage)
| where tostring(d.level) == "error"
| project TimeGenerated, PodName, msg = tostring(d.msg)
```

Gotchas:
- `==` is case-sensitive; `=~` is case-insensitive. `has` matches whole terms using the index (fast); `contains` is substring (slow).
- `ResultCode` is a string in `AppRequests`; compare with `startswith "5"` or `toint(ResultCode) >= 500`.
- Always filter `TimeGenerated` first. Results are capped (around 30,000 rows in the portal); aggregate.
- Do not confuse with Kibana KQL; they share a name only.

---

## 7. Google Cloud Logging query language

Essentials: one comparison per line, lines are implicitly `AND`ed. `OR` and `NOT` must be uppercase. Operators: `=`, `!=`, `>`, `>=`, `:` (has/substring), `=~` (regex), `!~`. Bare text searches all fields (slow). Severity ordering: `DEFAULT < DEBUG < INFO < NOTICE < WARNING < ERROR < CRITICAL < ALERT < EMERGENCY`.

```
# A  (GKE)
resource.type="k8s_container"
resource.labels.namespace_name="prod"
resource.labels.container_name="checkout"
severity>=ERROR

# A  (Cloud Run)
resource.type="cloud_run_revision"
resource.labels.service_name="checkout"
severity>=ERROR

# B / C / D  (filter in Logs Explorer; aggregate with Log Analytics SQL or a log-based metric)
resource.type="cloud_run_revision"
httpRequest.status>=500

# E
trace="projects/my-project/traces/7d3b9a1c5f20e4a8"
-- or
jsonPayload.request_id="req_8f3a2c"

# F  (structured)
resource.type="k8s_container"
severity>=ERROR
jsonPayload.message:"timeout"

# Audit: who changed what
logName="projects/my-project/logs/cloudaudit.googleapis.com%2Factivity"
protoPayload.methodName:"SetIamPolicy"
```

CLI: `gcloud logging read '<filter joined with AND>' --freshness=1h --limit=50 --format=json`. Note that on the CLI the lines must be joined with ` AND ` in one string.

Log Analytics (SQL over a log bucket upgraded for analytics; columns are snake_case):
```sql
SELECT TIMESTAMP_TRUNC(timestamp, MINUTE) AS minute,
       COUNTIF(http_request.status >= 500) / COUNT(*) AS error_rate
FROM `my-project.global._Default._AllLogs`
WHERE timestamp > TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 HOUR)
  AND resource.type = 'cloud_run_revision'
GROUP BY minute ORDER BY minute
```

Gotchas:
- `:` is a "has" match (tokens/substring); `=` is exact. `jsonPayload.x="a"` fails if `x` is a number; drop the quotes.
- `textPayload` is for unstructured logs, `jsonPayload` for structured. Check which your service emits.
- Without a `timestamp` restriction, Logs Explorer uses the picker range; the CLI defaults to `--freshness=1d`.
- Logs excluded by sinks or exclusion filters never arrive; check the `_Default` sink exclusions.

---

## 8. BigQuery (Cloud Logging sink export, or any logs table)

Essentials: standard SQL. Sink tables are named after the log ID (`/` and `.` become `_`), e.g. `run_googleapis_com_requests`, `stdout`, `stderr`, `cloudaudit_googleapis_com_activity`. Tables are either partitioned (one table, partitioned on `timestamp`) or date-sharded (`<name>_YYYYMMDD`, queried with a wildcard and `_TABLE_SUFFIX`). Columns mirror LogEntry: `timestamp`, `severity`, `resource.type`, `resource.labels.*`, `jsonPayload.*`, `textPayload`, `httpRequest.*`, `trace`, `labels.*`.

```sql
-- B (partitioned table)
SELECT TIMESTAMP_TRUNC(timestamp, MINUTE) AS minute,
       httpRequest.requestUrl AS url, COUNT(*) AS errors
FROM `my-project.logs.run_googleapis_com_requests`
WHERE timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 6 HOUR)
  AND httpRequest.status >= 500
GROUP BY minute, url
ORDER BY minute;

-- C (date-sharded tables)
SELECT TIMESTAMP_TRUNC(timestamp, HOUR) AS hour,
       SAFE_DIVIDE(COUNTIF(httpRequest.status >= 500), COUNT(*)) AS error_rate
FROM `my-project.logs.run_googleapis_com_requests_*`
WHERE _TABLE_SUFFIX BETWEEN FORMAT_DATE('%Y%m%d', DATE_SUB(CURRENT_DATE(), INTERVAL 1 DAY))
                        AND FORMAT_DATE('%Y%m%d', CURRENT_DATE())
GROUP BY hour ORDER BY hour;

-- D (a numeric latency field you log yourself, e.g. jsonPayload.duration_ms)
SELECT jsonPayload.path AS path,
       APPROX_QUANTILES(jsonPayload.duration_ms, 100)[OFFSET(95)] AS p95_ms,
       COUNT(*) AS n
FROM `my-project.logs.stdout`
WHERE timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 HOUR)
GROUP BY path ORDER BY p95_ms DESC;

-- E
SELECT timestamp, severity, resource.labels.service_name, jsonPayload.message
FROM `my-project.logs.stdout`
WHERE timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY)
  AND (trace = 'projects/my-project/traces/7d3b9a1c5f20e4a8'
       OR jsonPayload.request_id = 'req_8f3a2c')
ORDER BY timestamp;

-- F
SELECT jsonPayload.message AS msg, COUNT(*) AS n
FROM `my-project.logs.stderr`
WHERE timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1 DAY)
  AND severity = 'ERROR'
GROUP BY msg ORDER BY n DESC LIMIT 20;
```

Gotchas:
- Cost is bytes scanned. Always filter on the partition column (`timestamp`) or `_TABLE_SUFFIX`, select only the columns you need, never `SELECT *`, and run `bq query --dry_run` first.
- Check column types with `bq show --schema --format=prettyjson my-project:logs.<table>` before filtering; some `httpRequest` fields (e.g. latency) are not plain numbers.
- `jsonPayload` field names are sanitized on export (invalid characters replaced). Look at the schema rather than the original key.
- Only `SELECT` is read-only. `DELETE`, `UPDATE`, `MERGE`, `DROP`, `CREATE OR REPLACE` need explicit user confirmation.
