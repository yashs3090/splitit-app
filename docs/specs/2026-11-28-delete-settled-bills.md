# Delete settled bills (by hand, and automatically after 30 days)

Spec date: 2026-11-28. Product-manager. Builds on [ADR 0027](../learning/decisions/0027-delete-group.md) (delete group: hard delete, fingerprint, lock-first, `busy`, ConfirmDialog, deleted state, Home notice), [ADR 0023](../learning/decisions/0023-several-payers.md) (ledger, `balanceFor`), [ADR 0021](../learning/decisions/0021-settling-early-and-paying-differences.md) (±1¢, rule Z in SQL), [ADR 0015](../learning/decisions/0015-settling-one-payer-self-reported-marks.md) and [ADR 0022](../learning/decisions/0022-groups.md) (group bills). The ADR for this work is "the settled-bill deletion ADR". The next free number is 0028 (`docs/learning/decisions/README.md`), but no stub reserves it yet, so it isn't cited by number.

## The user's request (2026-11-28)
"for bills once they are settled auto delete after 30 days and allow users to delete them as well plan that feater"

## User decision relayed by the coordinator (2026-11-28)
How auto-delete runs: "if this is easy i like [pg_cron] ... but if its more work then when user open apps". This spec judges pg_cron **easy here** (see "How auto-delete runs") and builds it. The lazy "when someone opens the app" version is kept as a short fallback section. Because this decision arrived relayed, the main session confirms it with the user in the build summary (lesson 2026-11-28, "A relayed message conflicted…"). Turning on a scheduled job is new infrastructure for this project (CLAUDE.md: "If something needs a backend, tell the user so they can decide"); the relayed answer is the user's OK for the local build. **Pushing it to the hosted project is a separate user step** (criterion 47).

## Providers, accounts and costs
| Service / account | Needed for | Setup cost |
|---|---|---|
| Supabase (local stack and hosted project `ocfsimrryuuauybicbug`) | migrations, pgTAP, the live check | None new |
| `pg_cron` (Postgres extension shipped with Supabase) | the daily purge (T3) | Free. Locally: available, version 1.6.4, not installed yet (coordinator checked `pg_available_extensions`). Hosted: **verify before pushing** (criterion 47). Enabled by the T3 migration with `create extension`. No secret, no Edge Function, no server code |

No new secrets, no Edge Function, no custom backend service (ADR 0010).

## Goal
A host can remove a bill that everyone has paid, and settled bills remove themselves 30 days after they became settled. Old bills, with people's names, orders and amounts, stop piling up on Home and in the database. A bill that still owes anyone anything is never deleted, by hand or by the job.

## In scope
- DB: a settled stamp (`bill_settled`), the bill money fingerprint (contract F), the cheap checks (contract C), `bill_settle_status`, `stamp_bill_settled`, `clear_bill_settled`, `delete_bill`, `private.purge_settled_bills`, `pg_cron` and one daily job.
- lib: `billSettled` (contract S), the RPC wrappers and error mapping, copy, the stamp hook, the `deleted` load state, a one-shot Home notice.
- Screens: a Delete row and confirm dialog on the bill screen (host only), the "will be deleted after" line, the deleted state on the bill and Settle screens, the Home notice.
- `docs/before-production.md` items in the task that creates each risk.

