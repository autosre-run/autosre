# Flake heuristics

## 1. Signals and how much they count

Add up the signals. A score of 3 or more means treat it as flaky until proven otherwise; a score of 0 or less means treat it as real.

| Signal | Score |
|---|---|
| Same SHA has both a pass and a fail for this test | +3 (decisive) |
| Test and the code it covers are untouched by the diff | +2 |
| Test fails intermittently on main in the last 50 runs | +2 |
| Failure involves time, sleeps, timeouts, ports, network, randomness or concurrency | +1 |
| Error differs between failures (different assertion, different line) | +1 |
| Passes when run alone, fails in the full suite (or the reverse) | +2 (order dependency) |
| Test was added or changed in the diff | −2 |
| Fails 5 out of 5 reruns at the same SHA | −3 (decisive: real) |
| Compile, type or lint error | −5 (never flaky) |

Rerun rule: run 5 times at the same SHA. All fail → reproduced (real). All pass → not reproduced (look at environment). Mixed → flaky (quarantine candidate).

## 2. Flake categories, symptoms and fixes

| Category | Symptoms | Usual fix |
|---|---|---|
| Async timing | `sleep(…)` in tests, "element not found", assertion before a promise resolves, passes on fast machines | Await the real condition (poll with timeout, `waitFor`, events), use fake timers |
| Order dependency / shared state | Fails only with certain sharding or ordering; global singletons, DB rows or env vars leak between tests | Isolate state per test (transactions rolled back, fresh fixtures), reset mocks and globals in `afterEach` |
| Time and date | Fails near midnight, month end, DST, or in a different `TZ`; hard-coded dates | Freeze the clock (fake timers, `freezegun`, injectable clock); always UTC in tests |
| Randomness | Random data or seeds without logging; property tests that occasionally find a case | Fixed or logged seeds; when a property test fails, it is often a real bug |
| Network / external services | Real HTTP calls, DNS, third-party sandboxes, rate limits | Mock at the boundary, record and replay, or run a local container |
| Ports and resources | `EADDRINUSE`, file locks, temp-dir collisions under parallel runs | Port 0 (OS-assigned), unique temp dirs, per-worker resources |
| Concurrency | Data races, deadlocks, non-deterministic ordering of results | Run the race detector; sort before comparing; proper synchronization |
| Resource contention | Timeouts only on CI's smaller runners; OOM; heavy parallelism | Lower parallelism, raise limits, make timeouts relative to the environment |
| Floating-point / ordering | Map or set iteration order, unsorted query results, float equality | Sort, use approximate comparisons, `ORDER BY` in queries |
| Snapshot / visual | Fonts, locale, timestamps or IDs in snapshots | Normalize dynamic fields; pin fonts and locale |
| Test infrastructure | Browser or driver crashes, emulator boot failures, container start races | Health-check dependencies before tests; pin tool versions |

## 3. Stress and detection commands

```bash
# Jest / Vitest
npx jest path/to/test -t "name" --runInBand          # serial, removes parallelism effects
for i in $(seq 1 5); do npx jest path/to/test -t "name" || echo "FAIL $i"; done
npx vitest run path/to/test --sequence.shuffle --retry=0

# pytest
pytest path/test_x.py::test_name -p no:randomly -x
pytest path/test_x.py --count=20 -x                    # needs pytest-repeat
pytest -p randomly path/                               # needs pytest-randomly; prints the seed

# Go
go test ./pkg/... -run '^TestName$' -count=50 -race -shuffle=on

# JUnit 5 / Maven / Gradle
mvn -Dtest=ClassName#method -Dsurefire.rerunFailingTestsCount=0 test
#   use @RepeatedTest(20) temporarily to stress one test locally

# RSpec
bundle exec rspec spec/x_spec.rb --order random --seed 12345

# Order-dependency hunt: run the failing test alone, then with the tests that ran before it on CI
```

Use retry plugins (`pytest-rerunfailures`, `jest.retryTimes`, `surefire.rerunFailingTestsCount`) to **measure** flakiness, not to hide it.

## 4. Infra and runner failure signatures

| Signature | Likely cause | Action |
|---|---|---|
| `exit code 137`, `Killed`, `JavaScript heap out of memory` | OOM on the runner or container | Lower parallelism, raise memory (`NODE_OPTIONS=--max-old-space-size`), larger runner |
| `No space left on device` | Docker layers, caches or artefacts filled the disk | Prune before build, smaller images, clean caches |
| `toomanyrequests`, `429` from a registry | Docker Hub or npm rate limits | Authenticated pulls, registry mirror, cache images |
| `ETIMEDOUT`, `ECONNRESET`, `TLS handshake timeout`, `Could not resolve host` | Network blip or DNS on the runner | Retry the download step only; mirror dependencies |
| `The runner has received a shutdown signal`, `lost communication with the server` | Runner preempted or crashed (spot, self-hosted) | Rerun; check self-hosted runner health and capacity |
| `The operation was canceled` / `exceeded the maximum execution time` | Job `timeout-minutes` hit, or a hung test | Find the hung test (no output for a long time); add per-test timeouts |
| Cache restore failed or key mismatch | Cache eviction or a changed key | Usually harmless but slow; check the key includes the lockfile hash |
| Different results on `ubuntu-latest` after an image update | Runner image changed | Pin the runner image version; read the image release notes |

## 5. Quarantine template

Quarantine only flaky tests (mixed results), never tests that always fail.

```markdown
### Quarantine: <test id>
- Why: flaky, <n>/<m> failures at the same SHA (<run links>)
- Category: <timing | order | network | …> (best guess)
- Owner: <person/team>   Ticket: <link>   Expires: <date, max 14 days>
- Still runs: yes, non-blocking (reported but not gating)
- Exit criteria: root cause fixed + 50 consecutive green runs
```

Implementation options: a skip marker with the ticket in the reason (`@pytest.mark.skip(reason="FLAKY-123 …")`, `test.skip`, `t.Skip`), or move the test to a non-blocking CI job that still reports. Prefer the non-blocking job so the signal is not lost.

## 6. Culprit-finding notes

- Prefer the first-red vs last-green range on the **same branch**. Merge queues and rebases make the PR head SHA misleading; use the merge commit that CI actually tested.
- `git bisect run` needs a deterministic test. For flaky failures, wrap the command so each step runs the test several times and fails if any run fails.
- When main is red for everyone, a revert of the culprit is usually the fastest safe fix; a fix-forward can follow.
