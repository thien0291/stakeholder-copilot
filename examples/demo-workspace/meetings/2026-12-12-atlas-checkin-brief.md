# Brief: Atlas check-in (2026-12-12)

> Fictional demo output of `/prep`.

**Who's coming:** Maya Chen (VP Product) · Tom Okafor (Finance lead) · Priya Nair (Engineering manager)

## My 3 messages
1. The rehearsal on 18 Dec is on track. Launch stays 20 Jan **if** the licence is approved by 22 Dec.
2. The forecast is $42k of $50k (84%), and the licence is already included.
3. Rollback gets a full end-to-end test on 16 Dec, before the rehearsal.

## Likely questions

| Who | Question | Say (answer first) | If they push | Avoid |
|---|---|---|---|---|
| Tom | Are we inside the $50k? | **Yes: $42k forecast, 84% of budget, licence included.** | A two-week slip adds $2.5k (89%). | Instance sizing details |
| Tom | What could make it cost more? | **Only a launch slip: $1,250 per week of parallel running.** | The trigger is licence approval after 22 Dec. | Listing every cost line |
| Maya | Still on track for January? | **Yes, 20 Jan, if the licence is approved by 22 Dec; otherwise 3 Feb.** | Customers get faster billing pages (180 → 95 ms). | Migration internals |
| Maya | Does search ship with v2? | **Yes. Search is on its own track, and Atlas doesn't block it.** | I'll confirm the date with the search lead today. | Indexing design |
| Priya | Is the rollback plan tested? | **Not yet end-to-end; the full test is on 16 Dec, before the rehearsal.** | The schema freeze since 2 Dec keeps rollback simple. | Promising untested steps |

Math: forecast $42,000 ÷ budget $50,000 = 84%. Slip: 2 weeks × $1,250 = $2,500, so $44,500 = 89%.

## Landmines
- Licence approval is the single trigger for a slip. Ask Tom who can unblock it.
- Rollback is still untested end-to-end.

## TODO: confirm
- The on-call rota for the cutover weekend (not in my notes).
- The search lead's latest date for v2.
