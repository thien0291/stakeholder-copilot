# Facts I get asked about: Project Atlas

> Fictional demo data. Atlas moves the billing service to a new cloud database.

## Status (as of 2026-12-12)
- Overall: **at risk (amber)**. Everything is on plan except the database licence approval.
- Next milestone: data-migration rehearsal on **2026-12-18**.
- Launch target: **2027-01-20** (the v2 launch).

## Dates
- Rollback test: 2026-12-16 (project plan)
- Rehearsal: 2026-12-18 (project plan)
- Code freeze: 2027-01-08 (release calendar)
- Launch: 2027-01-20 (v2 launch plan)
- If the licence is approved after 2026-12-22: launch moves to **2027-02-03** (a two-week slip)

## Cost and budget
- Approved budget: **$50,000**
- Spent so far: $31,500 (finance report, 2026-12-01)
- Forecast at completion: **$42,000**, which is 84% of budget and leaves an $8,000 (16%) buffer
- Database licence: $6,000/year, already in the forecast; the invoice is waiting for approval
- Running old and new systems in parallel if the launch slips: $1,250/week, so two weeks = **$2,500**
  (forecast becomes $44,500, 89% of budget)

## Metrics (staging, 2026-12-10)
- p95 billing page latency: 180 ms → **95 ms**
- Error rate: 0.4% → **0.1%**

## Scope
- Search is **not** part of Atlas. Search ships with v2 on its own track, and Atlas doesn't block it.

## Risks
- Licence approval delay: high impact (two-week slip), owner Tom / procurement
- On-call load during the cutover weekend: medium, owner Priya; rota not yet published
- Rollback not tested end-to-end: medium, test planned for 2026-12-16

## Decisions
- 2026-12-02: Schema changes frozen until launch (Priya)

## Pre-computed answers
- "Will it fit the budget?" → Yes: $42k forecast of $50k (84%), $8k buffer, licence included.
- "What if the licence is late?" → Launch slips two weeks to 3 Feb; cost +$2,500 (89% of budget).
- "Does Atlas affect search?" → No. Search is on its own track for v2.