## Out of scope (cut)
- Bills in a group. They are deleted with the group (ADR 0027). `delete_bill`, the stamp and the purge all refuse or skip them.
- Deleting bills that aren't settled (an abandoned bill nobody joined). Not asked for; listed as Q9.
- "Remove from my list" (hide for me), unless the user picks it in Q2.
- Restore, "Recently deleted", undo.
- Push notifications or emails before auto-delete (no push exists). The warning is a line on the bill screen only (Q5).
- A "deletes after …" caption on Home rows, or on Settle.
- An Activity or feed line for "bill deleted" (same as DG-14).
- Changes to Activity / feed files (splitit-app-52's). A feed line tapped after its bill is gone shows the bill screen's existing not-found copy (DSB-12).
- Stamping from Home (Q7).

## Files owned by other sessions (coordinate first)
- **splitit-app-96 owns** `lib/bills.ts`, `lib/settleView.ts`, `lib/payers.ts`, `lib/homeMarkers.ts`, `app/(app)/bills/[id]/index.tsx`, `app/(app)/bills/[id]/settle.tsx`, `app/(app)/(tabs)/index.tsx` and `components/Settle*`.
  - **T5, T6 edit 96's screens.** Mark: *coordinate with splitit-app-96 first*. Announce file, change and reason, and list the tests that assert those screens' layout or call logs (grep the RPC names `bill_settle_status`, `stamp_bill_settled`; lesson 2026-11-28 "The live tab bar's badge reads broke 7 suites…"). T4 ships a quiet mock for the new reads in `test-utils/` so existing bill-screen suites don't change.
  - `lib/bills.ts` is **not edited**. The new wrappers live in a new `lib/billDeletion.ts`, which imports `isBusyError`, `BUSY_COPY`, `BILL_ERROR_COPY` from `lib/bills.ts`.
  - `lib/useBill.ts` isn't on either list. **The main session confirms its owner before T4** (T4 adds the `deleted` load state there).
- **splitit-app-52 owns** the tab layouts and the feed files (`lib/activityFeed.ts`, `lib/feedView.ts`, `lib/feedText.ts`, `lib/useActivityFeed.ts`, `lib/tabBadges.ts`, `app/(app)/(tabs)/activity.tsx`). **Nothing here edits them.** Rows vanish from the feed because RLS reads find no rows after the delete.
- Edit with exact strings, never reformat (CLAUDE.md, lessons 2026-11-28 on Prettier).

---

## What "settled" means (decided; the user may revisit through Q3, Q4)

### What the DB can and can't check
The database can't compute shares (split math is lib-only, ADR 0021 §3, ADR 0023 §4), so it **can't decide "everyone has paid"**. It can cheaply check facts that any settled bill must have (contract C), and whether the money state is still exactly the one a screen judged settled (contract F). So:
- **lib decides** "settled" (contract S) and stamps the bill with the fingerprint of what it judged;
- **the DB re-checks** contract C and the fingerprint, at stamp time, at manual delete time and again at purge time, under the bill lock;
- any money change after the stamp changes the fingerprint, so the purge skips the bill. Nothing has to "reset" a clock: a stale stamp simply never matches.

### Contract S: `billSettled` (lib only, `lib/billDeletion.ts`)
`billSettled(plan: BillSettlePlan, participantIds: readonly string[]): boolean` is true exactly when:
1. `plan.status` is `'ready'`, or `'routes'` with `early === null` (every item claimed; not early, not `blocked`, `blocked_all_zero`, `blocked_payers` or `blocked_bad_payer`); and
2. for **every** participant, `balanceFor(plan, id)` (lib/settle.ts, contract O) is `{ known: true, final: true, owesCents: 0, owedCents: 0 }`.

No new arithmetic: it reads `balanceFor`, which already applies `SETTLE_DIFF_IGNORE_CENTS` (1¢) to differences, counts an unpaid route by its remaining cents, and never counts "settle outside the app" negative shares. What that gives, per case:

| Case | Bill | billSettled |
|---|---|---|
| S1 | one payer, proportional, every item claimed, every ower marked paid in full | true |
| S2 | same, one ower unpaid | false |
| S3 | one ower paid 1¢ short (exactly at tolerance) | true |
| S4 | one ower paid 2¢ short (1¢ over) | false |
| S5 | one ower paid 2¢ too much (a "back" difference 1¢ over tolerance) | false |
| S6 | even split, one item unclaimed (plan `blocked`) | false |
| S7 | even split, all claimed, all paid | true |
| S8 | proportional, early plan, every claimer paid, one item unclaimed | false |
| S9 | several payers (`routes`), every pair paid within 1¢ | true |
| S10 | several payers, the split no longer adds up (`blocked_payers`) | false |
| S11 | every item $0, total > $0, proportional (`blocked_all_zero`) | false |
| S12 | two people, the payer claimed everything; nobody owes anything | true |
| S13 | one person (the host alone), everything claimed | true (manual delete allowed; never stamped, see contract C rule C6) |
| S14 | a negative share "settle that outside the app", everyone else paid | true (Q4) |
| S15 | an ower's payment marked "Not received" by the payer (entries deleted, flag set) | false |
| S16 | a bill in a group | not asked: `mayStampSettled` and the Delete row check `group_id` first and stop (C5); the bill goes with its group |

### Contract C: the cheap checks (SQL, one helper used by every function here)
`private.bill_deletable(p_bill_id uuid, p_for_auto boolean) returns text`: `'ok'` or the first failing reason. `stable`, `security definer`, `set search_path = ''`, no client EXECUTE.
| # | Check | Reason |
|---|---|---|
| C1 | the bill exists | `gone` |
| C5 | `bills.group_id is null` | `in_group` |
| C2 | `private.settle_state(bill, bills.payer_id) = 'final'` (complete, not rule Z) | `not_settled` |
| C3 | `private.payers_valid(bill)` (split amounts add up) | `not_settled` |
| C4 | no `bill_payment_flags` row on the bill *(T1 verifies first that a flag can't outlive a repayment; if it can, C4 is dropped and the finding reported, because it would block every bill with an old flag forever)* | `not_settled` |
| C6 | only when `p_for_auto`: at least 2 participants | `too_few_people` |

The same rules exist in lib only as: the gate `billSettled` (contract S, which implies C2–C4) plus `participantIds.length >= 2` before stamping (C6) and `group_id === null` (C5). Boundary criteria 8 and 26 test both sides on the same cases.

### Contract F: the bill money fingerprint (SQL; the app never computes it)
`private.bill_money_fingerprint(p_bill_id uuid) returns text`: `md5(<jsonb>::text)`, 32 lowercase hex, `stable`, `security definer`, `set search_path = ''`, no client EXECUTE. `<jsonb>`:
```
{ "participants": [user_id …]                        -- ordered by user_id
, "payer_id", "total_cents", "extras_split"
, "payers":   [{ "user_id", "paid_cents" } …]          -- bill_payers, ordered by user_id; [] for one person
, "rows":     [{ "id", "kind", "total_cents", <every other line_items column computeShares reads>,
                 "claims": { "<user_id>": parts … } }]  -- ordered by id; {} if none
, "payments": [ id … ]                                  -- bill_payments, ordered by id
, "flags":    [{ "from_user", "to_user", "cents" } …]   -- ordered by (from_user, to_user)
}
```
- *Verify first (T1):* every field `SplitInput` (`lib/split.ts`) and `ledgerSettlePlan`'s `SettleLedger` read is in it. Read the line_items columns `fetchBill` selects (for example a discount's "applies to"). If a field is missing, add it and record it. Names, notes and `edited_at` are left out on purpose: renaming an item doesn't un-settle a bill.
- It's a staleness check, not a security boundary (as ADR 0027 contract F).

### The stamp: `public.bill_settled`
| Column | Type |
|---|---|
| `bill_id` | `uuid primary key references bills(id) on delete cascade` |
| `settled_at` | `timestamptz not null` (when the app first judged this exact state settled) |
| `fingerprint` | `text not null check (fingerprint ~ '^[0-9a-f]{32}$')` |
| `stamped_by` | `uuid null references profiles(id) on delete set null` (account deletion keeps the stamp, with no "by") |

RLS on, `revoke all … from anon, authenticated, public`, no policies: read and written only through the functions below (as `bill_seen`). `service_role` revoked too, unless the engineer records why not.

**Retention: 30 days, defined once** as `private.settled_bill_retention() returns interval` = `interval '30 days'` (starting value from the user). `delete_after = settled_at + retention`. The app never holds the number; it shows the `delete_after` the DB returns.

### When the clock starts and what resets it (DSB-5, DSB-6)
- **Start:** the first `stamp_bill_settled` for a fingerprint sets `settled_at = now()`. That is the moment some participant's screen first showed the bill as settled, usually seconds after the last payment (Settle re-renders after `mark_paid`). It is never backdated to the last payment's `recorded_at`, so everyone gets at least 30 days of a visible warning (Q6).
- **A repeat stamp with the same fingerprint keeps `settled_at`** (no clock reset from merely opening the bill).
- **Reset:** any change that moves money changes the fingerprint: a new payment, an Undo, a "Not received", a claim, a price or total edit, a split-mode change, a payer change, someone joining or leaving. The stamp no longer matches, the purge skips the bill, and the warning disappears (`stamp_current = false`). If the bill is settled again, the next stamp writes a **new** `settled_at = now()`: the 30 days start over.
- **Unsettled:** when a screen sees a stamp but `billSettled` is false, it calls `clear_bill_settled`, which deletes the stamp. This heals a stamp that was made on a state the screen didn't judge (risk R1) and the A→B→A case.

### Contract D: `public.delete_bill(p_bill_id uuid, p_fingerprint text) returns void`
`security definer`, `set search_path = ''`, owner `postgres`, EXECUTE for `authenticated` only (revoked from `public`, `anon`, and `service_role` unless recorded why not). Checks in this order (lesson 2026-11-25 "Stale-token checks: the order of checks decides the error"):
| # | Condition | Result |
|---|---|---|
| 0 | signed out, or `p_bill_id` null | `42501 not_allowed` |
| 1 | the caller isn't the bill's host, or there's no such bill. Plain read, **no lock** | `42501 not_allowed` |
| 2 | lock: the `bills` row `FOR UPDATE` | |
| 3 | under the lock: still exists and the caller is still the host | `42501 not_allowed` |
| 4 | `group_id is not null` (C5) | `22023 in_group` |
| 5 | `p_fingerprint` null, not `^[0-9a-f]{32}$`, or ≠ contract F now | `22023 bill_changed` |
| 6 | `private.bill_deletable(bill, false) <> 'ok'` (C2–C4) | `22023 not_settled` |
| 7 | `delete from bills where id = …` (one statement; every child cascades) | success |

- **Who:** the host only (DSB-2, Q1). If the user picks "any participant", row 1 becomes "isn't a participant".
- **Delete order (FK-safe).** Every child of a non-group bill references `bills` or `bill_participants` with `on delete cascade` (`line_items`, `bill_participants`, `claims`, `bill_events`, `bill_seen`, `bill_payments`, `bill_payment_flags`, `bill_payers`, `bill_not_part`, `bill_settled`). `bills.payer_id → bill_participants` and `bill_payers → bill_participants` are `deferrable initially deferred` with no action, so they are checked at commit, when both sides are gone. `group_payments.bill_id` is `on delete set null`, but a group bill never reaches row 7. Account deletion already deletes whole bills this way (host deletion cascades). T2 lists every FK into these tables from the migrations (grep `references public.bills` and `references public.bill_participants`; 14 matches on 2026-11-28) and proves the cascade with a fully loaded bill (criterion 18). If a RESTRICT or a trigger blocks it, T2 deletes child-first as ADR 0027 §3 did, and records why.
- **Append-only guards.** `bill_events_append_only` lets a DELETE through when the bill row is gone (its cascade rule). `bill_payments_no_update` blocks UPDATE only. `bill_participants_reset_payer` (BEFORE DELETE) returns early when the bill is gone. T2 confirms each in pgTAP. **Never disable triggers or set `session_replication_role`.**
- **No event, no other write.** Realtime: the cascade's statement triggers (`bill_participants_broadcast_delete`, `bill_payments_broadcast_delete`) send `changed` on `bill:<id>`. *Verify whether subscribers still get it once their participant row is gone (the topic policy calls `is_bill_participant`). Either way the deleted state must appear on the next refetch (focus, pull, or the broadcast); criterion 36 is worded as that property.*

### Contract L: lock order
- `delete_bill`: the bill row `FOR UPDATE` first, then (implicitly, by the cascade) its participant rows and children.
- `private.purge_settled_bills` takes the same order per bill, with `FOR UPDATE SKIP LOCKED`, so it never waits on a live write. A busy bill is tried again on the next run.
- Writers that lock the bill first (`claims_lock_bill_first` KEY SHARE, `mark_paid`, `settle_difference`, `unmark_paid`, `mark_not_received`, `set_payer`, `set_payers`, `update_bill`, `set_item_split`, `set_extras_split`, `join_bill`, `add_participant`, `leave_bill`, `remove_participant`, `attach_bill_to_group`, `stamp_bill_settled`) either commit first (the fingerprint then refuses, `bill_changed`) or wait and then find no bill (their existing `not_found` / `42501`).
- **The walk (lesson 2026-11-27 R5, Change 1b).** The T2 migration header walks every existing function and trigger that locks a bill or a participant row, **including the account-deletion cascade and `bill_participants_reset_payer`** (participant row, then bill `FOR UPDATE`). That pair is the known account-deletion class in `docs/before-production.md` §6. If the walk finds any **other** path that holds a participant row or a child row and then waits for the bill, T2 stops and reports. It doesn't pick another lock mode on its own.
- `40P01`, `40001`, `55P03` read as `busy` in the app (ADR 0027 §5).

---

## How auto-delete runs

### Chosen: `pg_cron`, one daily job (DSB-8, user decision relayed)
**Why it's easy here:** one migration and no server code. The job runs inside Postgres, calls one private SQL function, and needs no secret, no Edge Function, no HTTP. The deletion logic is the same function pgTAP tests directly.

**What's new for this project:** (1) the `pg_cron` extension; (2) a scheduled job (the first one); (3) the job's ownership and grants: the job is created by the migration as `postgres` and runs as `postgres`; the purge function is executable by nobody else.

T3's migration (`<ts>_purge_settled_bills.sql`, its own file, in `begin;` … `commit;`):
- `create extension if not exists pg_cron` *(verify the schema clause Supabase expects for the installed version, e.g. `with schema pg_catalog` or `extensions`; reword if the tool differs).*
- `private.purge_settled_bills() returns integer` (bills deleted). `security definer`, `set search_path = ''`, owner `postgres`, EXECUTE revoked from `public, anon, authenticated, service_role`. For each `bill_settled` row with `now() >= settled_at + private.settled_bill_retention()`, in `bill_id` order, at most **500 per run** (starting value): inside its own `begin … exception` block, lock the bill `FOR UPDATE SKIP LOCKED` (skipped if locked), then re-check under the lock: the stamp still exists and is still due; `fingerprint = private.bill_money_fingerprint(bill)`; `private.bill_deletable(bill, true) = 'ok'`. All pass → `delete from bills`. A stale fingerprint deletes the stamp row instead (it can never match again). A `40P01` / `55P03` in one bill is caught, and the loop goes on. It writes no event.
- `cron.schedule('splitit-purge-settled-bills', '17 9 * * *', $$select private.purge_settled_bills()$$)`: daily at 09:17 UTC (starting value). *Verify on pg_cron 1.6.4 that scheduling an existing job name updates it rather than adding a second job, so `db reset` and a re-run stay at one job; reword if it differs.*
- The header says: what's new (extension, job, ownership), how to see runs (`select * from cron.job_run_details order by start_time desc limit 20`), how to turn it off (`select cron.unschedule('splitit-purge-settled-bills')`), and that `cron.job_run_details` grows without limit (before-production item).

**Testing:** pgTAP never waits for cron. It backdates `bill_settled.settled_at` and calls `private.purge_settled_bills()` directly (criteria 27–33), and checks `cron.job` has exactly one row with that name, schedule and command (criterion 34). The pgTAP "unchanged" checks backdate timestamps first (lesson 2026-11-25 "`now()` is fixed in a transaction").

**Hosted verify step (user, before pushing T3; criterion 47):** in the Supabase dashboard for project `ocfsimrryuuauybicbug`, open SQL Editor and run
`select name, default_version, installed_version from pg_available_extensions where name = 'pg_cron';`
One row means it's offered. (Dashboard → Database → Extensions → search "pg_cron" shows the same.) No row: stop and use the fallback below.

### Fallback (only if pg_cron turns out not to be offered, or T3 finds it substantially harder): lazy delete
`private.purge_settled_bills()` stays the same, but instead of cron, a client-callable wrapper `purge_my_due_settled_bills()` (EXECUTE for `authenticated`) runs it for bills the caller is on, called by Home once per app open. Costs: it only runs when a participant opens the app, so a bill whose people never come back is never deleted; it adds a call to Home's load (96's file, and the call-log tests); and any signed-in user triggers deletes. That's why it's the fallback. The user's relayed answer already allows it if pg_cron is "more work", but the T3 engineer reports and stops rather than switching, and the main session confirms with the user.

