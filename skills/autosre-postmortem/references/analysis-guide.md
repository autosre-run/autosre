# Cause analysis and blameless writing guide

## Trigger vs root cause vs contributing factor

| Term | Question it answers | Example |
|---|---|---|
| Trigger | What started it? | Deploy of payment client v4 |
| Root cause | Why could that trigger cause harm? | Client had no timeout; checkout threads blocked on a slow upstream |
| Contributing factor | What made it bigger, longer or harder? | No canary; dashboard lacked upstream latency; rollback needed approval |
| Detection gap | Why didn't we catch it sooner? | Load tests used a mocked upstream that always answered in 50 ms |

Most incidents have several root causes. Listing one "root cause" hides the systemic fixes.

## 5 Whys, used carefully

Good for walking a mechanism down to a systemic condition. Rules:
- Branch when an answer has more than one cause; do not force a single chain.
- Every "why" must be backed by evidence (graph, log, code, timeline entry).
- Stop at a condition the organization can change (a missing guard, process or tool), not at a person.
- If a chain ends in "someone made a mistake", ask: why was the mistake possible, why was it not caught, and why was its impact so large?

Example:
1. Why did checkout fail? Requests to the payment upstream hung for about 20 s and exhausted the worker pool.
2. Why did they hang? The v4 client has no default timeout and we did not set one.
3. Why didn't review catch it? Our review checklist has no item for outbound timeouts. (systemic)
4. Why didn't tests catch it? Integration tests mock the upstream with instant responses. (systemic)
5. Why did it reach 100% of traffic? Checkout deploys have no canary stage. (systemic)

## Contributing-factor categories (prompts)

- **Change management**: review depth, test coverage, canary/progressive delivery, deploy timing, config vs code paths.
- **Design**: missing timeouts, retries, bulkheads, back-pressure; shared fate between features; single points of failure.
- **Capacity**: limits, quotas, autoscaling lag, connection pools, noisy neighbours.
- **Dependencies**: third-party behaviour changes, unpinned versions, expired certificates or credentials.
- **Observability**: alert thresholds, missing signals, noisy alerts that trained people to ignore pages, dashboards that hid the cause.
- **Response**: unclear ownership, slow escalation, missing runbook, access problems, tooling that failed during the incident.
- **Knowledge**: tribal knowledge, docs out of date, new team member on call without shadowing.

## Blameless rewrites

| Avoid | Write instead |
|---|---|
| "Alice pushed a bad config." | "A config change with an invalid pool size was deployed; the pipeline does not validate this field." |
| "The on-call engineer failed to notice the alert." | "The alert fired at 02:10 UTC among 14 other low-priority alerts and was not distinguishable by severity." |
| "Bob should have tested this." | "The change passed CI; no test covers the timeout path against a slow upstream." |
| "Human error." | "The runbook step is manual and has no confirmation; the command targeted the wrong cluster because both contexts share a prefix." |
| "Obviously the retry was a bad idea." | "The retry logic amplified load threefold during the upstream slowdown." |

## Action item quality bar

A good action item is:
- **Specific**: names the system and the change.
- **Verifiable**: someone can tell when it is done.
- **Owned**: a single owner (role or person), not a team-wide "we".
- **Dated**: has a due date; long items get a first milestone.
- **Linked**: has a ticket.
- **Proportional**: SEV1 items get prioritized over feature work; low-value ideas go to "considered, not doing" with a reason.

Balance the set: at least one item each to prevent recurrence, detect faster and recover faster where it makes sense. Revisit open items in 30 days.

## Recurrence check

If AutoSRE or the user shows a similar past incident:
- Link it in the summary.
- Ask: were the old action items completed? Did the fix cover the whole class of failure or just the instance?
- Add an action item that addresses the class (e.g. a lint rule or shared client wrapper) rather than another one-off fix.
