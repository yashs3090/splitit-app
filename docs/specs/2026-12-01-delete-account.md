# Delete account (in-app)

Spec date: 2026-12-01. Product-manager. Builds on [ADR 0015](../learning/decisions/0015-settling-one-payer-self-reported-marks.md) (settling, payer reset on deletion), [ADR 0022](../learning/decisions/0022-groups.md) (groups; GR-26), [ADR 0023](../learning/decisions/0023-several-payers.md) (ledger; WP-16 / A-18 "lost" payments), [ADR 0024](../learning/decisions/0024-sent-via-venmo-and-payment-methods.md) (methods `venmo | cash | other`), [ADR 0026](../learning/decisions/0026-usernames.md) (UN-16), [ADR 0027](../learning/decisions/0027-delete-group.md) (hard delete, `ConfirmDialog`, `busy`), and the Sign in with Apple work on `feat/sign-in-with-apple` (ADR 0028, still a stub). The ADR for this work is **"the account-deletion ADR"**. The main session hands out its number. `docs/setup/sign-in-with-apple.md` doesn't exist yet, so nothing here cites it.

**Why now.** App Store Guideline 5.1.1(v) requires in-app account deletion for any app that creates accounts. The app is being resubmitted, so the scope is kept tight.

## The user's requirement (2026-12-01, verbatim)
> "if they delete account without settling up show they have unsettled amounts, and if they go ahead then they can delete- the unsettled bills will be on user profile anyway - in activty for those bills and groups it should show that user left it. if they dont have any unsettled/unclaimed bills or groups then show confirm you want to delete you account button and they can delete"

## User decision (2026-12-01, relayed by the coordinator; the main session confirms it in the build summary, per lesson 2026-11-28 "A relayed message…")
Reply to "keep their bill records but strip the personal data; the name becomes 'Deleted account'; email, Venmo and username go": **"yes i like this makes it easier even if amount owed"**. Binding for this spec:
- **UD-1** Anonymise and keep the records (option A/B below, combined as a "tombstone").
- **UD-2** The deleted person's claims, shares, payments and marks all stay, **even when money is still owed to or by them**.
- **UD-3** They show as **"Deleted account"**.
- **UD-4** Email (the auth user), Venmo username and username are removed.