---

## RPCs for the app (T1)

### `public.bill_settle_status(p_bill_id uuid) returns jsonb`
Participant only (else `42501 not_allowed`). One statement:
`{ "fingerprint": <contract F now>, "settled_at": <ts or null>, "delete_after": <ts or null>, "stamp_current": <bool: a stamp exists and its fingerprint = now> }`. `delete_after` is null unless `stamp_current`. A group bill returns `stamp_current = false`, `delete_after = null`.

### `public.stamp_bill_settled(p_bill_id uuid, p_fingerprint text) returns jsonb`
Participant only. Order: `42501` (not a participant / no bill) → lock the bill `FOR KEY SHARE` → `22023 in_group` → `22023 bill_changed` (fingerprint null, malformed or ≠ now) → `bill_deletable(bill, true)` not ok → `22023 not_settled` (or `22023 too_few_people` for C6) → upsert: same fingerprint keeps `settled_at`; a different one sets `settled_at = now()`, the new fingerprint and `stamped_by`. Returns the same shape as `bill_settle_status`.

### `public.clear_bill_settled(p_bill_id uuid) returns void`
Participant only (`42501`). Deletes the stamp row if any. No fingerprint argument: clearing only ever delays a delete, so a stale client can't do harm with it (DSB-7).

All three: `security definer`, `set search_path = ''`, owner `postgres`, EXECUTE for `authenticated` only; `service_role` revoked or recorded.

