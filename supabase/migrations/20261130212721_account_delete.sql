-- Delete account, Task T2: the tombstone function, the auth.users trigger and delete_my_account
-- (spec docs/specs/2026-12-01-delete-account.md, contracts T, D and L; Amendment A1: Q1 = SQL
-- function, no Edge Function). Builds on 20261130212719_account_tombstone.sql. Earlier migrations
-- are applied and are not edited.
--
--   bill_events_kind_known    re-created from 20261127140002_who_paid.sql (the newest definition;
--                             it matched pg_constraint) plus 'account_deleted'.
--   group_events_kind_known   re-created from 20261126082511_groups.sql (the only definition; it
--                             matched pg_constraint) plus 'account_deleted'.
--   private.delete_group_rows(g)   the delete order of delete_group step 7 (A2.1 of the
--                             delete-group spec), moved here so there is one copy. Invoker; the
--                             caller must already hold the group row and its bills FOR UPDATE.
--   public.delete_group       re-created from 20261128100232_group_delete.sql (live body matched)
--                             to call delete_group_rows. Behaviour unchanged (criterion 18).
--   private.tombstone_account(uid)   contract T (below). security definer, owner postgres.
--   private.on_auth_user_deleted()   trigger function; trigger on_auth_user_deleted BEFORE DELETE
--                             ON auth.users FOR EACH ROW: every way an auth user is deleted
--                             (delete_my_account, the dashboard, auth.admin.deleteUser) runs the
--                             same contract T.
--   public.delete_my_account()       contract D. EXECUTE for authenticated only.
--   private.guard_flag_deleted_recipient() + trigger bill_payment_flags_not_deleted (MR-2): a
--                             "Not received" flag can't be raised for a deleted recipient, so the
--                             deleted payer's still-valid token can't flag anyone (criterion 21:
--                             "refused", 42501 account_deleted).
--
-- ===========================================================================================
-- Contract T (what private.tombstone_account(uid) does). NO MONEY ROW IS WRITTEN.
-- ===========================================================================================
--   * profiles row kept, same id: display_name 'Deleted account', username null,
--     username_locked_at null, venmo_username null, venmo_prompt_dismissed_at null,
--     deleted_at now(). (updated_at is bumped by profiles_set_updated_at.)
--   * bills where uid is the only participant and group_id is null: deleted (cascade).
--   * groups where uid is the only member: deleted through private.delete_group_rows (their
--     bills with them).
--   * every other bill uid is on (group receipts included): one bill_events row
--     (kind 'account_deleted', actor uid, details {}); otherwise unchanged.
--   * every other group: one group_events row (kind 'account_deleted', actor uid, details {}).
--   * bill_seen and group_hidden rows of uid: deleted (owner-only usage data).
--   * Supabase Auth leftovers of uid (review R3): auth.audit_log_entries whose payload.actor_id or
--     payload.traits.user_id is uid (they hold the email), and auth.flow_state rows of uid
--     (provider tokens). Neither table has an FK to auth.users, so no cascade removes them.
--     Checked on the scratch stack (2026-12-04) through the Auth admin API (DELETE
--     /auth/v1/admin/users/<id>): Auth writes its own "user_deleted" entry (with the email) before
--     it deletes the user, in the same transaction, so this delete removes it too; 0 entries
--     naming the id were left. An entry written after the delete would survive; re-check on hosted
--     (docs/before-production.md, criterion 60).
--   * Unchanged: bill_participants, claims, line_items, bill_payers, bills.payer_id / host_id,
--     bill_payments, bill_payment_flags, bill_not_part, group_members, expenses, expense_shares,
--     group_payments, split_set_by, every actor_id, groups.created_by. No participant or member
--     row is deleted, so private.bill_participants_reset_payer never fires: a deleted payer stays
--     the payer (MR-2, MR-7).
--   * Idempotent: a uid whose profile already has deleted_at, or that has no profile, is a no-op.
--   * Two calls for one uid at once: pg_advisory_xact_lock(uid) serializes them (the second then
--     sees deleted_at and does nothing). No other code takes that advisory lock, so it adds no
--     cycle. The auth.users row lock already serializes the trigger path.
-- The auth.users row is NOT deleted by tombstone_account; its callers delete it (or are its delete).
--
-- ===========================================================================================
-- Contract D: public.delete_my_account(), checks in this order
-- ===========================================================================================
--   0 auth.uid() null                                               42501 not_allowed
--   1 the caller's profile has deleted_at set                       success, no write (a retry
--                                                                   after a lost answer, old token)
--   2 no profile row for the caller                                 42501 not_allowed
--   3 delete from auth.users where id = auth.uid(); the BEFORE DELETE trigger runs
--     private.tombstone_account first, then Supabase's own FKs cascade identities, sessions (and
--     through them refresh_tokens and mfa_amr_claims), mfa_factors, one_time_tokens, ...  success
--   3b that delete removed 0 rows (a live profile with no auth user): tombstone_account directly
-- 40P01 / 40001 / 55P03 propagate; lib maps them to busy.
-- Privilege: the function is owned by postgres, which deletes from auth.users. Recorded on the
-- scratch local stack (CLI 3.2.0, Postgres 17.12) on 2026-12-01:
--   has_table_privilege('postgres', 'auth.users', 'DELETE')  = true
--   has_table_privilege('postgres', 'auth.users', 'TRIGGER') = true   (needed to create the trigger)
--   has_table_privilege('postgres', 'auth.audit_log_entries', 'DELETE') = true
--   has_table_privilege('postgres', 'auth.flow_state', 'DELETE') = true
--   auth.users is owned by supabase_auth_admin; postgres is not a superuser here.
-- HOSTED: verify all four before `supabase db push` (criterion 60; docs/before-production.md).
--
-- ===========================================================================================
-- LOCK ORDER (contract L). Implicit locks count: an INSERT takes FOR KEY SHARE on every row its
-- FKs point at; a DELETE takes FOR UPDATE on its row and on cascaded children; FOR UPDATE
-- conflicts with every row lock, FOR NO KEY UPDATE with KEY SHARE's stronger neighbours only
-- (SHARE, NO KEY UPDATE, UPDATE), FOR KEY SHARE with FOR UPDATE only.
-- ===========================================================================================
-- delete_my_account / the auth.users trigger path:
--   A. auth.users row of the caller, FOR UPDATE (taken by the DELETE itself BEFORE the BEFORE
--      DELETE trigger fires: ExecDelete locks the tuple for the trigger). The spec lists it last
--      (L4); in practice it is first. That's safe: since 20261130212719 dropped profiles_id_fkey,
--      no public table references auth.users, and no function in public locks an auth.users row,
--      so nothing that holds a group / bill / profile lock ever waits for an auth.users row.
--      Supabase Auth's own writes on that row (sign-in, refresh) take no public lock while holding
--      it (handle_new_user fires only on INSERT, for a new id).
--   0. pg_advisory_xact_lock on the uid (see contract T). Re-read deleted_at.
--   1. The uid's groups, ascending id. Unlocked "only member?" read first; a candidate is locked
--      FOR UPDATE and re-checked UNDER the lock (criterion 19); every other group FOR KEY SHARE
--      (the lock its event insert takes anyway). A group that becomes sole after its KEY SHARE (the
--      others leave in that instant) is kept as a one-member group: harmless, nobody sees it.
--   2. The uid's bills plus every bill of a sole group from 1, ascending id. A bill is a deletion
--      candidate when its group is one of the sole groups from 1 (always FOR UPDATE, so
--      delete_group_rows finds every bill of the group held, as in delete_group), or group_id is
--      null and the unlocked read finds no other participant;
--      candidates FOR UPDATE and re-checked under the lock (a concurrent join_bill either landed
--      first, then the bill is kept, or waits and then finds no bill); others FOR KEY SHARE.
--   3. Deletes: sole groups (delete_group_rows: expense_shares, expenses, group_payments, bills,
--      group_hidden, groups; rows already held), then sole bills (cascade to their children). The
--      cascades fire bill_participants_keep_members / reset_payer / log_claim_event, which all
--      return at once when the bill is gone (as in delete_group).
--   4. Event inserts: bill_events (KEY SHARE on the bill, held; on the uid's profile, a row no
--      one else locks stronger than KEY SHARE but set_username / profile edits by the same user)
--      and group_events (KEY SHARE on the group, held).
--   5. DELETE bill_seen / group_hidden rows of the uid (FOR UPDATE on those rows; only the uid's
--      own mark_bill_seen / set_group_hidden write them). Then DELETE the uid's rows in
--      auth.audit_log_entries and auth.flow_state (row locks on those rows only; no public function
--      touches them, and Supabase Auth's own writes there take no public lock). The audit delete
--      scans the table (payload is json, no index); fine at our size, re-check if it grows.
--   6. The uid's profiles row: FOR NO KEY UPDATE through the UPDATE (no column in a unique index
--      usable by an FK changes: the expression index on lower(username) can't back one), which
--      doesn't conflict with the FOR KEY SHARE that other people's FK checks take on it.
--
-- The walk: every function that locks a group, a bill or a profile, checked against "groups
-- ascending, then bills ascending, then the profile". A cycle needs a path that holds something
-- we wait for and then waits for something we hold.
--   delete_group     groups FOR UPDATE, then that group's bills FOR UPDATE ascending, then its
--                    deletes. Same order: both queue at the group row first. No cycle.
--   leave_group      groups FOR NO KEY UPDATE (no conflict with our KEY SHARE; conflicts with
--                    our FOR UPDATE on a sole group -> queues there), then bills FOR UPDATE
--                    ascending (conflicts with our KEY SHARE: both ascending, the lower id wins),
--                    then member / share / participant deletes of the leaver (never the uid's
--                    rows, which we don't lock anyway). No cycle.
--   join_group       groups FOR NO KEY UPDATE first, then bills FOR KEY SHARE. Group first. A
--                    join to a sole group waits for us, then the code finds no row. No cycle.
--   join_bill        the bill FOR KEY SHARE (by code), then INSERT bill_participants (KEY SHARE on
--                    the joiner's profile). Waits only at the bill (our FOR UPDATE on a sole bill).
--                    It never locks the uid's profile above KEY SHARE. No cycle.
--   set_username     the caller's own profiles row only. Our profile lock is last. No cycle.
--   mark_paid (and settle_difference, unmark_paid, mark_not_received)  the bill FOR SHARE
--                    (no conflict with our KEY SHARE; waits at our FOR UPDATE on a sole bill),
--                    then a participant row FOR NO KEY UPDATE, then ledger inserts. We lock no
--                    participant or ledger row. No cycle.
--   set_payer, set_payers, update_bill, set_extras_split, leave_bill, remove_participant,
--   add_participant (FOR SHARE), rotate_join_code   the bill first (FOR UPDATE / FOR SHARE),
--                    then rows of that bill and event inserts (KEY SHARE on profiles). One bill
--                    each: they wait for us at that bill or we wait for them; they never wait for a
--                    group or for the uid's profile above KEY SHARE. remove_participant /
--                    leave_bill of the uid's own row fire reset_payer (participant, then bill
--                    FOR UPDATE: the bill is already theirs). No cycle.
--   set_not_part, set_claim, set_item_split, assign_item, mark_bill_seen, direct claims inserts
--                    (claims_lock_bill_first)   the bill FOR KEY SHARE first, then participant /
--                    item / claim / seen rows. They wait only at our FOR UPDATE on a sole bill;
--                    we take no participant, item or claim lock. No cycle.
--   attach_bill_to_group   groups FOR NO KEY UPDATE, then the bill FOR UPDATE. Group first.
--   detach_bill_from_group groups FOR NO KEY UPDATE, then the bill FOR UPDATE. Group first.
--   rename_group, rotate_group_code   the group row only.
--   add_expense, edit_expense, delete_expense, record_payment, undo_payment   groups FOR KEY
--                    SHARE first (no conflict with our KEY SHARE; wait at our FOR UPDATE on a sole
--                    group), then member / expense / payment rows. We take none of those (except
--                    inside a sole group, where we already hold the group FOR UPDATE, so they are
--                    waiting at the group, holding nothing). No cycle.
--   set_group_hidden INSERT / DELETE group_hidden (KEY SHARE on the member row); no group lock.
--                    We delete the uid's group_hidden rows at step 5, holding only group / bill
--                    locks it never asks for. No cycle.
--   delete_my_account / tombstone_account of ANOTHER user at the same time   same order on both
--                    sides (groups ascending, bills ascending, then each its own profile). No cycle.
-- The cycles in docs/before-production.md (M3 R9 payer-reset vs set_payer / mark_paid; set_not_part
-- vs payer deletion; "account deletion vs group locks") all came from the old cascade deleting
-- participant rows first and reaching bills and groups later. Contract T deletes no participant or
-- member row of a kept bill or group, and takes groups before bills, so none of them can occur on
-- this path. bill_participants_reset_payer stays for direct participant deletes (MR-7).
--
-- Not testable in pgTAP (one session): a real two-session race. account_delete.test.sql checks the
-- order of the statements in the body instead (criterion 19).
--
-- ===========================================================================================
-- Columns clients can't read: no table or column grant changes here.
-- ===========================================================================================
--
-- Rollback: drop trigger on_auth_user_deleted on auth.users; drop trigger
--   bill_payment_flags_not_deleted on public.bill_payment_flags; drop function
--   public.delete_my_account(), private.on_auth_user_deleted(), private.tombstone_account(uuid),
--   private.guard_flag_deleted_recipient(); re-create public.delete_group from
--   20261128100232_group_delete.sql, then drop private.delete_group_rows(uuid); re-create the two
--   kind constraints without 'account_deleted' (only after deleting or re-kinding such events,
--   which the append-only triggers refuse; in practice: leave the constraints).

begin;

-- ---------------------------------------------------------------------------
-- Event kinds (criterion 22)
-- ---------------------------------------------------------------------------
alter table public.bill_events drop constraint bill_events_kind_known;
alter table public.bill_events add constraint bill_events_kind_known check (kind in (
  'bill_created', 'joined', 'claimed', 'unclaimed', 'split_changed',
  'item_added', 'item_removed', 'item_changed', 'amounts_changed',
  'link_rotated', 'extras_split_changed',
  'payer_changed', 'marked_paid', 'unmarked_paid',
  'participant_added', 'participant_removed', 'left',
  'paid_difference', 'paid_back',
  'not_received',
  'moved_to_group', 'removed_from_group',
  'assigned', 'unassigned',
  'payers_changed',
  'account_deleted'
));

alter table public.group_events drop constraint group_events_kind_known;
alter table public.group_events add constraint group_events_kind_known check (kind in (
  'group_created', 'member_joined', 'member_left', 'renamed', 'link_rotated',
  'expense_added', 'expense_edited', 'expense_deleted',
  'payment_recorded', 'payment_undone',
  'bill_added', 'bill_removed',
  'account_deleted'
));

-- ---------------------------------------------------------------------------
-- private.delete_group_rows(p_group_id): delete_group's step 7, one copy
-- ---------------------------------------------------------------------------
-- RESTRICT children first (FK list in 20261128100232_group_delete.sql's header):
--   1. expense_shares  2. expenses  3. group_payments (before the bills: they point at them)
--   4. bills of the group (their children cascade)  5. group_hidden
--   6. groups (cascades group_members and group_events).
-- The caller holds the group row and every bill of the group FOR UPDATE. A 23503 propagates; the
-- caller maps it.
create function private.delete_group_rows(p_group_id uuid)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $$
begin
  delete from public.expense_shares as s where s.group_id = p_group_id;
  delete from public.expenses as x where x.group_id = p_group_id;
  delete from public.group_payments as gp where gp.group_id = p_group_id;
  delete from public.bills as b where b.group_id = p_group_id;
  delete from public.group_hidden as h where h.group_id = p_group_id;
  delete from public.groups as g where g.id = p_group_id;
end;
$$;

comment on function private.delete_group_rows(uuid) is
  'Deletes one group and everything in it, restrict children first (delete-group A2.1). The caller '
  'must hold the group row and its bills FOR UPDATE. Used by delete_group and tombstone_account.';

alter function private.delete_group_rows(uuid) owner to postgres;
revoke execute on function private.delete_group_rows(uuid)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- public.delete_group: same checks and locks; step 7 calls delete_group_rows
-- ---------------------------------------------------------------------------
create or replace function public.delete_group(p_group_id uuid, p_fingerprint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  -- 0. Signed out or no id.
  if v_uid is null or p_group_id is null then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  -- 1. Who may act, before any lock (lessons 2026-11-24, R4).
  if not exists (
    select 1 from public.group_members as gm
    where gm.group_id = p_group_id and gm.user_id = v_uid
  ) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  -- 2. The group row FOR UPDATE (DG-13): waits for every in-flight group write, including the
  --    money writes' FOR KEY SHARE, so step 5 sees what they committed.
  perform 1 from public.groups as g where g.id = p_group_id for update;
  if not found then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  -- 3. Every bill of the group FOR UPDATE, ascending id (claims, edits, payer changes wait).
  perform 1
  from public.bills as b
  where b.group_id = p_group_id
  order by b.id
  for update of b;

  -- 4. Membership re-read under the locks.
  if not exists (
    select 1 from public.group_members as gm
    where gm.group_id = p_group_id and gm.user_id = v_uid
  ) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  -- 5. The screen judged "settled" on exactly this money state (contract F).
  if p_fingerprint is null
     or p_fingerprint !~ '^[0-9a-f]{32}$'
     or p_fingerprint <> private.group_money_fingerprint(p_group_id) then
    raise exception using errcode = '22023', message = 'group_changed';
  end if;

  -- 6. No waiting receipt (contract W, the same rule as lib).
  if exists (
    select 1 from public.bills as b
    where b.group_id = p_group_id and private.group_bill_waiting(b.id)
  ) then
    raise exception using errcode = '22023', message = 'receipts_waiting';
  end if;

  -- 7. The deletes, restrict children first (private.delete_group_rows).
  begin
    perform private.delete_group_rows(p_group_id);
  exception when foreign_key_violation then
    -- Unreachable while every writer follows contract L; a clean answer rather than a 23503.
    raise exception using errcode = '22023', message = 'group_changed';
  end;
end;
$$;

revoke execute on function public.delete_group(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.delete_group(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- private.tombstone_account(p_uid): contract T, lock order L
-- ---------------------------------------------------------------------------
-- security definer: it is called from the auth.users trigger, which Supabase Auth fires as
-- supabase_auth_admin, and the profile guards (profiles_deleted_frozen, profiles_username_lock)
-- accept the tombstone write only when current_user is this function's owner.
create function private.tombstone_account(p_uid uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_deleted_at timestamptz;
  v_id uuid;
  v_group_id uuid;
  v_sole_groups uuid[] := '{}';
  v_kept_groups uuid[] := '{}';
  v_sole_bills uuid[] := '{}';
  v_kept_bills uuid[] := '{}';
begin
  if p_uid is null then
    return;
  end if;

  -- 0. One tombstone per uid at a time; then the idempotency read.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('splitit.tombstone_account:' || p_uid::text, 0));

  select p.deleted_at into v_deleted_at from public.profiles as p where p.id = p_uid;
  if not found or v_deleted_at is not null then
    return;
  end if;

  -- 1. Groups, ascending id. Sole-member check made again under FOR UPDATE.
  for v_id in
    select gm.group_id from public.group_members as gm
    where gm.user_id = p_uid
    order by gm.group_id
  loop
    if not exists (select 1 from public.group_members as o
                   where o.group_id = v_id and o.user_id <> p_uid) then
      perform 1 from public.groups as g where g.id = v_id for update;
      if found and exists (select 1 from public.group_members as m
                           where m.group_id = v_id and m.user_id = p_uid) then
        if not exists (select 1 from public.group_members as o
                       where o.group_id = v_id and o.user_id <> p_uid) then
          v_sole_groups := v_sole_groups || v_id;
        else
          v_kept_groups := v_kept_groups || v_id;
        end if;
      end if;
    else
      perform 1 from public.groups as g where g.id = v_id for key share;
      if found and exists (select 1 from public.group_members as m
                           where m.group_id = v_id and m.user_id = p_uid) then
        v_kept_groups := v_kept_groups || v_id;
      end if;
    end if;
  end loop;

  -- 2. Bills, ascending id: every bill the uid is on, plus EVERY bill of a sole group (whether or
  --    not the uid is a participant), so delete_group_rows in step 3 finds all of them already held
  --    FOR UPDATE, as delete_group does. Sole-participant check made again under FOR UPDATE.
  for v_id, v_group_id in
    select b.id, b.group_id
    from public.bills as b
    where b.id in (select bp.bill_id from public.bill_participants as bp where bp.user_id = p_uid)
       or b.group_id = any (v_sole_groups)
    order by b.id
  loop
    if v_group_id = any (v_sole_groups) then
      -- Goes with its group in step 3.
      perform 1 from public.bills as b where b.id = v_id for update;
    elsif v_group_id is null
          and not exists (select 1 from public.bill_participants as o
                          where o.bill_id = v_id and o.user_id <> p_uid) then
      perform 1 from public.bills as b where b.id = v_id for update;
      if found and exists (select 1 from public.bill_participants as m
                           where m.bill_id = v_id and m.user_id = p_uid) then
        if not exists (select 1 from public.bill_participants as o
                       where o.bill_id = v_id and o.user_id <> p_uid) then
          v_sole_bills := v_sole_bills || v_id;
        else
          v_kept_bills := v_kept_bills || v_id;
        end if;
      end if;
    else
      perform 1 from public.bills as b where b.id = v_id for key share;
      if found and exists (select 1 from public.bill_participants as m
                           where m.bill_id = v_id and m.user_id = p_uid) then
        v_kept_bills := v_kept_bills || v_id;
      end if;
    end if;
  end loop;

  -- 3. Deletes: sole groups (with their bills), then sole bills.
  foreach v_id in array v_sole_groups loop
    perform private.delete_group_rows(v_id);
  end loop;
  delete from public.bills as b where b.id = any (v_sole_bills);

  -- 4. One account_deleted event per kept bill and group, ascending id.
  foreach v_id in array v_kept_bills loop
    perform private.log_event(v_id, p_uid, 'account_deleted', null, '{}'::jsonb);
  end loop;
  foreach v_id in array v_kept_groups loop
    perform private.log_group_event(v_id, p_uid, 'account_deleted', '{}'::jsonb);
  end loop;

  -- 5. Owner-only usage data.
  delete from public.bill_seen as s where s.user_id = p_uid;
  delete from public.group_hidden as h where h.user_id = p_uid;

  -- 5b. Personal data Supabase Auth keeps outside auth.users' cascades (review R3): audit log
  --     entries the person made or that name them (their email is in actor_username or
  --     traits.user_email; the table has no FK to auth.users), and unfinished PKCE flows (provider
  --     tokens; user_id has no FK either).
  delete from auth.audit_log_entries as a
  where a.payload ->> 'actor_id' = p_uid::text
     or (a.payload -> 'traits') ->> 'user_id' = p_uid::text;
  delete from auth.flow_state as f where f.user_id = p_uid;

  -- 6. The profile becomes the tombstone (the guards accept it only with this setting and owner).
  perform pg_catalog.set_config('splitit.tombstone_uid', p_uid::text, true);
  update public.profiles as p
     set display_name = 'Deleted account',
         username = null,
         username_locked_at = null,
         venmo_username = null,
         venmo_prompt_dismissed_at = null,
         deleted_at = now()
   where p.id = p_uid
     and p.deleted_at is null;
  perform pg_catalog.set_config('splitit.tombstone_uid', '', true);
end;
$$;

comment on function private.tombstone_account(uuid) is
  'Delete account, contract T: anonymises the profile in place (Deleted account), deletes bills and '
  'groups only this user was in, logs account_deleted on every other bill and group, deletes '
  'bill_seen / group_hidden rows. Writes no money row. Idempotent. Not callable by clients.';

alter function private.tombstone_account(uuid) owner to postgres;
revoke execute on function private.tombstone_account(uuid)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- BEFORE DELETE ON auth.users: every deletion path runs contract T first
-- ---------------------------------------------------------------------------
create function private.on_auth_user_deleted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.tombstone_account(old.id);
  return old;
end;
$$;

comment on function private.on_auth_user_deleted() is
  'BEFORE DELETE trigger on auth.users: runs private.tombstone_account for the deleted user, so the '
  'dashboard, auth.admin.deleteUser and delete_my_account all give contract T.';

alter function private.on_auth_user_deleted() owner to postgres;
-- A trigger function needs no EXECUTE grant to fire.
revoke execute on function private.on_auth_user_deleted()
  from public, anon, authenticated, service_role;

create trigger on_auth_user_deleted
  before delete on auth.users
  for each row
  execute function private.on_auth_user_deleted();

-- ---------------------------------------------------------------------------
-- public.delete_my_account(): contract D
-- ---------------------------------------------------------------------------
create function public.delete_my_account()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_deleted_at timestamptz;
  v_rows integer;
begin
  -- 0. Signed out.
  if v_uid is null then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  select p.deleted_at into v_deleted_at from public.profiles as p where p.id = v_uid;

  -- 1. Already deleted: a retry after a lost answer, still holding the old token.
  if found and v_deleted_at is not null then
    return;
  end if;

  -- 2. No profile.
  if not found then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  -- 3. Delete the auth user; on_auth_user_deleted runs private.tombstone_account first.
  delete from auth.users as u where u.id = v_uid;
  get diagnostics v_rows = row_count;

  -- 3b. No auth user, but a live profile: tombstone it directly.
  if v_rows = 0 then
    perform private.tombstone_account(v_uid);
  end if;
end;
$$;

comment on function public.delete_my_account() is
  'Deletes the caller''s account (contract D): the auth user goes, the profile becomes a '
  '"Deleted account" tombstone, shared bills and groups keep every money row. Idempotent. '
  'Errors: 42501 not_allowed.';

alter function public.delete_my_account() owner to postgres;
revoke execute on function public.delete_my_account() from public, anon, authenticated, service_role;
grant execute on function public.delete_my_account() to authenticated;

-- ---------------------------------------------------------------------------
-- MR-2: no "Not received" flag for a deleted recipient (the deleted payer's stale token)
-- ---------------------------------------------------------------------------
-- Inside mark_not_received the flag upsert comes after the run's deletes, so raising here rolls
-- the whole call back: nothing changes. BEFORE INSERT fires for INSERT ... ON CONFLICT too.
create function private.guard_flag_deleted_recipient()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.profiles as p
             where p.id = new.to_user and p.deleted_at is not null) then
    raise exception using errcode = '42501', message = 'account_deleted';
  end if;
  return new;
end;
$$;

comment on function private.guard_flag_deleted_recipient() is
  'BEFORE INSERT on bill_payment_flags: a deleted account can''t mark a payment Not received (MR-2).';

alter function private.guard_flag_deleted_recipient() owner to postgres;
revoke execute on function private.guard_flag_deleted_recipient()
  from public, anon, authenticated, service_role;

create trigger bill_payment_flags_not_deleted
  before insert on public.bill_payment_flags
  for each row
  execute function private.guard_flag_deleted_recipient();

commit;