## Interpretation (confirmed by the user's words above)
- **Entry point:** Profile → `Delete account`.
- **Nothing open** (contract O finds no item): a plain confirm with a short explanation and a destructive `Delete account` button.
- **Something open:** first a list of what's open, with each bill or group, the amount and the direction (`You owe` / `You're owed` / `Items to claim`). The person can still continue to the confirm and delete.
- **After deletion:** every bill and group keeps the person's claims, shares, payments and marks, so nobody else's totals change. Their Activity shows that the person left.

---

## Providers, accounts and costs
| Service / account | Needed for | Setup cost |
|---|---|---|
| Supabase (local stack and hosted project) | migrations, pgTAP, live check | None new |
| Postgres `DELETE` on `auth.users` for the function owner (`postgres`) | the SQL-only delete (recommended, Q1) | None. **Verify on hosted before pushing** (criterion 60). Supabase's April 2025 auth-schema restriction lists destructive DML only on the auth *migration* tables, and still allows triggers on `auth.users` (changelog 34270). |
| **Only if Q1 = Edge Function:** a Supabase Edge Function `delete-account` | deleting the auth user with the service role, and optionally revoking Apple tokens | Free tier covers it *(verify current Edge Function quota)*. It **is a backend** (ADR 0010 says none), so it's the user's decision |
| **Only if Q2 = programmatic Apple revocation:** a Sign in with Apple private key (`.p8`), its Key ID and the Team ID, stored as Edge Function secrets | Apple `/auth/token` + `/auth/revoke` (needs a client-secret JWT signed with that key) | Free with the Apple Developer Program membership the App Store already needs ($99/yr). Never in the app or `EXPO_PUBLIC_*` |
| Apple Developer Program | App Store resubmission (already planned) | Already needed |

No new secret is needed for the recommended path (Q1 = SQL, Q2 = manual Apple revocation).

## Goal
A signed-in person can delete their SplitIt account from Profile, in the app, in under a minute. If they have unsettled or unclaimed bills or groups, they see those first. Once deleted, their sign-in and personal data are gone, and every bill and group they shared still adds up exactly as before for everyone else.

## In scope
- DB: the profile tombstone (`profiles.deleted_at`, no FK from `profiles` to `auth.users`), `private.tombstone_account`, a `BEFORE DELETE` trigger on `auth.users`, `public.delete_my_account()`, the `account_deleted` event kind on bills and groups, sole-member bills and groups deleted outright, a `deleted` flag on group snapshot members, deleted accounts left out of "People you've split with", and the reserved "Deleted account" name.
- lib: the open-items check (contract O, reusing `balanceFor` and `groupMath`), the `deleteMyAccount` wrapper, copy, the one-shot sign-in notice, clearing this user's data on the device, deleted flags in the bill and group parsers, Settle copy for a deleted person, and Activity lines.
- Screens: the Profile row, a `/delete-account` screen (every state), the sign-in notice, the Settle and group copy for a deleted person, and leaving deleted members out of new-expense pickers.
- `public/privacy.html` and `docs/before-production.md`.

## Out of scope (cut)
- A way for a payer to clear a debt a **deleted account owes them** on a bill (Q3). Groups already allow it (below).
- Handing a deleted host's bill to someone else. Items, extras and payer on such a bill are frozen (DA-6).
- Programmatic Apple token revocation, unless the user picks it (Q2).
- Re-authentication before deleting (Apple allows it but doesn't require it).
- Purging tombstones when nothing references them any more (before-production item).
- Retiring the deleted username forever (Q4; the default releases it, as UN-16).
- Push or email notices to the people on shared bills.
- A delayed or "scheduled" deletion. It's immediate.
- Blocking a deleted person's still-valid access token (risk R2; before-production).

## Files owned by other sessions (check current owners with the main session before T5–T8)
- `feat/sign-in-with-apple` has uncommitted changes in `lib/displayName.ts`, `lib/profile.ts`, `components/ChooseUsername.tsx`, `app/(app)/_layout.tsx`, `test-utils/jestSetup.ts`, and new `lib/appleSignIn.ts`, `lib/useDisplayNameStatus.ts`, `components/ChooseDisplayName.tsx`. **T5 edits `lib/displayName.ts`; land it after the Apple work is committed, or coordinate.** Don't reformat; edit exact strings (lessons 2026-11-28).
- Earlier specs gave `lib/bills.ts`, `lib/settleView.ts`, `app/(app)/bills/[id]/settle.tsx`, `app/(app)/(tabs)/index.tsx` to splitit-app-96, and the feed files (`lib/activityFeed.ts`, `lib/feedText.ts`, `lib/feedView.ts`) to splitit-app-52. If those sessions are still live, announce each edit first (file, change, why) and list the tests that assert those screens' copy or call logs.

---

## The data design

### What deletion does today (from the migrations; checked 2026-12-01)
Every user foreign key points at `public.profiles`, and `profiles.id` references `auth.users on delete cascade` (`20261119055012_init_profiles.sql:8`). Deleting the auth user therefore deletes the profile and then:

| FK (migration) | On delete | Effect today |
|---|---|---|
| `profiles.id → auth.users` (init_profiles) | cascade | profile gone |
| `bills.host_id → profiles` (bills_claims:30) | cascade | **every bill they host is deleted for everyone** |
| `bill_participants.user_id → profiles` (bills_claims:102) | cascade | their rows go, and so do `claims` (bills_claims:133), `bill_payments`/`bill_payment_flags` from/to them (bill_payments:118-150), `bill_seen`, `bill_not_part` → **other people's shares change** |
| `bill_payers (bill_id,user_id) → bill_participants` (who_paid:145) | no action | handled by `private.bill_participants_reset_payer` (BEFORE DELETE): the bill goes back to the host, and their payments are counted as `lost` (A-18) |
| `bills (id,payer_id) → bill_participants` (settle_payer:49) | no action | the same trigger resets the payer |
| `line_items.split_set_by → profiles` (bills_claims:79) | set null | |
| `bill_events.actor_id → profiles` (bill_events:33) | set null | lines read "Someone" |
| `groups.created_by → profiles` (groups:176) | set null | |
| `group_members.user_id → profiles` (groups:186) | **restrict** | **deletion fails for any group member** (GR-26) |
| `expenses (group_id,payer_id / created_by) → group_members` (group_expenses:264-267) | restrict | blocks it too |
| `expense_shares (group_id,user_id) → group_members` (group_expenses:287) | restrict | blocks it too |
| `group_payments` from/to/recorded_by `→ group_members` (group_payments:132-137) | restrict | blocks it too |
| `group_events.actor_id → profiles` (groups:210) | set null | |
| `group_hidden` (group_id,user_id) → group_members | cascade *(verify in groups.sql)* | |
| `bills.group_id → groups` (group_bills:133) | restrict | |
| `sent_via_venmo` columns | no FK on purpose (sent_via_venmo:42) | |

So today deletion either fails (for a group member) or silently rewrites other people's bills. Both break UD-2.

### Options
- **(A) Anonymise in place, keeping the FKs.** Not possible as is: `profiles.id` is the primary key and also the FK to `auth.users`, so it can't be "set null", and with cascade the row can't outlive the auth user.
- **(B) One shared tombstone profile** that every row is re-pointed to. This rewrites the PKs of `bill_participants`, `claims`, `group_members` and others, merges two deleted people on one bill into one, and touches every money row. Rejected.
- **(C, recommended) Tombstone in place:** keep the person's own `profiles` row and its id, so nothing in `public` changes, and **drop only the FK `profiles.id → auth.users`**. In one transaction, the profile is anonymised and the auth user is deleted. This is A's "anonymise" with B's "rows keep pointing at a profile", without moving any row.
- **(D) Edge Function + `auth.admin.deleteUser`:** this only changes *who* deletes the `auth.users` row. It needs C (or something like it) underneath, or the cascade problems above remain.

**Why C.** No money row is written, so UD-2 ("nobody else's totals change") holds by construction, and pgTAP can check it byte for byte. The restrict FKs in groups stop mattering, because no profile or member row is deleted. The auth user (email, Apple/Google identities, sessions, refresh tokens) really is deleted, which is what 5.1.1(v) asks for ("delete the entire account record, along with associated personal data"). Apple also says "If … you're required to retain some user information, let people know what will and won't be retained". The confirm copy and the privacy policy say exactly what stays. That data stays because it's other people's financial record, and it no longer carries a name. *This is our reading. Apple also says people expect shared content to be deleted, so the user should know the trade-off; it's the user's decision UD-1.*

### Contract T: the tombstone (defined once; T1/T2 implement it, T5/T6 read it)
After `private.tombstone_account(uid)`:

| Thing | After deletion |
|---|---|
| `auth.users` row (email, metadata) and Supabase's `auth.identities`, `auth.sessions`, `auth.refresh_tokens`, `auth.mfa_*` rows | deleted *(identities/sessions go by Supabase's own FKs; verify each count is 0 in pgTAP)* |
| `profiles` row | **kept, same id**. `display_name = 'Deleted account'`, `username = null`, `username_locked_at = null`, `venmo_username = null`, `venmo_prompt_dismissed_at = null`, `deleted_at = now()` |
| bills where they are the **only participant** | deleted (cascade). Nobody else is on them |
| groups where they are the **only member** | deleted with everything in them, through `private.delete_group_rows(g)`, the order `delete_group` uses today (`20261128100232_group_delete.sql:523-528`), which T2 moves into that helper so there is one copy |
| every other bill (including group receipts) | unchanged, plus one `bill_events` row `kind = 'account_deleted'`, `actor_id = uid`, `details = {}` |
| every other group | unchanged, plus one `group_events` row `kind = 'account_deleted'`, `actor_id = uid`, `details = {}` |
| `bill_participants`, `claims` (incl. `parts`), `line_items`, `bill_payers`, `bills.payer_id`, `bill_payments`, `bill_payment_flags`, mark columns, `bill_not_part`, `group_members`, `expenses`, `expense_shares`, `group_payments`, `split_set_by`, `actor_id`s, `groups.created_by` | **unchanged** |
| `bill_seen` (their read state) and `group_hidden` (their hide choice) | deleted (private usage data; nobody else reads it) |
| `private.bill_participants_reset_payer` | doesn't fire (no participant row is deleted). A deleted payer stays the payer |

- **Idempotent:** calling it for a uid whose profile already has `deleted_at` does nothing.
- **One implementation, two callers:** `public.delete_my_account()` (the app) and the `BEFORE DELETE` trigger on `auth.users` (dashboard, `auth.admin.deleteUser`, an Edge Function if Q1 picks one). Every path gives the same result.
- **Reserved name rule N (one rule, both sides):** a live profile (`deleted_at is null`) may not have a display name equal to `Deleted account`, compared trimmed and case-insensitive.
  - DB: check constraint `profiles_display_name_not_deleted_label`: `deleted_at is not null or display_name is null or lower(btrim(display_name)) <> 'deleted account'`.
  - lib: `validateDisplayName` returns `{ ok: false, reason: 'reserved' }` for the same.
  - `handle_new_user` maps a reserved metadata name to null, so Google or Apple sign-up never fails on it.
  - Boundary rows (both sides): `Deleted account` ✗, `deleted ACCOUNT` ✗, `  Deleted account  ` ✗, `Deleted accounts` ✓, `Deleted account.` ✓, `Deleted  account` (two spaces) ✓ in DB; lib normalizes it to one space first, so ✗ in lib (the stored value is always lib-normalized). Record this in the test.

### Contract D: `public.delete_my_account() returns void`
`security definer`, `set search_path = ''`, owner `postgres`, EXECUTE for `authenticated` only (revoked from `public`, `anon`, `service_role`). Checks, in order:

| # | Condition | Result |
|---|---|---|
| 0 | `auth.uid()` null | `42501 not_allowed` |
| 1 | the caller's profile has `deleted_at` set | success, no write (a retry after a lost answer, still holding the old token) |
| 2 | no profile row for the caller | `42501 not_allowed` |
| 3 | `delete from auth.users where id = auth.uid()` → the trigger runs `private.tombstone_account` | success |
| 3b | that delete removed 0 rows (no auth user, but a live profile; shouldn't happen after this migration) | call `private.tombstone_account(uid)` directly, success |

- Deadlock or serialization errors (`40P01`, `40001`, `55P03`) propagate, and lib maps them to `busy` (A3 of the delete-group spec).

**Lock order inside `tombstone_account` (contract L; T2 writes the walk into the header, per lesson 2026-11-27 R5):**
1. The caller's groups, by ascending id. A sole-member check is made under `FOR UPDATE`. Other groups take `FOR KEY SHARE`, the lock their event insert takes anyway.
2. Their bills, by ascending id. The sole-participant check is made under `FOR UPDATE`, so a concurrent `join_bill` either lands first (then the bill isn't sole and is kept) or waits and then finds no bill. Others take `FOR KEY SHARE`.
3. Their `profiles` row (`FOR NO KEY UPDATE` through the UPDATE; no key changes, so no conflict with FK `KEY SHARE` locks).
4. The `auth.users` delete (the caller's own row).

Groups before bills is the rule `delete_group` and `leave_group` follow, so the "account deletion vs group locks" cycle in `docs/before-production.md` §6 can't occur. No participant row is deleted, so the payer-reset deadlocks (M3 R9, `set_not_part`) can't occur either. The walk lists every function that locks a group, a bill or a profile (including `delete_group`, `leave_group`, `join_bill`, `join_group`, `set_username`, `mark_paid`, `set_payer`, `update_bill`, `set_not_part`) and checks each against this order. If it finds a cycle, T2 stops and reports it.

**Guards on the tombstone:**
- A new `BEFORE UPDATE` trigger `profiles_deleted_frozen` raises `42501 account_deleted` on any update to a row whose `OLD.deleted_at` is set, for every role. Its name sorts before `profiles_username_lock`; the header proves it.
- `private.guard_username_lock` is re-created with one exception: a change that sets `deleted_at` (old null → new not null) may clear `username` and `username_locked_at` when `current_user` is the owner of `private.tombstone_account`. Everything else stays as it is.
- `username` drops `NOT NULL` and gains the check `profiles_username_present`: `username is not null or deleted_at is not null`.

### Contract O: "open items" (lib only, no new money math)
`openItems(myId)` in `lib/accountDeletion.ts` returns `{ status: 'ok'; items: OpenItem[] } | { status: 'error' }`, where `OpenItem = { kind: 'bill' | 'group'; id; label; state: 'owe' | 'owed' | 'to_claim' | 'unfinished'; cents: number | null }`.

**Bills** (every bill the caller is on with `group_id is null`, **not** capped at Home's 20):
1. Ids come from `bill_participants`, `.select('bill_id').eq('user_id', myId)` with an exact count and the `isCutOff` guard, then `bills` `.select('id, group_id, created_at')` filtered to `group_id is null`.
2. `fetchSettleData` is called in batches of `SETTLE_DATA_MAX_BILLS`, and each plan is built **exactly as Home's `settleFactsOf`** (`ledgerSettlePlan(splitInputFor(data, data.claims), { payerId, payers, payments, flags }, { allowEarly: true })`). T5 moves that call into one exported lib function that Home and O both use; it isn't copied.
3. `b = balanceFor(plan, myId)`:
   - `b.known && b.owesCents > 0` → `owe`, cents = `owesCents`;
   - else `b.known && b.owedCents > 0` → `owed`, cents = `owedCents`;
   - else `!b.known && plan.status === 'blocked'` → `to_claim`;
   - else `!b.known` (`blocked_all_zero`, `blocked_payers`, `blocked_bad_payer`) → `unfinished`;
   - else not open.
   - The order puts `owe` first when both are > 0 (possible across two payers). The row shows the `owe` amount and the `owed` amount on a second line (copy C-O5).

**Groups** (`listMyGroups`, hidden included, then `fetchGroupSnapshot` per group):
- `net = viewerNet(snapshot, myId)`;
- `!isSettledUp(net) && net < 0` → `owe` (−net);
- `!isSettledUp(net) && net > 0` → `owed`;
- else any `waitingLines(snapshot, myId, nameOf)` with `needsMe` → `to_claim`;
- else not open.

**Tolerances (inherited, not new):** a bill is open at 1¢ (balanceFor has no forgiveness). A group isn't open at ±1¢ (`isSettledUp`, `GROUP_IGNORE_CENTS` = 1, GR-3). Boundary rows in criteria 34–35.

- **Order:** `owe`, `owed`, `to_claim`, `unfinished`; within each, groups first, then bills by `created_at` descending. The ordering lives in the view model, not in shared helpers (lesson 2026-11-27).
- **Failure:** any read failing, timing out (`ACCOUNT_REQUEST_TIMEOUT_MS` = 15 s, starting value) or cut off → `{ status: 'error' }`. A partial list is never shown.
- **Labels:** a group → its name. A bill → `rowTitle(summary-shaped { hostId, hostName }, myId)` from `lib/homeSections.ts` plus ` · ` plus `formatShortDate(created_at)`.

O is **advisory**. The DB doesn't check it, because the user allows deleting with open items.

---

## Money rules after deletion (each has a criterion)
- **MR-1** No money input of any bill or group shared with someone else changes (contract T). So every `computeShares` result, every balance and every route is identical, and shares still sum exactly to each bill's total.
- **MR-2** A deleted payer stays the payer. Others who owe them pay outside SplitIt and record it with the existing `I paid … in cash` / `Paid another way` (`mark_paid`, method `cash` / `other`). `mark_paid` checks the payer set, not the payer's profile, so it works unchanged. Nobody can mark it Not received.
- **MR-3** A deleted account that **owes you on a bill**: no new path in this slice (Q3). The amount stays as "owes you". In groups, `record_payment` already accepts a payment recorded by its recipient (`v_uid in (p_from, p_to)`, `20261128100232_group_delete.sql:855`), so a member can record "Deleted account paid me". *Verify whether the group Settle screen offers that today. If it doesn't, Q3 covers groups too.*
- **MR-4** A deleted host's bill: no one can edit items, extras, the split mode or who paid (host-only), or assign items. Others can still claim, unclaim, opt out and mark payments. The join link keeps working (DA-6).
- **MR-5** New money can't name a deleted account through the app: they aren't offered in "People you've split with", new-expense payer or share pickers, or payer pickers. The DB doesn't enforce this, because any member can already write expense shares for anyone, and the host can already assign anyone. Existing expenses that include them stay editable.
- **MR-6** `delete_group` and `canDeleteGroup` are unchanged. A deleted member with a non-zero net blocks deleting the group until others record payments (MR-3).
- **MR-7** The who-paid "lost payments" path (A-18) is no longer reached by account deletion. The trigger stays for any direct participant-row delete.

## Apple token revocation plan
- **Facts.**
  - Apple's revoke endpoint (`/auth/revoke`) needs a refresh or access token **and** a client secret, which is a JWT signed with the developer's Sign in with Apple `.p8` key, so it's server-side.
  - The app's native flow (`lib/appleSignIn.ts`) sends only the identity token to Supabase (`signInWithIdToken`). Neither the app nor Supabase keeps Apple refresh tokens.
  - Supabase's Apple guide says nothing about revoking on delete, and says native-only setups need no `.p8` secret (*checked 2026-12-01; re-check*). So **deleting the Supabase user revokes nothing at Apple.**
  - Apple's TN3194 (2025-10-03): "If you don't have the user's refresh token, access token, or authorization code, you must still fulfill the user's account deletion request". Then: delete the data, "direct the user to manually revoke access", and handle the revoked state.
- **Option M (manual, no backend; recommended for this submission).** Delete as above. For a person whose account had an Apple identity, the success notice on the sign-in screen adds the manual steps (C-S2). The app reads `user.app_metadata.providers` (or `identities`) **before** deleting, *verify the field on the installed supabase-js*.
- **Option P (programmatic; needs Q1 = Edge Function).**
  1. At delete time, the app re-runs `AppleAuthentication.signInAsync` to get a fresh `authorizationCode` (valid about 5 minutes, *verify*).
  2. It posts the code to Edge Function `delete-account`. The function verifies the caller's JWT, builds the client secret (ES256; `iss` Team ID, `sub` the bundle id, `aud` `https://appleid.apple.com`, `kid` Key ID), and exchanges the code at `/auth/token` for a refresh token.
  3. The function calls `/auth/revoke` (`token_type_hint=refresh_token`), then `auth.admin.deleteUser(uid)`. The same trigger runs contract T.
  4. If revocation fails, it still deletes and returns `revoked: false`, and the app shows Option M's steps.
  - *Every endpoint parameter here: verify against Apple's REST API docs at build time.*