---

## Copy (lib owns every string; screens build none)
| ID | Where | Text |
|---|---|---|
| B1 | bill screen row, host, settled | `Delete bill` (danger colour, last of the host's actions), hint `Asks first` |
| B2 | the same row when not settled (host only) | disabled, caption `You can delete this bill once everyone has paid.`; label `Delete bill, unavailable. You can delete this bill once everyone has paid.` |
| B2b | group bill | no row (C5; deleted with the group) |
| B2c | status not loaded or failed | no row (fail closed) |
| B3 | dialog title | `Delete this bill for everyone?` |
| B4 | dialog body | `It will be removed for <who>, with its items and payment history. This can't be undone.` `<who>`: 1 person → `you`; 2 → `both of you`; n ≥ 3 → `all n people` |
| B5 | dialog buttons | `Delete bill` (danger), `Cancel` (ghost) |
| B6 | dialog error, network or timeout (stays open) | `Couldn't delete the bill. Check your connection and try again.` |
| B7 | dialog error, busy (stays open) | `BUSY_COPY` (`That didn't go through. Please try again.`) |
| B8 | line under the actions after `bill_changed` (dialog closes, refetch) | `Something on this bill just changed. Check it and try again.` |
| B9 | the same after `not_settled` | B2's caption |
| B10 | the same after `in_group` | `This bill is part of a group. It's deleted with the group.` |
| B11 | auto-delete warning on the bill screen (any participant, when `stamp_current`) | `Everyone has paid. This bill will be deleted after <date>.` `<date>` = `formatShortDate(delete_after)` in the device's time zone, e.g. `Dec 28` (add the year only when it differs from today's) |
| B12 | bill and Settle screens, deleted state | heading `This bill was deleted`, button `Go home` |
| B13 | Home notice after your own delete | `Your bill from <date> was deleted.` (`<date>` = the bill's created date, `formatShortDate`) with `Dismiss` (hint `Hides this message`) |

"This can't be undone." follows the user's choice for groups (ADR 0027 A2.8). It's true: a hard delete has no restore.

---

## Tasks (ordered; each about one pass, under 300 lines changed)

**Shared DB rules for T1–T3:** each is its own migration; the timestamp is taken when the file moves into `supabase/migrations/`, after any migration another session applied. `begin;` … `commit;`. Announce before `npx supabase migration up`; never `db reset`; pgTAP one file at a time; dry runs only through a file with `psql -v ON_ERROR_STOP=1 -f` (lesson 2026-11-28 "A 'dry run' committed a migration…"). Re-create any existing function from its newest definition, checked with `pg_get_functiondef` against the live DB.

### T1 · supabase-engineer · stamp, fingerprint, cheap checks, status RPCs
- `supabase/migrations/<ts>_bill_settled.sql` (new): `bill_settled` (+ RLS, grants), `private.settled_bill_retention`, `private.bill_money_fingerprint` (F), `private.bill_deletable` (C), `bill_settle_status`, `stamp_bill_settled`, `clear_bill_settled`. Header: the contract F field check against `lib/split.ts` / `fetchBill`, the C4 flag finding, check orders, error list.
- `supabase/tests/database/bill_settled.test.sql` (new): criteria 1–11.
- `docs/before-production.md` §4/§6: criterion 12 (in this task, lesson 2026-11-27 "Risks the spec already named…").

### T2 · supabase-engineer · `delete_bill`
- `supabase/migrations/<ts>_delete_bill.sql` (new): `public.delete_bill` (contract D). Header: the FK list, the trigger list (append-only guard, reset-payer, broadcasts, group triggers on `bill_participants`), the contract L walk.
- `supabase/tests/database/delete_bill.test.sql` (new): criteria 13–22.

### T3 · supabase-engineer · `pg_cron` and the purge (after T1; T2 not needed)
- `supabase/migrations/<ts>_purge_settled_bills.sql` (new): as "How auto-delete runs".
- `supabase/tests/database/purge_settled_bills.test.sql` (new): criteria 23–34.
- `docs/before-production.md`: criterion 35.
- If `create extension pg_cron` fails locally, or the job can't be made to run as `postgres`, stop and report (don't switch to the fallback).

