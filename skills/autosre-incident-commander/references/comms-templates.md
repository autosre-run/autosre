# Incident communication templates

All times in UTC. Replace `<…>`. Keep messages short; responders read them on phones.

## 1. Kickoff (incident channel)

```
:rotating_light: INCIDENT DECLARED: <short title>
Severity: SEV<n> (provisional)
Impact: <what users see, scope if known>
Started: ~<HH:MM> UTC   Detected: <HH:MM> UTC via <alert/report>
IC: @<name>   Ops lead: @<name or TBD>   Comms: @<name or TBD>   Scribe: @<name or TBD>
Bridge: <link>   Dashboard: <link>
What changed recently? Reply in thread with deploys/config/flags in the last 3h.
Next update: <HH:MM> UTC
```

## 2. Internal status update (every cycle)

```
[SEV<n>] <title>: update #<k> at <HH:MM> UTC
Status: Investigating | Identified | Mitigating | Monitoring | Resolved
Impact: <current user impact, numbers if available> (trend: worse / same / better)
Since last update: <1–3 bullets of facts>
Current hypothesis: <one line, or "unknown">
Next actions: <action> (@owner, check at HH:MM)
Decisions needed: <none / question for @who>
Next update: <HH:MM> UTC
```

## 3. Executive / stakeholder summary

```
Subject: [SEV<n>] <title>: <Ongoing | Mitigated | Resolved>

What's happening: <one sentence in business terms>
Customer impact: <who, how many, since when; revenue/orders if known>
Current status: <mitigation in place? what is being done?>
Risk: <could it get worse? data at risk?>
Next update: <time>   IC: <name>
Asks: <none / approvals needed, e.g. "approve customer credit comms">
```

## 4. Status page

Keep it factual, customer-centric and free of internal names. Get human approval before each post.

**Investigating**
```
We are investigating reports of <symptom, e.g. "errors when completing checkout">.
Some customers may <experience>. We will provide an update within <30/60> minutes.
```

**Identified**
```
We have identified the cause of <symptom> and are working on a fix.
<Workaround if any.> Next update within <30/60> minutes.
```

**Monitoring**
```
A fix has been applied and <service> is recovering. We are monitoring to make sure the issue is fully resolved.
```

**Resolved**
```
This incident has been resolved. Between <HH:MM> and <HH:MM> UTC, <what customers experienced>.
<Service> is operating normally. We apologize for the disruption and will share more details <if applicable>.
```

## 5. Support / customer-success macro

```
Thanks for reporting this. We're aware of an issue affecting <feature> since <HH:MM> UTC and our team is actively working on it.
You can follow updates at <status page link>. <Workaround if any.>
We'll update you as soon as it's resolved.
```

## 6. IC handoff

```
HANDOFF: <title> (SEV<n>) at <HH:MM> UTC
Outgoing IC: @<a>  →  Incoming IC: @<b>
Current status: <one line>   Impact now: <…>
Timeline doc: <link>
Active workstreams: <workstream> (@owner, ETA/next check) …
Mitigations in place: <list; anything temporary that must be reverted later>
Open decisions: <list>
Comms: last internal <HH:MM>, last external <HH:MM>, next due <HH:MM>
Risks / watch items: <…>
@<b> please confirm "I have command".
```

## 7. All-clear / resolution (internal)

```
:white_check_mark: RESOLVED: <title> (SEV<n>)
Impact window: <HH:MM>–<HH:MM> UTC (<duration>)
Resolution: <what fixed it>
Temporary mitigations still in place: <list + owner to remove, or "none">
Follow-ups: <ticket links>
Postmortem: owner @<name>, draft due <date>, review <date>
Thanks everyone. Channel stays open 24h for follow-ups.
```