- Google needs no revocation step. Supabase deletes the Google identity with the user.

## Privacy policy changes (`public/privacy.html`, T9)
Replace the second "Keeping and deleting information" bullet. Today's text promises things C doesn't do ("removes … the bills you created; your name is removed from activity"), and it says deletion is by email request. The new text:
> You can delete your account in the app: Profile → Delete account. It happens right away. We delete your sign-in, email address, name, username and Venmo username, any bill or group that only you were in, and the record of which bills you opened. On bills and groups you shared with other people, your items, shares, payments and activity stay, so their totals stay correct; there you're shown as "Deleted account". If you signed in with Apple, you can also stop SplitIt using your Apple ID in your iPhone's Settings.

- Update the effective date.
- "Questions or deletion requests" stays.
- If Q2 = P, the Apple sentence becomes "we also ask Apple to revoke SplitIt's access".

## Copy (lib owns every string; screens build none)
| ID | Where | Text |
|---|---|---|
| C-P1 | Profile row (danger text, below Sign out, separated) | `Delete account` (hint `Shows what happens before anything is deleted`) |
| C-L1 | loading | `Checking your bills and groups…` |
| C-F1 | check failed | `Couldn't check your bills and groups. Check your connection and try again.` Buttons `Try again` (primary), `Continue anyway` (ghost) |
| C-O1 | open items heading | `You have unsettled bills or groups` |
| C-O2 | open items body | `If you delete your account, these stay as they are. Other people will still see what you owe or are owed, but you won't be able to settle up in SplitIt.` |
| C-O3 | row state | `You owe $X` / `You're owed $X` / `Items to claim` / `Not finished yet` |
| C-O4 | open buttons | `Continue` (danger-wash), `Back to Profile` (ghost) |
| C-O5 | second line when a bill is both | `and you're owed $Y` |
| C-N1 | confirm heading | `Delete your account?` |
| C-N2 | confirm body | `This permanently deletes your SplitIt sign-in, email address, name, username and Venmo username. Bills and groups only you were in are deleted too.` + paragraph `On bills and groups you share, your items, shares and payments stay so other people's totals don't change. You'll show there as "Deleted account".` + paragraph `You can't undo this.` |
| C-N3 | extra line after open items | `You still have N unsettled bills or groups.` (`1 unsettled bill or group` at N = 1) |
| C-N4 | buttons | `Delete account` (danger), `Cancel` (ghost) |
| C-D1 | deleting | button `Deleting…`, everything else disabled |
| C-E1 | network / timeout | `Couldn't delete your account. Check your connection and try again.` |
| C-E2 | busy | `That didn't go through. Please try again.` (same as `GROUP_ERROR_COPY.busy`) |
| C-E3 | not_allowed (signed out) | `You're signed out. Sign in again to delete your account.` |
| C-S1 | sign-in notice after success | `Your account was deleted.` with `Dismiss` |
| C-S2 | added for Apple accounts (Option M) | `To also remove SplitIt from your Apple ID: open Settings, tap your name, then Sign-In & Security, then Sign in with Apple, choose SplitIt and tap Stop Using.` *(verify the menu path on the current iOS; reword to match)* |
| C-X1 | name of a deleted profile (everywhere) | `Deleted account` (stored; no app mapping) |
| C-X2 | bill Activity | `Someone deleted their account and left this bill` |
| C-X3 | group Activity (and feed) | `Someone deleted their account and left the group` |
| C-X4 | Settle, you owe a deleted payer (replaces `noVenmoOwer`) | `Deleted account can't be paid in SplitIt. If you've paid them another way, record it below.` |
| C-X5 | Settle, a deleted account owes you (replaces `requestNoVenmo` for them) | `Account deleted` |
| C-X6 | display-name error, rule N | `That name is reserved. Try another.` |