### T4 · implementer · lib (after T1 and T2 are applied locally)
- `lib/billDeletion.ts` (new): `billSettled` (S); `mayStampSettled(plan, participantIds, groupId)` (S + C5 + C6); `fetchBillSettleStatus`, `stampBillSettled`, `clearBillSettled`, `deleteBill` with `BillDeleteError = 'not_allowed' | 'in_group' | 'bill_changed' | 'not_settled' | 'too_few_people' | 'busy' | 'network'` (busy via `isBusyError` from `lib/bills.ts`; timeout 15 s → `network`; every wrapper resolves to `{ error }`, never throws); copy B1–B13 and `deleteConfirmBody(participantCount)`; `deleteAfterText(deleteAfterIso, now)`.
- `lib/useBillDeletion.ts` (new): given the screen's ready `BillData`, its plan and a load version, reads the status after each ready load; stamps when `mayStampSettled` and `!stamp_current`; clears when a stamp exists (`settled_at` not null) and `billSettled` is false; exposes `{ status, canDelete, deleteAfter }`. Only the newest read counts; a reset on bill id change makes reads in flight no-ops (lesson 2026-11-27 "A not-part error outlived…"). A stamp or clear error is silent (no line on screen) and retried on the next load.
- `lib/billDeletedNotice.ts` (new): one-shot in-memory store keyed by user id, as `lib/groupDeletedNotice.ts`.
- `lib/useBill.ts` (*owner confirmed by the main session first*): `not_found` / `not_allowed` after a `ready` state → `{ status: 'deleted' }`. A first load keeps `not_found`.
- `test-utils/` : a builder for `bill_settle_status` answers and a quiet mock of the new reads for existing screen suites (lesson 2026-11-28 "Hand-built raw fixtures…").
- Tests: `lib/billDeletion.test.ts` (S1–S15, wrappers, mapping, copy), `lib/useBillDeletion.test.ts`, `lib/billDeletedNotice.test.ts`, the `useBill` deleted-state test.

