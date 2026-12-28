# Severity matrix, roles and IC checklist

## Severity matrix (detailed)

Pick the **highest** row that matches any column.

| SEV | Availability | Users affected | Data | Security | Money / contracts |
|---|---|---|---|---|---|
| SEV1 | Core user journey (login, checkout, core API) down or unusable | Most users or a top-tier customer | Loss or corruption in progress | Active breach or credential misuse | SLA breach certain; large revenue loss |
| SEV2 | Core journey degraded (errors > ~5%, latency far over SLO) or down for a segment/region | A significant subset | Risk of loss; inconsistency visible to users | Confirmed vulnerability being probed | SLA at risk |
| SEV3 | Non-core feature broken, or core degraded with a workaround | Few users or internal only | None | Low-risk issue, no exploitation | Minor |
| SEV4 | No current impact; elevated risk or cosmetic issue | None or negligible | None | Hygiene finding | None |

Escalate when: impact grows, mitigation fails twice, duration passes 1 hour at SEV2 or 30 minutes at SEV1 without a mitigation, data integrity becomes uncertain, or a security angle appears.
Downgrade only when impact has measurably dropped, and say so in the channel.

## Role cards

### Incident Commander (IC)
- Owns: severity, priorities, decisions, cadence, roles, handoff, resolution.
- Does: runs the decision loop; asks "what is the impact now?" and "what is the next action, who owns it and when do we check?"; stops side-debates; pulls in experts; keeps a parking lot for non-urgent ideas.
- Does not: debug, type commands, or disappear into dashboards.
- Phrases: "Let's try the rollback first; we can find the root cause afterwards." "Who owns that? When will we know?" "Parking that for the postmortem."

### Ops / Tech Lead
- Owns: technical investigation and mitigation.
- Does: forms and tests hypotheses; proposes mitigations with risk and expected effect; delegates parallel investigations; announces every change before making it ("rolling back checkout to v1.42 at 14:20").
- Does not: make changes silently, or run several changes at once (you lose causality).

### Communications Lead
- Owns: internal updates, exec summaries, status page drafts, support coordination.
- Does: keeps the cadence; translates technical state into impact; gets approval for external posts; routes stakeholder questions away from responders.

### Scribe
- Owns: the timeline (UTC), decisions with their reasons, actions taken, who joined and left, follow-ups.
- The timeline is the main input to the postmortem; capture "we decided X because Y" at the time.

### Subject-matter experts
- Join on request, report findings to the Ops lead, and leave when no longer needed (keeps the room small).

## IC checklist by phase

**Declare**
- [ ] Channel/bridge open, kickoff posted, severity set
- [ ] Roles assigned by name
- [ ] "What changed?" asked; recent deploys listed
- [ ] Paging/escalation done for required teams

**Stabilize**
- [ ] Impact metric identified and shared (graph link)
- [ ] Mitigation options listed with risk; one chosen; owner + check time
- [ ] Changes announced before they happen; one change at a time
- [ ] Evidence captured before destructive steps (logs, heap dumps, DB state)
- [ ] Updates on cadence; next update time always stated

**Recover**
- [ ] User-facing metric back to normal and stable for the agreed period
- [ ] Temporary mitigations listed with owners to revert
- [ ] Customer comms posted (Monitoring → Resolved)

**Close**
- [ ] Resolved announcement with impact window
- [ ] Follow-up tickets created
- [ ] Postmortem owner and date assigned
- [ ] Incident record updated (tool, AutoSRE, tracker)

## Anti-patterns to call out

- **Hero debugging**: the IC investigating while nobody coordinates. Hand the IC role over or stop debugging.
- **Silent changes**: someone "just tries something" in prod. Require announcements.
- **ETA guessing**: giving customers times nobody committed to.
- **Channel sprawl**: decisions in DMs or side threads. Pull them back into the incident channel.
- **Root-cause tunnel vision**: an hour spent understanding the bug while a rollback was available.
- **Premature all-clear**: resolving on the component metric while users still see errors.
- **Fatigue**: the same IC for more than 4 hours of SEV1. Hand off.