---

## Tasks (ordered; each about one pass, under 300 lines changed)

**DB rules for T1–T4:** each migration gets its timestamp when it moves into `supabase/migrations/`. Wrap it in `begin;` … `commit;`. Announce before `npx supabase migration up`, never `db reset`, and run pgTAP one file at a time. Re-create functions from the newest definition (`pg_get_functiondef` against the live DB). Dry runs go through a file with `psql -v ON_ERROR_STOP=1 -f` (lesson 2026-11-28). Each task adds its own `docs/before-production.md` items (lesson 2026-11-27).

### T1 · supabase-engineer · profile tombstone schema
- `supabase/migrations/<ts>_account_tombstone.sql` (new):
  - `profiles.deleted_at timestamptz null`, plus `grant select (deleted_at) … to authenticated`;
  - drop the FK `profiles.id → auth.users` (name it from `pg_constraint`, *verify it's `profiles_id_fkey`*);
  - `username` drop not null plus `profiles_username_present`;
  - rule N's constraint (pre-check: count of live profiles that would fail must be 0, else stop and report);
  - `handle_new_user` re-created from `20261128100019_username_required.sql` (verify newest) with the rule-N mapping;
  - `profiles_deleted_frozen`;
  - `guard_username_lock` re-created with the tombstone exception.
  - Header: client-readable columns now `id, display_name, venmo_username, username, deleted_at`.
- `supabase/tests/database/account_tombstone.test.sql` (new): criteria 1–8.
- `docs/before-production.md`: items (a), (b), (c) of criterion 30.

### T2 · supabase-engineer · tombstone function, auth trigger, `delete_my_account`
- `supabase/migrations/<ts>_account_delete.sql` (new):
  - `bill_events_kind_known` re-created from `20261127140002_who_paid.sql` and `group_events_kind_known` from `20261126082511_groups.sql` (verify newest), each plus `account_deleted`;
  - `private.delete_group_rows(g)`, and `delete_group` re-created to call it (behaviour unchanged);
  - `private.tombstone_account(uid)` (contract T, lock order L);
  - trigger `on_auth_user_deleted` `BEFORE DELETE ON auth.users` calling it;
  - `public.delete_my_account()` (contract D).
  - Header: the L walk, D's check order, "no money row written", and `has_table_privilege('postgres','auth.users','DELETE')` recorded locally.
- `supabase/tests/database/account_delete.test.sql` (new): criteria 9–24.

### T3 · supabase-engineer · reads that know about deleted accounts
- `supabase/migrations/<ts>_account_deleted_reads.sql` (new):
  - `group_snapshot` re-created from `20261128100232_group_delete.sql:316` (verify newest), with `'deleted', p.deleted_at is not null` added to each member object;
  - `people_i_split_with` re-created from `20261127060131_group_bills.sql:774` with `and p.deleted_at is null`.
- `supabase/tests/database/account_deleted_reads.test.sql` (new): criteria 25–27.

### T4 · supabase-engineer · existing tests and seed that assumed cascade
- Update the pgTAP cases that delete `auth.users` and assert the old cascade. Grep on 2026-12-01 found:
  - `bill_events.test.sql:571,584`
  - `bills_rls.test.sql:417`
  - `m2_review_fixes.test.sql:326-328`
  - `profiles.test.sql:366`
  - `sent_via_venmo.test.sql:703`
  - `settle_payer.test.sql:345,370,383`
  - `usernames.test.sql:518`
  - `who_paid.test.sql:587`
- Cases that test `bill_participants_reset_payer` delete the participant row directly as `postgres` (the trigger is about participant deletion). Cases about account deletion assert contract T instead.
- Update `supabase/snippets/seed-demo.sql:44`: deleting demo `auth.users` now leaves tombstone profiles, and re-inserting the same ids would collide. Delete the demo users' rows child-first, profiles last.
- Report each case changed with its old and new assertion (criterion 28).

### T5 · implementer · lib (after T1–T3 are applied locally)
- `lib/accountDeletion.ts` (new):
  - contract O (`openItems`), with the plan builder moved out of Home into an exported function in `lib/homeSections.ts` (or `lib/settle.ts`), used by both;
  - `deleteMyAccount()` → `supabase.rpc('delete_my_account', {})` with `ACCOUNT_REQUEST_TIMEOUT_MS`; errors `not_allowed | busy | network` (`40P01`, `40001`, `55P03` → busy);
  - all copy C-*;
  - `afterAccountDeleted(userId, hadApple)`: clears this user's device-local data (grep `storage` keys: pay method, feed seen, dismissals, answers keyed by user, pending invite, scan session, check-ins) and sets the one-shot notice `{ hadApple }`, then calls `signOutThisDevice()`.
- `lib/accountDeletedNotice.ts` (new): `setAccountDeletedNotice`, `takeAccountDeletedNotice()` (in memory, one shot).
- `lib/displayName.ts`: rule N (`reserved`) and C-X6. **Coordinate with the Apple branch.**
- Tests: `lib/accountDeletion.test.ts`, `lib/accountDeletedNotice.test.ts`, `lib/displayName.test.ts` (rule N rows). Build fixtures through `test-utils/` builders, not raw literals (lesson 2026-11-28).

### T6 · implementer · deleted flags, Settle and Activity copy
- `lib/bills.ts`: `PARTICIPANT_COLUMNS` embed adds `deleted_at`, and the parsed participant gains `deleted: boolean`.
- `lib/groups.ts`: the snapshot member parser requires `deleted` (boolean).
- `lib/settleView.ts`: C-X4 and C-X5 when the payer or ower is deleted.
- `lib/activityText.ts`: C-X2. `lib/groupActivityText.ts` and `lib/feedText.ts`: C-X3 and C-X2 for kind `account_deleted`.
- Expense and payer pickers: leave out `deleted` members (in whichever view model builds them; grep the pickers' sources).
- Fix the shared snapshot and participant fixtures in `test-utils/` for the new required fields.
- Tests next to each file.

### T7 · product-engineer · the delete-account screen and Profile row
- `app/(app)/delete-account.tsx` (new): states L, F, O, N, D, E. Stack header `Delete account`, back label `Back`.
- `components/ProfileScreen.tsx`: the C-P1 row after Sign out, with its own spacing, never the default action.
- `app/(auth)/sign-in.tsx`: renders `takeAccountDeletedNotice()` once (C-S1, plus C-S2 if `hadApple`), as a polite live region with Dismiss.
- `__tests__/deleteAccount.test.tsx` (new), covering web and native paths and both entry routes (`/(tabs)/profile` and `/account`).
- `docs/decisions-to-review.md` § "2026-12-01 · Delete account": every decision made while building.

### T8 · product-engineer · how others see a deleted account
- `app/(app)/bills/[id]/settle.tsx` and `app/(app)/groups/[id]/settle.tsx` render T6's copy. No layout change.
- Group expense screen pickers use T6's filtered list.
- `__tests__/deletedAccountViews.test.tsx` (new).

### T9 · docs-writer · after T1–T8
- The account-deletion ADR (number from the main session): option C, contract T, the SQL-vs-Edge decision (Q1), the Apple plan (Q2). It supersedes ADR 0015 M3-9, ADR 0023 WP-16 for account deletion, and ADR 0022 GR-26.
- Concept notes: `row-level-security.md` (deleted_at column, frozen row), `database-functions.md` (tombstone, auth trigger), `audit-log.md` (actor stays, `account_deleted`), `people-and-membership.md`, `money-and-rounding.md` (MR-1), `auth-and-deep-links.md` (stale token, sign-out).
- `public/privacy.html` (the text above).
- `docs/before-production.md`: criterion 30's remaining items, plus marking §6 "In-app account deletion" as built (pending Q1/Q2), and striking through or updating the M3 R9 deadlock, `set_not_part`, "what deleting does today", "deleting the payer's account", GR-26, the group-lock cycle and A-18 "Payments with a deleted account are removed". Give each a dated note saying what's now true.
- Hand the docs-writer the spec path, "T9", and every file T1–T8 touched (lesson 2026-11-27).

### T10 · qa-tester · after every task, including T9
Criteria 1–58 as written, then 59–60 (live, local stack, esbuild bundle of `lib/accountDeletion.ts`, `lib/bills.ts`, `lib/groups.ts`, `lib/settle.ts`, `lib/groupView.ts`). Then hand over 61–64 as User checks. Cleanup: the run's rows child-first as superuser, **including the run's tombstone profiles**, which `deleteUser` no longer removes. Then count 0 in every table (lesson 2026-11-27). The `live-db-smoke` skill needs that step; propose it at retro.

---

## Acceptance criteria

### Schema and tombstone guards (T1, pgTAP)
1. `profiles` has `deleted_at` (null on a fresh sign-up). No FK from `public.profiles` to `auth.users` remains (`pg_constraint` count 0). `authenticated` can `select('id, display_name, venmo_username, username, deleted_at')` on a co-participant's profile. `authenticated` has no UPDATE grant on `deleted_at`, and an update attempt gets `42501`. `anon` gets `42501` on any select.
2. Rule N, DB side: inserting or updating a live profile to each boundary row of contract T gives the listed result (✗ = `23514` on `profiles_display_name_not_deleted_label`). A tombstone with `Deleted account` passes.
3. `handle_new_user` with metadata `full_name = 'Deleted Account'` creates a profile with `display_name` null, and sign-up succeeds. With `'Hana'` it is unchanged from today.
4. `username` null is refused (`23514 profiles_username_present`) on a live profile and allowed on a tombstone.
5. Any UPDATE of a tombstone's `display_name`, `venmo_username` or `username`, as the owner's own JWT or as `service_role`, raises `42501 account_deleted`.
6. The username guard: a locked username still can't change on a live profile (existing `usernames` tests pass unchanged). The tombstone write can clear it only inside `private.tombstone_account`. A direct `postgres` UPDATE that sets `deleted_at` and clears `username` outside that function is refused.
7. `profiles_deleted_frozen` sorts before `profiles_username_lock` (checked on `pg_trigger` names).
8. The migration is wrapped in `begin;`/`commit;`, and its header lists the readable and unreadable columns.

### Deleting (T2, pgTAP; fixtures: users H (host), P (payer), D (the deleter), O (other))
9. **MR-1, bills (the key check).** Bill X: host H, payer P (D is a co-payer on bill Y), D has claims including a split row (`parts` 2 of 3), a `mark_paid` from D to P, a Not received flag on another pair, a `bill_not_part` row. Before and after D's deletion, the md5 of each of these, ordered by primary key, is **identical**:
    - `line_items`
    - `claims`
    - `bill_participants` (every column)
    - `bill_payers`
    - `bill_payments`
    - `bill_payment_flags`
    - `bill_not_part`
    - the `bills` row (excluding nothing)

    The same holds for bill Y, where D is the **only payer**, and bill Z, where D is the **host** with others on it. Z still has `host_id = D`.
10. **MR-1, groups.** Group G with D as a member, an expense D paid, an expense shared with D, and a payment D→O: `private.group_money_fingerprint(G)` is equal before and after, and the counts of `group_members`, `expenses`, `expense_shares`, `group_payments` are unchanged.
11. **No payer reset.** On Y, `bills.payer_id` is still D, no `payers_changed` event is written, and `bill_payments` keeps every entry (no `lost`).
12. After deletion, D's `auth.users` row is gone, and so are the `auth.identities`, `auth.sessions` and `auth.refresh_tokens` rows for D (each count 0; *verify which auth tables exist in the local image, and list them*). D's profile row exists with exactly contract T's values.
13. Bill S (D is the only participant, with items, claims and events) and group SG (D is the only member, with expenses, payments, a receipt and events) are gone, with 0 rows left in every child table. X, Y, Z and G each have exactly one new `account_deleted` event with `actor_id = D` and `details = '{}'`.
14. D's `bill_seen` and `group_hidden` rows are gone. Other users' rows in both tables are unchanged.
15. `delete_my_account()` as D: success. Called again with D's same JWT claims (stale token): success, with no new event and `deleted_at` unchanged. As `anon`: `42501`. As a signed-out caller (no `sub`): `42501 not_allowed`.
16. Admin path: `delete from auth.users where id = O2` as `postgres` (what the dashboard and `auth.admin.deleteUser` do) gives the same contract T result as 9–14 for O2.
17. `private.tombstone_account` and `private.delete_group_rows` aren't executable by `public`, `anon`, `authenticated` or `service_role`. `delete_my_account` is executable by `authenticated` only.
18. The existing `delete_group.test.sql` passes unchanged after `delete_group` calls `private.delete_group_rows`.
19. Race (checked on the body; pgTAP can't run two sessions): the sole-participant and sole-member checks are made **after** the `FOR UPDATE` on that bill or group. Groups are locked before bills, and both are locked in ascending id order before the profile UPDATE and the `auth.users` delete. The header contains the L walk naming each function listed in contract L.
20. A bill where D and O are both participants but only D has claims is **kept** (not sole). A group where O left earlier and D is the last member is **deleted**.
21. After deletion, O's `mark_paid(Y, D, cents, 'cash', key)` succeeds (MR-2), and `mark_not_received` called with D's stale claims on that pair is refused or no-ops (record which). O's `record_payment(…, p_from = D, p_to = O, …, 'other', 'manual')` on G succeeds (MR-3).
22. `bill_events` and `group_events` accept `account_deleted`. Every existing kind is still accepted (the key set is compared with the old constraint).
23. Using `ROLLBACK`-wrapped fixtures, `has_table_privilege('postgres','auth.users','DELETE')` is true locally, and the value is recorded in the T2 header.
24. A tombstone's `display_name` is exactly `Deleted account` (15 characters, passes `profiles_display_name_length`).

### Reads (T3, pgTAP)
25. `group_snapshot(G)` members carry `deleted`: true for D, false for others. Every other key is unchanged (key-set comparison with the old definition), and `money_fingerprint` is unchanged by the re-create.
26. `people_i_split_with()` for O doesn't list D, and still lists H and P.
27. A co-participant's `.select('id, display_name, deleted_at')` on D's profile returns `Deleted account` and a non-null `deleted_at`. A non-co-participant gets 0 rows (the policy is unchanged).

### Existing tests (T4)
28. Every file named in T4 passes, one file at a time. Then a full `npm run db:test` passes, or any failure is shown to come from another session's unapplied migration (lesson 2026-11-27). The T4 report lists each changed case.
29. `supabase/snippets/seed-demo.sql` runs twice in a row on the local DB without error.

### before-production (T1, T2, T9)
30. `docs/before-production.md` gains:
    - (a) "The deleted person's access token stays valid until it expires (`jwt_expiry` = 3600 s locally; check hosted). Until then it can still call functions as them (claims, marks), but not rename the tombstone. Options: shorter expiry, or a deleted check in `is_bill_participant`."
    - (b) "Tombstones are kept forever; decide retention (e.g. delete a tombstone once no bill or group references it)."
    - (c) "Deploy order: T3's snapshot key is required by the app's parser (T6), so the migrations ship before the app build."
    - (d) "Verify on hosted that `postgres` can delete from `auth.users`, and that the `auth.users` trigger is allowed (criterion 60)."
    - (e) "Apple token revocation: Option M (manual) chosen for now / Option P built" (per Q2), with the App Review note text: "Delete account: Profile → Delete account".
    - (f) "Username released on deletion (UN-16/Q4)."
    - (g) Each superseded §6 item updated with a dated note (T9).

### lib (T5, T6, Jest)
31. `deleteMyAccount()` calls `rpc('delete_my_account', {})` exactly once with an empty argument object. `42501` → `not_allowed`; `40P01`, `40001`, `55P03` → `busy`; a timeout, a thrown error or an unknown code → `network`. It never throws, and no server text appears in the result.
32. `openItems` reads bill ids with `.select('bill_id')` and bills with `.select('id, group_id, created_at')`, never a bare `.select()` or `'*'`. With 45 bills it calls `fetchSettleData` in 3 batches (20, 20, 5) and lists all 45 bills' open states. A cut-off read (count ≠ rows) gives `{ status: 'error' }`.
33. The plan used by O is built by the same exported function Home calls. A spy shows Home's `settleFactsOf` and `openItems` call it with the same arguments for the same `BillData`, and `app/(app)/(tabs)/index.tsx` no longer calls `ledgerSettlePlan` directly.
34. Bill boundary rows (`balanceFor`):
    - owes 1¢ → `owe` 1¢;
    - owes 0 and owed 0 → not open;
    - owed 1¢ → `owed`;
    - owes 500 and owed 300 (two payers) → `owe` 500 with C-O5 `and you're owed $3.00`;
    - `blocked` → `to_claim`;
    - `blocked_all_zero` → `unfinished`;
    - early plan owes 200 → `owe` 200.
35. Group boundary rows:
    - net −1 → not open (±1¢ forgiveness);
    - net −2 → `owe` 2¢;
    - net +1 → not open;
    - net +2 → `owed` 2¢;
    - net 0 with a needs-me waiting line → `to_claim`;
    - net 0 with a waiting line not needing me → not open;
    - a hidden group with net −500 → `owe` 500.
36. Order: given one of each state across groups and bills, the list is `owe` (group, then bills newest first), `owed`, `to_claim`, `unfinished`. This ordering is in `lib/accountDeletion.ts` only (grep: `needsMeFirst`/`waitingLines` are unchanged).
37. Labels: group → its name; own bill → `Your bill · Nov 28` (whatever `rowTitle` gives for the viewer, with `formatShortDate`); another host → `<name>'s …` as `rowTitle` gives. A deleted host → `Deleted account's …`.
38. `afterAccountDeleted` removes every per-user storage key T5 lists (each tested present before, absent after, as a positive control), sets the notice, and calls `signOutThisDevice` once. Another user's keys on the same device stay.
39. `takeAccountDeletedNotice()` returns the notice once, then null.
40. Rule N, lib side: `validateDisplayName(normalizeDisplayName(x))` gives each boundary row's lib result from contract T (the same table as criterion 2, from one shared fixture in `test-utils/`).
41. The participant parser maps `deleted_at` to `deleted`. A participant row without `deleted_at`, or with a non-string non-null value, fails the parse as `network`. The snapshot parser requires `members[].deleted` to be a boolean.
42. `settleView`: when the payer is deleted, the ower's head line is C-X4 exactly, and `I paid Deleted account $X in cash` / `Paid another way` stay. When an ower is deleted, the payer's row shows C-X5 instead of `Hasn't added Venmo`. With nobody deleted, every existing `settleView` test passes unchanged.
43. Activity: an `account_deleted` bill event renders C-X2 and a group event renders C-X3, whatever the actor's name. The feed renders the same. Unknown kinds still return null. A tombstone actor on an older event (e.g. `claimed`) renders `Deleted account claimed Fries`.
44. The new-expense payer and share pickers and the bill payer picker don't offer a `deleted` member. Editing an existing expense that includes D keeps D's share row.

### Screens (T7, T8, Jest router tests; web and native paths)
45. From both `/(tabs)/profile` and `/account`, `Delete account` is the last row, below Sign out, in danger text. Tapping it pushes `/delete-account` once (a double tap pushes once).
46. While `openItems` is pending, C-L1 shows. With 0 items, state N shows C-N1, C-N2 and C-N4, and no C-N3.
47. With items, state O shows C-O1, C-O2, one row per item with its label and C-O3 text, and C-O4. Tapping a row opens that bill (`/bills/<id>`) or group (`/groups/<id>`). `Continue` goes to state N, which now includes C-N3 with the right count (`1 unsettled bill or group` at 1, `3 unsettled bills or groups` at 3). `Back to Profile` goes back.
48. A failed check shows C-F1. `Try again` re-runs `openItems`. `Continue anyway` goes to state N without C-N3.
49. In state N, two taps on `Delete account` in one tick send **one** `delete_my_account` call. While it is pending, the button reads `Deleting…` and Cancel, the header back, Android back and web Escape do nothing.
50. On success: `afterAccountDeleted` runs once, then the app lands on `/sign-in` showing C-S1 (plus C-S2 only for an account with an Apple identity). Dismiss hides it, and it doesn't return after navigating away and back.
51. `network` shows C-E1, `busy` shows C-E2 and `not_allowed` shows C-E3; each re-enables the button with no navigation and no unhandled rejection. A retry after a lost answer (the fake returns success) completes as in 50.
52. If the session ends (auth listener `SIGNED_OUT`) while the delete is pending, the app doesn't crash. It lands on `/sign-in` with no C-S1 (the outcome is unknown; DA-9).
53. Settle and group screens render C-X4 and C-X5 from T6 with the existing layout. Group Activity shows C-X3.
54. The disabled and busy states expose `aria-disabled` or `disabled` on web *(verify which react-native-web gives; reword if it differs)*. The screen's heading has the header role on web and native. Everything fits at 200% zoom.
55. Grep: `grep -rn "Alert\.alert(" app components lib` prints nothing. The Grep tool found no file on 2026-12-01.
56. Grep: `grep -rnE "\.select\(\s*\)|\.select\(\s*['\"]\*['\"]\s*\)" lib/accountDeletion.ts lib/bills.ts` prints nothing. On 2026-12-01 the Grep tool found no match in `lib/bills.ts`. `lib/accountDeletion.ts` doesn't exist yet, so the implementer runs the pattern on it once the file exists.
57. Grep positive control: `grep -rn "'Deleted account'" lib` prints at least one line, in the copy module. `grep -rn "Delete account\|Deleted account" app components` prints nothing (screens build no strings). The Grep tool found neither string anywhere under `app components lib supabase` on 2026-12-01, so the first grep goes from 0 to ≥ 1.
58. Grep: `grep -rnE "service_role|sb_secret_|auth\.admin" app components lib --include=*.ts --include=*.tsx | grep -v "\.test\.ts"` prints only `lib/env.ts:26`'s comment. Today the Grep tool finds `lib/env.ts:26` (a comment) and matches in `lib/env.test.ts`. No admin API or service key is used by the app.

### Live check (T10, local stack, throwaway users H, P, D, O; esbuild harness)
59. Build bill X (H hosts, P pays, D and O claim, D marks paid part of their share), bill S (D alone) and group G (D, O; an expense O paid split with D, so D owes). Then:
    - **(a)** `openItems` for D lists G as `owe` and X as whatever `balanceFor` says (record it);
    - **(b)** H's, P's and O's `balanceFor` on X and `viewerNet` on G are computed before;
    - **(c)** D's `deleteMyAccount()` → ok;
    - **(d)** the same balances computed after are **equal**;
    - **(e)** X's participants show `Deleted account` with `deleted: true`, and S is gone (`fetchBill` → not found);
    - **(f)** D's old access token: `deleteMyAccount()` again → ok (idempotent), and a token refresh fails;
    - **(g)** O records a manual payment `p_from = D` in G and the balances update;
    - **(h)** a new user signing up gets a fresh profile, and D's former username is available (`usernames_available`).
    - Cleanup leaves 0 rows of the run, tombstones included.
60. **Hosted pre-push check (user step, `supabase db push` is the user's):** on the hosted project, in the SQL editor, `select has_table_privilege('postgres','auth.users','DELETE')` is true. After the push, deleting one throwaway hosted test user from the dashboard leaves a tombstone, not an error. If either fails, stop. Q1's Edge Function becomes the path.

### User checks (QA reports these as "for the user")
61. **User check, web:** at http://localhost:8081 (the one dev server, local stack), sign in with a Google test user who owes money on a bill shared with a second test user. Profile → Delete account. Check the open list, Continue, the confirm copy, light and dark, and keyboard (Tab and Escape). Delete. You land on sign-in with "Your account was deleted." In the second user's window, the bill shows "Deleted account" with the same totals, and Activity shows C-X2.
62. **User check, iPhone (needs a dev build that reaches Supabase through the hosted project, or the Mac's LAN IP with matching OAuth redirect URLs in `supabase/config.toml`; `127.0.0.1` is the phone itself; blocked until one exists):** sign in with Apple, delete the account, and check C-S2's steps match the real Settings path. Follow them and confirm SplitIt is gone from the list. Signing in with Apple again creates a new, empty account and asks for a name.
63. **User check, VoiceOver:** the delete screen's heading is announced first, each open-item row reads its label and amount, and the busy button reads "Deleting…".
64. **User check, App Review notes:** paste "Delete account: Profile → Delete account (bottom)" into the review notes for the resubmission.

---

## Decisions (logged by T7 in `docs/decisions-to-review.md` § "2026-12-01 · Delete account")
| ID | Decision | Picked | Alternatives | Status |
|---|---|---|---|---|
| DA-1 | Data design | Tombstone in place (C) | shared tombstone (B); cascade | **User decided (UD-1)** |
| DA-2 | Label | `Deleted account`, stored in `display_name` (every screen shows it with no mapping) | app-side mapping from `deleted_at` | Label user-decided (UD-3); storage is PM |
| DA-3 | Sole-member bills and groups | Deleted outright | kept as tombstones | PM; matches "delete personal data" |
| DA-4 | Activity wording | C-X2 / C-X3 ("Someone deleted their account and left …") | "Deleted account left"; name kept | PM; the user said "show that user left" |
| DA-5 | Check failure | `Continue anyway` offered | block until the check works | PM; Apple: don't make deletion hard |
| DA-6 | A deleted host's bill | Frozen for edits; claims, marks and join link keep working | hand host to the payer | PM; Later |
| DA-7 | Avatar | Initials of "Deleted account" | a "?" avatar | PM |
| DA-8 | Re-auth before delete | None | Apple/Google re-sign-in | PM (Option P would add an Apple step anyway) |
| DA-9 | Session lost mid-delete | Plain sign-in, no notice | "may have been deleted" | PM |
| DA-10 | Open-item rows tappable | Yes, they open the bill or group | static list | PM |

## Risks
- **R1 · App Review might expect programmatic Apple revocation.** Apple's page says apps "should use" the REST API, while TN3194 gives the manual route when no tokens are held, which is our case. If rejected, Option P needs Q1 = Edge Function and the `.p8` key. That's about a day of work plus a review cycle.
- **R2 · Stale access token** (criterion 30a): up to `jwt_expiry` after deleting, someone holding D's token can still claim, unclaim or mark as D. The app discards the token at once. Accepted for now.
- **R3 · Hosted privileges** (criterion 60): if `postgres` can't delete from `auth.users` on hosted, the SQL path fails, and Q1 must be Edge Function.
- **R4 · Shared content stays.** Apple says people expect shared content deleted too. We keep anonymised financial rows (UD-1) and say so in the confirm copy and the policy.
- **R5 · Many existing tests and the seed assumed cascade** (T4). Missing one shows as a pgTAP failure, not silent breakage.
- **R6 · Open amounts become permanent** for MR-3 on bills (Q3). Home keeps "owed $X" for the payer forever.
- **R7 · Cross-session files** (`lib/displayName.ts` on the Apple branch; 96's and 52's files). Announce edits first.
- **R8 · Two deleted people on one bill** both read "Deleted account". Their rows stay separate, but people can't tell them apart.

## Open questions (only the user can answer)
- **Q1. Delete with a SQL function, or an Edge Function?** SQL (`delete_my_account`, owner `postgres`) needs no backend and fits ADR 0010, and works if hosted allows `postgres` to delete from `auth.users` (criterion 60). An Edge Function is a small backend with the service role; it's needed only for Option P or if criterion 60 fails. *Recommend SQL.*
- **Q2. Apple token revocation: manual steps (M) or automatic (P)?** M needs nothing new and follows Apple's TN3194 for apps that hold no Apple tokens, but App Review could still ask for P (R1). P needs Q1 = Edge Function, your Sign in with Apple `.p8` key (Key ID and Team ID) as function secrets, and an extra Apple sheet at delete time. *Recommend M for this submission, P if Review objects.*
- **Q3. When a deleted account owes you on a bill**, should you be able to mark it settled? Today nobody can record their payment, so it stays "owes you" forever (groups already allow it). Options: leave it (this spec), or add "Mark as paid outside SplitIt" for the payer (one new DB function plus a button, about two tasks). *Recommend adding it next, after resubmission.*
- **Q4. The deleted person's @username:** free for someone else straight away (default, as UN-16), or retired forever (a small reserved list)?

## Later (one line each)
- Hand a deleted host's bill to the payer or another participant.
- Purge tombstones nothing references.
- Shorter token window, or a deleted check in `is_bill_participant` (R2).
- Apple server-to-server `consent-revoked` notifications.

# Amendment A1 · The user's answers, 2026-12-01 (asked directly in the main session; binding)
**A1 wins over the body wherever they conflict.**
- **UD-1 to UD-4 confirmed by the user directly:** keep records, anonymise the account to "Deleted account", and leave others' totals unchanged even when money is still owed.
- **Q1 → SQL function.** `public.delete_my_account()` plus the `BEFORE DELETE` trigger on `auth.users`, with no Edge Function. Criterion 60 (verify on hosted before the push) stays.
- **Q2 → manual Apple revocation (Option M).** After deleting, the app shows the steps to remove SplitIt under Settings → Apple ID → Sign in with Apple.
- **Q3 → YES, IN THIS BUILD.** Add "Mark as paid outside SplitIt" for a payer whose bill route is owed by a deleted account:
  - one new definer function, recording a ledger entry from the deleted account to the payer, by the payer, for the route's remaining amount, under the current plan key;
  - a button on the payer's Settle card, plus its copy;
  - tests;
  - this replaces MR-3's "no new path" for bills. Also verify that the group Settle screen offers "record a payment from a deleted account"; add it if missing.

  The QA criteria gain the matching cases: only the payer, only for a deleted account, the exact remaining amount, idempotent, and 42501 for anyone else.
- **Q4 → the username is freed immediately** (the default).
- **ADR:** reserved as 0029.