### T5 · product-engineer · bill screen (*coordinate with splitit-app-96 first*)
- `components/DeleteBillRow.tsx` (new), `components/BillDeleteWarning.tsx` (new, B11), `components/BillDeletedState.tsx` (new, B12). Reuse `components/ConfirmDialog.tsx` unchanged.
- `app/(app)/bills/[id]/index.tsx` (96's): mount `useBillDeletion`; the row (host only) with the dialog; B11 under the totals for every participant; the `deleted` branch. On success: `setBillDeletedNotice`, then `router.replace('/')` once.
- `__tests__/deleteBill.test.tsx` (new). Existing bill-screen suites are not edited unless a new required prop forces it.
- `docs/decisions-to-review.md`: product-engineer decisions under "2026-11-28 · Delete settled bills".

### T6 · product-engineer · Settle screen and Home (*coordinate with splitit-app-96 first*)
- `app/(app)/bills/[id]/settle.tsx` (96's): mount `useBillDeletion` (so the stamp happens right after the last payment there); the `deleted` branch. No warning line on Settle (Q5).
- `components/BillDeletedNotice.tsx` (new) and `app/(app)/(tabs)/index.tsx` (96's): one import and one `<BillDeletedNotice />` line, next to `<GroupDeletedNotice />`.
- `__tests__/billDeletedScreens.test.tsx` (new).

### T7 · docs-writer · after T1–T6
The settled-bill deletion ADR, in the number the main session reserves (0028 if still free), with the stub the main session makes. Concept notes: `database-functions.md` (pg_cron, the purge, SKIP LOCKED), `stale-state-checks.md` (the stamp as a fingerprint that never "resets"), `row-level-security.md` (`bill_settled` with no client privileges), `who-pays-whom.md` or `money-and-rounding.md` (contract S reads `balanceFor`). Update ADR README. Hand over the spec path, "T7", and every file T1–T6 touched.

### T8 · qa-tester · after every task, T7 included
Criteria 1–53 as written, then 54–58 live with the esbuild harness on `lib/billDeletion.ts`, throwaway users and the restrict-safe cleanup. Then hand over the User checks.

---

## Acceptance criteria

### Database: stamp and status (T1, pgTAP)
1. `bill_settled` exists with RLS on; `anon` and `authenticated` get `42501` on SELECT, INSERT, UPDATE and DELETE; `has_table_privilege('service_role', …)` is false for each, or the header says why not.
2. `bill_settle_status` on a settled 2-person bill with no stamp returns a 32-hex `fingerprint` equal to `private.bill_money_fingerprint(bill)`, `settled_at` null, `delete_after` null, `stamp_current` false. A non-participant, `anon` and a null id get `42501`.
3. `stamp_bill_settled` with that fingerprint succeeds; then status has `stamp_current = true`, `delete_after = settled_at + interval '30 days'` exactly, and `stamped_by` = the caller.
4. A repeat stamp with the same fingerprint keeps `settled_at` (backdate it first to `now() - interval '5 days'`, then re-stamp, then compare).
5. After a money change and a fresh stamp, `settled_at` is the new transaction's `now()` (backdated value first, as in 4), and the fingerprint is the new one.
6. Fingerprint sensitivity, each from a fresh value. These change it: claim, unclaim, `set_item_split`, an item price edit and a total edit through `update_bill`, `set_extras_split`, `set_payer`, `set_payers`, `mark_paid`, `unmark_paid`, `settle_difference`, `mark_not_received`, `join_bill`, `add_participant`, `leave_bill`, `remove_participant`. These don't: an item rename (name only), `rotate_join_code`, `mark_bill_seen`, `stamp_bill_settled`, `clear_bill_settled`.
7. `stamp_bill_settled` refusals, in order: fingerprint null, `''`, 31 hex, uppercase, one char changed → `22023 bill_changed`; a group bill → `22023 in_group` (even with a stale fingerprint: in_group comes first); a one-person bill → `22023 too_few_people`; a stale fingerprint on a one-person bill → `bill_changed` (fingerprint before contract C). No row is written on any refusal.
8. Contract C, both sides on the same bills (shared fixture rows): `private.bill_deletable` gives `not_settled` for an incomplete bill (one row unclaimed), an even-split incomplete bill, an all-$0 proportional bill (rule Z), a stale split (`payers_valid` false), and (if C4 kept) a bill with a flag; `ok` for a complete bill with one payer, a complete split-paid bill whose amounts add up, and a complete all-$0 **even** bill (not rule Z). `p_for_auto` makes a one-person bill `too_few_people` and a two-person bill `ok`. lib's `mayStampSettled` agrees on every row (criterion 36).
9. `clear_bill_settled` by any participant removes the stamp; by a non-participant it's `42501` and the stamp stays. Clearing with no stamp succeeds with no change.
10. `private.bill_money_fingerprint`, `private.bill_deletable` and `private.settled_bill_retention` aren't executable by `public`, `anon` or `authenticated`. The three public functions are executable by `authenticated` only.
11. The T1 header records the contract F field check (every `SplitInput` / `SettleLedger` field and where it is in the jsonb) and the C4 flag finding.
12. `docs/before-production.md`, edited in T1: (a) a deploy-order line: the app reads `bill_settle_status`, so T1 ships before the app build (the app fails closed: no row, no warning, no stamp); (b) "The stamp is honor-system" (R2); (c) §6 privacy: "Settled bills are deleted 30 days after the app first sees them settled; a bill nobody opens after it's settled isn't stamped and stays" (R3), for the privacy policy; (d) the existing "Activity log retention" item gets a dated note that settled bills' events now go with the bill.

### Database: `delete_bill` (T2, pgTAP)
13. The host of a settled 2-person bill, passing the status fingerprint, gets success. Afterwards there are 0 rows for that bill in `bills`, `line_items`, `bill_participants`, `claims`, `bill_events`, `bill_seen`, `bill_payments`, `bill_payment_flags`, `bill_payers`, `bill_not_part` and `bill_settled`. Another bill of the same people is untouched (same row counts).
14. A guest participant, a non-participant, signed out, an unknown id and a null id each get `42501`; `anon` can't execute it.
15. A retry after a successful delete, by the same host, gets `42501` (the bill is gone; the app treats it as done, criterion 39).
16. Refusals with the check order: a group bill → `in_group` (before the fingerprint); a stale fingerprint on an unsettled bill → `bill_changed` (before contract C); a fresh fingerprint on an incomplete bill → `not_settled`; all-$0 → `not_settled`; stale split → `not_settled`. Nothing is deleted on any refusal.
17. A one-person settled bill (host alone) deletes (manual delete doesn't apply C6).
18. A fully loaded bill deletes cleanly: split payers, payments in both directions, a pay-back, a flag (if C4 isn't kept), claims with parts, a claimed discount row, seen rows, events of every kind, a not-part row. 0 rows left (as 13). No trigger was disabled (the body has no `session_replication_role` and no `disable trigger`).
19. `bill_participants_reset_payer` ran and wrote nothing during that delete: no `payers_changed` event survives (there's no bill), and the delete didn't raise.
20. Lock order on the body: the host read comes before any lock; `FOR UPDATE` on `bills` comes before the checks of rows 3–6. The header has the contract L walk naming every path it checked, including the account-deletion cascade.
21. `delete_bill` writes no row in any table other than the deletes (no event, no group row).
22. After a delete, `join_bill` with the bill's join code gets `P0002` (the existing `invalid_code`), and `my_bills()` for every former participant lacks the bill.

### Database: purge and pg_cron (T3, pgTAP; the function is called directly)
23. A due bill (stamp backdated to `now() - interval '30 days'`, fingerprint current, contract C ok with `p_for_auto`) is deleted by `private.purge_settled_bills()`, which returns 1. 0 rows left (as 13).
24. Boundary: a stamp at `now() - interval '30 days' + interval '1 second'` isn't deleted; exactly `30 days` is.
25. A due stamp whose fingerprint no longer matches (a payment was undone after stamping) isn't deleted; its stamp row is removed; the bill and its payments are unchanged.
26. A due stamp on a bill that now fails contract C isn't deleted, for each of: incomplete (an unclaimed row inserted as superuser with the stamp's fingerprint rewritten to match, so only contract C can refuse), one participant left, and a group bill (fixture attached as superuser, fingerprint rewritten). These use the same rows as criterion 8.
27. A stamp that is due but whose bill is locked by another transaction is skipped (`SKIP LOCKED`; checked on the body text, since pgTAP has one session) and the function returns without waiting.
28. The per-bill exception block: a forced `40P01` / `55P03` in one bill (checked on the body text) doesn't stop the loop; with two due bills where the first is made to fail (e.g. a test-only trigger raising `55P03`, dropped after), the second is still deleted.
29. The run cap: 501 due bills → 500 deleted in one call, 1 left (starting value; if the engineer changes it, the test follows the constant).
30. Not executable by `public`, `anon`, `authenticated` or `service_role`.
31. The purge writes no event and touches no bill that isn't due.
32. The `bill_events_append_only` guard still refuses a direct `delete from bill_events` for a live bill as `postgres` (the purge added no exception).
33. A live, unstamped, settled bill is never deleted, however old (`created_at` backdated a year).
34. `pg_cron` is installed (`pg_extension` row), and `cron.job` has exactly one row named `splitit-purge-settled-bills` with schedule `17 9 * * *` and command `select private.purge_settled_bills()`, owned by `postgres`. Re-applying the schedule statement leaves one row.
35. `docs/before-production.md`, edited in T3: (a) "Turn on pg_cron in the hosted project" with the verify step and the push note (the extension and job arrive with the migration); (b) `cron.job_run_details` grows forever: add a cleanup (a second job deleting rows older than 30 days) or accept; (c) deleted bills stay in Supabase backups for the backup window *(verify the hosted plan's window)*; mention in the privacy policy; (d) the account-deletion deadlock class now includes `delete_bill` and the purge (participant row vs bill); the purge catches it per bill, `delete_bill` reads `busy`.

### lib (T4, Jest)
36. `billSettled` gives exactly S1–S15, built through the shared settle fixtures and `ledgerSettlePlan`, not hand-built plans. `mayStampSettled` gives `false` on every criterion-8 row where SQL says `not_settled` or `too_few_people`, and on a group bill, and `true` on the `ok` rows that are also fully paid (shared fixture rows in `test-utils/`). A test spies that it calls `balanceFor`; the reviewer checks it has no `+`/`-` on cents.
37. Wrappers: `deleteBill(id, fp)` calls `supabase.rpc('delete_bill', { p_bill_id, p_fingerprint })` with exactly those keys; `stampBillSettled` and `clearBillSettled` and `fetchBillSettleStatus` likewise name exactly their keys. A non-uuid id → `not_allowed` and a malformed fingerprint → `bill_changed`, both with no request. Mapping: `42501` → `not_allowed`; `22023` with `in_group` / `bill_changed` / `not_settled` / `too_few_people` → that error; other `22023` → `network`; `40P01`, `40001`, `55P03` (returned or thrown) → `busy`; timeout after 15 s → `network`; a thrown non-error → `network`. No server text in any result. The status parser rejects (→ `network`) a missing or uppercase fingerprint, a non-boolean `stamp_current`, and a `delete_after` that isn't a valid timestamp when `stamp_current` is true (or isn't null when it's false). The app never checks the 30 days itself; the retention lives only in SQL.
38. `useBillDeletion`: (a) settled, 2 people, no stamp → one `stamp_bill_settled` with the status fingerprint; (b) settled, stamp current → no stamp call; (c) not settled, stamp present → one `clear_bill_settled`; (d) 1 person or a group bill → never stamps; (e) a status read that lands after the bill id changed is dropped; (f) a stamp error shows nothing and isn't retried until the next load version.
39. `deleteConfirmBody` for 1, 2 and 4 people gives B4 word for word (`you`, `both of you`, `all 4 people`). `deleteAfterText` gives `Dec 28` for a same-year date and `Jan 2, 2027` across a year *(match `formatShortDate`'s real output; reword if it differs)*, in the device time zone, tested in two zones.
40. `useBill`: `not_found` after `ready` → `{ status: 'deleted' }`; on first load stays `not_found`; a `network` error from `ready` keeps `ready`.
41. `billDeletedNotice`: `take` returns once then null; another user id gets null without consuming it.
42. Grep: `grep -rnE "\.select\(\s*\)|\.select\(\s*['\"]\*['\"]\s*\)" lib/billDeletion.ts lib/useBillDeletion.ts` prints nothing (the files don't exist on 2026-11-28; the same pattern over `lib/` matched only a comment in `lib/activityFeed.ts`).

### Screens (T5, T6, Jest router tests in new files; web and native paths)
43. Host, settled: `Delete bill` is the last host action, danger colour, hint B1. Host, not settled: disabled with B2's caption as visible text and B2's label; on web the element has `aria-disabled="true"` or `disabled` *(verify which react-native-web gives)*. A guest: no row. A group bill: no row. Status failed: no row.
44. Tapping it opens `ConfirmDialog` with B3, B4 (from the participant count), B5. Cancel, Escape, Android back and a scrim tap close it with no call; not while the call is in flight. Focus lands on the title.
45. Double tap on `Delete bill` sends one `delete_bill`. On success: `setBillDeletedNotice({ createdAt, userId })`, then `router.replace('/')` exactly once. The fingerprint sent is the one from the newest status read at the moment of the tap (a status refetch while the dialog is open changes it).
46. Refusals: `bill_changed` → dialog closes, B8 shows, refetch starts; `not_settled` → B9; `in_group` → B10; `busy` → B7 in the dialog, button re-enabled, nothing navigates; `network` → B6, dialog stays open, retry possible; `not_allowed` from the dialog → treated as done: navigate Home with the notice once (the retry-after-lost-answer case, criterion 15). No unhandled rejection.
47. A refetch that turns not settled while the dialog is open closes it and shows the disabled row (race: someone taps Undo).
48. B11 shows for every participant when the status says `stamp_current`, with the date from `delete_after`; not shown when false or when the status failed. It's plain text with no colour beyond muted (user's colour rule, lesson 2026-11-28), and it's in the screen-reader order after the totals.
49. `{ status: 'deleted' }` on the bill screen and on Settle shows B12 and `Go home` (`router.replace('/')`); no bill data is shown.
50. Home shows B13 once after `setBillDeletedNotice`; Dismiss hides it; it doesn't come back on refocus; another user never sees it.
51. Grep: `grep -rn "Alert\.alert(" "app/(app)/bills" components/DeleteBillRow.tsx components/BillDeleteWarning.tsx components/BillDeletedState.tsx components/BillDeletedNotice.tsx lib/billDeletion.ts` prints nothing (the Grep tool found no match under `app/(app)/bills` on 2026-11-28; the new files don't exist yet).
52. Grep positive control: `grep -rn "'This bill was deleted'" lib/billDeletion.ts` prints exactly one line, and `grep -rn "This bill was deleted" app components` prints nothing (on 2026-11-28 the Grep tool found the string in no file under `app`, `components` or `lib`, so the first grep goes from 0 to 1).
53. The reviewer checks from `git diff` that `app/(app)/(tabs)/index.tsx` changed only by one import and one `<BillDeletedNotice />` line, that `lib/bills.ts` didn't change, and that no 52-owned feed file changed.

### Live check (T8, local stack, throwaway users A host and B guest, esbuild harness)
54. A and B on a bill; B pays in full through `markPaid`. A's `billSettled` is true; A's stamp succeeds; B's status shows `stamp_current`. B taps Undo (`unmarkPaid`): status shows `stamp_current = false`; A's next load clears the stamp.
55. Race: A reads status; B pays a difference; A's `deleteBill` with the old fingerprint returns `bill_changed`; the bill is still there.
56. In-flight race: in two psql connections, B holds `begin; select mark_paid(...)` open while A calls `delete_bill`. Either A waits and then gets `bill_changed`, or B's statement waits and then fails with its not-found answer. The bill never ends up deleted with B's payment committed. Record which.
57. Purge: backdate the stamp by 30 days as superuser, call `private.purge_settled_bills()`, and check B's `my_bills()` lacks it and B's `fetchBill` returns `not_found`.
58. Cleanup leaves 0 rows of the run in every table.

### User checks (for the user; QA reports them as "for the user")
59. **User check, hosted pg_cron (before pushing T3):** run the SQL in "Hosted verify step" for `ocfsimrryuuauybicbug`. One row: OK to push when you choose. No row: tell the main session (fallback).
60. **User check, web:** at http://localhost:8081 (local stack), as the host of a settled test bill, check the warning line, open `Delete bill`, check the dialog (title, body, red button, Escape, light and dark), confirm, and land on Home with `Your bill from <date> was deleted.`
61. **User check, second browser profile:** with the guest's window on the bill, after the host deletes, refocus the guest's window: it shows `This bill was deleted` and `Go home`.
62. **User check, phone (blocked until the phone can reach Supabase):** a development build reaching the backend through the Mac's LAN IP (with matching OAuth redirect URLs in `supabase/config.toml`) or the hosted project; `127.0.0.1` is the phone itself. Repeat 60; VoiceOver lands on the dialog title; the dialog fits at the largest text size.

---

## Decisions (logged in `docs/decisions-to-review.md` § "2026-11-28 · Delete settled bills")
| ID | Decision | Picked | Alternatives | Status |
|---|---|---|---|---|
| DSB-1 | Hard delete or hide-for-me | Hard delete for everyone, like groups (ADR 0027) | "Remove from my list" per person | **Open (Q2)** |
| DSB-2 | Who deletes by hand | The host only | Any participant (as groups) | **Open (Q1)** |
| DSB-3 | What "settled" is | Contract S: complete plan, every participant's `balanceFor` 0/0 (1¢ tolerance inside it) | A new SQL copy of shares | Open |
| DSB-4 | One-person bills | Manual delete yes; never auto-deleted (C6) | Treat like any bill | **Open (Q3)** |
| DSB-5 | Clock start | First stamp: when a screen first shows it settled (`now()`) | The last payment's `recorded_at` | **Open (Q6)** |
| DSB-6 | Reset | No clock to reset: any money change breaks the fingerprint; a re-settle restarts 30 days | Triggers that clear a `settled_at` column on every write | Open (engineering) |
| DSB-7 | Clearing a stamp | Any participant, no fingerprint (only delays a delete) | Fingerprint-checked clear | Open |
| DSB-8 | How auto-delete runs | `pg_cron`, daily 09:17 UTC, private function, SKIP LOCKED, 500 per run | Lazy delete on app open; Edge Function on a schedule | **User decision (relayed, 2026-11-28)** |
| DSB-9 | DB safety for auto-delete | The app's stamp + fingerprint re-check + contract C under the lock | Trusting the stamp alone; a SQL copy of the split math | Open |
| DSB-10 | Warning | One muted line on the bill screen for everyone: "…will be deleted after <date>." | Also Home rows, Settle, a Home notice | **Open (Q5)** |
| DSB-11 | Negative "settle outside the app" shares | Count as settled (the app can't track them) | Never auto-delete such bills | **Open (Q4)** |
| DSB-12 | Feed line tapped after a delete | The bill screen's existing not-found copy; no 52 file changes | `?from=feed` "This bill was deleted" as groups | Open |
| DSB-13 | Confirm wording | "This can't be undone." (the user's group choice) | "You can't undo this in the app." | Open |
| DSB-14 | Retry after a lost answer | `42501` from the dialog = done: go Home with the notice | Show an error | Open |
| DSB-15 | Where stamping runs | Bill screen and Settle (after each ready load) | Also Home (more calls in 96's Home and its call-log tests) | **Open (Q7)** |
| DSB-16 | Retention and schedule values | 30 days (user), 09:17 UTC, 500 per run (starting values) | — | Starting values |

## Risks
- **R1 · The stamp's fingerprint is read after the screen's data.** `fetchBill` isn't one snapshot (before-production §6 "Not one snapshot"), and the status read comes after it. A change in that gap could be stamped as settled. It heals: the change's broadcast or the next focus refetch runs `billSettled` again and clears the stamp, and the warning line shows to anyone who opens the bill for 30 days. A single-statement `bill_snapshot` RPC returning data and fingerprint together would close it (before-production upgrade path).
- **R2 · The stamp is honor-system.** A modified client can stamp an unsettled bill that passes contract C (complete, payers valid). If nobody opens it for 30 days, it's deleted with money still owed. Same class as ADR 0027 A2.7, accepted for groups. The host can already delete such a bill by hand only through the same check.
- **R3 · Some settled bills are never stamped**, if nobody opens the bill or Settle after the last payment (for example the payer marks it from Home's flow and nobody reopens it). They stay forever. Q7 (stamp from Home) closes most of it.
- **R4 · New infrastructure.** First extension and first scheduled job. If it silently stops, bills just stay (fail safe). `cron.job_run_details` grows (35b).
- **R5 · Deadlock class.** `delete_bill` and the purge hold the bill, then participant rows; account deletion's reset-payer trigger holds a participant row, then the bill. Account deletion isn't built; listed (35d).
- **R6 · Deploy order.** The app reads the new status RPC (12a); T3 needs pg_cron on the hosted project (59).
- **R7 · Contract F might miss an input** of the split math, so a change that moves money wouldn't break the stamp. T1's field check (criterion 11) and criterion 6 cover it.

## Open questions (only the user can decide; each has a default the spec builds)
- **Q1. Who can delete a settled bill by hand?** *Default: the host only.* Hosts create and edit bills; guests' paid bills already drop off their Home. Alternative: any participant, as for groups.
- **Q2. Delete for everyone, or "remove from my list"?** *Default: for everyone (hard delete),* the same as groups. "Remove from my list" would be a per-person hide with no data removed, and wouldn't help privacy.
- **Q3. One-person bills** (only the host is on it): *Default: the host can delete it, but it's never auto-deleted,* because friends may not have joined yet. Alternative: auto-delete it 30 days after it's fully claimed.
- **Q4. A bill where someone's share is negative** ("Sam owes you $1.00. Settle that outside the app"): *Default: counts as settled once everything else is paid,* because the app never tracks that money. Alternative: such bills are never auto-deleted.
- **Q5. Where the warning shows.** *Default: one line on the bill screen ("Everyone has paid. This bill will be deleted after Dec 28.")*. Alternatives: also on Home's Settled rows, or a Home notice a few days before.
- **Q6. When the 30 days start.** *Default: when someone's screen first shows the bill as settled* (in practice, right after the last payment). Alternative: the last payment's time, which could delete a long-settled old bill soon after this ships, with little warning.
- **Q7. Bills nobody reopens after the last payment** stay forever. *Default: accept for now.* Alternative: Home also stamps settled bills it already reads (more work in Home, splitit-app-96's file).
- **Q8. Hosted push.** pg_cron and the job go live on the hosted project only when you push the T3 migration. *Default: push in the same sitting as the app build that reads the status RPC,* after check 59.
- **Q9. Deleting bills that aren't settled** (an abandoned bill). *Default: not built.*
