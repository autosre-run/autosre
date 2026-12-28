# Postmortem template

Copy this structure. Keep headings; replace guidance in italics. Use `[TBD: …]` for unknowns.

```markdown
# Postmortem: <short, neutral title, e.g. "Checkout errors after payment client upgrade">

| Field | Value |
|---|---|
| Incident ID | <INC-123 / link> |
| Date | <YYYY-MM-DD> |
| Severity | <SEV1–SEV4> |
| Status | Draft / In review / Final |
| Authors | <names or roles> |
| Impact window | <HH:MM–HH:MM UTC> (<duration>) |
| Services | <affected services> |
| Detection | <alert name / customer report / internal> |

## Summary
*3–5 sentences: what broke, who was affected and how badly, how long, what fixed it, and the single most important follow-up.*

## Impact
- Users affected: <count and %> (*measured / estimated*)
- Requests failed: <count, error rate peak>
- Duration of user impact: <minutes>
- Regions / tenants: <…>
- Revenue / orders: <…or N/A>
- Data loss or corruption: <none / scope>
- SLO: <which SLO, % of monthly error budget consumed>
- Support tickets / status page: <count / link>

## Timeline (UTC)
| Time | Event | Source |
|---|---|---|
| 13:58 | Deploy `a1b2c3d` (payment client v4) reaches 100% | deploy log |
| 14:01 | **Impact starts**: checkout 5xx rises from 0.1% to 18% | dashboard |
| 14:06 | **Detected**: alert `checkout-5xx-burn` pages on-call | pager |
| 14:09 | **Acknowledged**; incident channel opened, SEV2 declared | Slack |
| 14:15 | Hypothesis: new client has no timeout; upstream latency 20 s | Slack |
| 14:22 | Decision: roll back instead of hotfix (rollback is tested, < 5 min) | Slack |
| 14:27 | **Mitigated**: rollback complete, 5xx back to 0.1% | dashboard |
| 15:10 | **Resolved**: upstream latency normal; monitoring clean for 30 min | Slack |

| Metric | Value |
|---|---|
| Time to detect | 5 min |
| Time to acknowledge | 3 min |
| Time to mitigate | 26 min |
| Time to resolve | 69 min |

## Root cause and contributing factors
**Trigger:** *the change or event that started the incident.*

**Root cause(s):** *latent conditions in the system that let the trigger cause harm. Explain the mechanism end to end: input → component → failure → user effect.*

**Contributing factors:**
- *Factor that increased impact or duration (e.g. no canary stage; alert threshold too high; rollback required manual approval).*
- *…*

**Why it was not caught earlier:** *tests, review, canary, alerting: what each would have needed to catch it.*

## What went well
- *e.g. Alert fired within 5 minutes; rollback was one command.*

## What went poorly
- *e.g. Dashboards did not show upstream latency; two responders debugged the same hypothesis.*

## Where we got lucky
- *e.g. Incident happened at low traffic; the upstream recovered on its own.*

## Action items
| # | Action | Type | Owner | Due | Ticket |
|---|---|---|---|---|---|
| 1 | Set a 3 s timeout and 2 jittered retries on the payment client | Prevent | <owner> | <date> | <link> |
| 2 | Add a canary stage (5% for 10 min, auto-rollback on 5xx burn) to checkout deploys | Mitigate | <owner> | <date> | <link> |
| 3 | Add upstream latency p99 panel and alert to the checkout dashboard | Detect | <owner> | <date> | <link> |
| 4 | Add "roll back first" step to the checkout runbook | Process | <owner> | <date> | <link> |

## Supporting material
- Graphs: <links>
- Incident channel: <link>
- Related incidents: <links, note if this is a recurrence>
- Fix PR / rollback commit: <links>

## Glossary (optional)
*Define internal terms for readers outside the team.*
```

## Customer-facing summary template

```markdown
**<Service> incident on <date>**

Between <HH:MM> and <HH:MM> UTC, <what customers experienced, in plain words>.
<Approximate scope: e.g. "about 15% of checkout attempts failed">.
The issue was caused by <non-technical cause, no internal names>, and was resolved by <action>.
To prevent this from happening again, we are <1–3 concrete commitments>.
We apologize for the disruption. <Contact / support link>.
```

Rules for the customer version: no hostnames, internal service or team names, employee names, or security-sensitive detail; do not promise dates you cannot keep; match the status-page facts.
