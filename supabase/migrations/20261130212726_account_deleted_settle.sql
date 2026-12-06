-- Delete account, Amendment A1 Q3 (DB side): "Mark as paid outside SplitIt" for a payer whose
-- route is owed by a deleted account (spec docs/specs/2026-12-01-delete-account.md, A1 Q3, which
-- replaces MR-3's "no new path" for bills). Builds on 20261130212721_account_delete.sql. Earlier
-- migrations are applied and are not edited.
--
--   bill_events_kind_known   re-created from 20261130212721_account_delete.sql plus 'paid_outside'.
--   public.mark_paid_outside(p_bill_id, p_user_id, p_expected_net, p_cents, p_plan_key)
--       returns table (recorded_at timestamptz, created boolean)
--     The bill's payer (the caller) records one ledger entry FROM the deleted account p_user_id TO
--     themselves, for p_cents, method 'other', under the client's current plan key, recorded_by =
--     the caller. One bill_events row kind 'paid_outside', actor = the caller, details
--     { user_id, payer_id, cents, method }. Nobody else's route changes.
--
-- What the DB can and can't check about "the route's remaining amount". The split math (shares,
-- routes, early plans) lives in lib only; the DB has no copy of it (the same as mark_paid, which
-- takes the ower's p_cents on trust, lesson 2026-11-24 "the DB accepts I paid from someone who owes
-- nothing"). So the app sends the remaining amount its plan shows (p_cents) and what the pair's
-- ledger already held when it computed that (p_expected_net = contract P's net for
-- (p_user_id -> caller), 0 when nothing was paid). The DB guarantees: the entry is exactly p_cents;
-- afterwards the pair's net is exactly p_expected_net + p_cents (what the plan called "paid in
-- full"); a stale screen (the ledger moved since) gets 22023 mark_changed instead of a double
-- payment; and a retry after a lost answer is a no-op success.
--
-- recorded_by: every earlier writer records the sender (or the returner); this one records the
-- recipient, because the deleted sender can't act. The column has no FK and no check tying it to
-- from_user (20261127140000_bill_payments.sql), so no table change is needed.
--
-- Checks, in this order (the app maps the codes):
--   0 signed out                                                       42501 not_allowed
--   1 caller not a participant (plain read, no lock)                   42501 not_allowed
--   2 bills FOR SHARE; no bill, or participation gone                  42501 not_allowed
--   3 p_cents null or outside 1..99,999,999, or p_expected_net null or outside
--     -99,999,999..99,999,999                                          22023 invalid_amount
--   4 p_plan_key not null and not 16 lowercase hex                     22023 invalid_plan_key
--   5 caller not in the current payer set (private.bill_payer_ids)     42501 not_allowed
--   6 p_user_id null, = caller, not a participant of the bill, or their profile is not deleted
--                                                                      42501 not_allowed
--   7 not private.payers_valid                                         22023 payers_stale
--   8 settle_state(p_user_id) 'all_zero' -> 22023 all_zero; not 'final' / 'early' -> 22023 not_complete
--   9 p_user_id's participant row FOR NO KEY UPDATE (the pair's lock, as mark_paid)
--  10 idempotent retry: net = p_expected_net + p_cents -> no write, no event; returns
--     (mark_at, false)
--  11 net <> p_expected_net                                            22023 mark_changed
--  12 the entry (clock_timestamp()), the pair's Not received flag deleted (as mark_paid), one
--     paid_outside event; returns (recorded_at, true)
-- On a group bill the bill_payments_no_group trigger refuses the insert (22023 in_group): group
-- debts already have record_payment, which accepts p_from = a deleted member when the caller is
-- p_to (MR-3; account_delete.test.sql criterion 21).
--
-- Lock order: the same as mark_paid (20261127140001_bill_payments_functions.sql): 1. bills FOR
-- SHARE; 2. reads (line_items, claims, bill_payers, profiles; no locks); 3. p_user_id's participant
-- row FOR NO KEY UPDATE; 4. implicit KEY SHARE on the from / to participant rows and the bill (ledger
-- FKs) and on the caller's profile (event actor). It takes nothing mark_paid doesn't, in the same
-- order, so the walk of 20261127140001 and of 20261130212721 covers it: tombstone_account takes the
-- bill KEY SHARE (no conflict with FOR SHARE) and no participant row; a deleted profile is frozen
-- and nobody locks it above KEY SHARE.
--
-- Grants: EXECUTE for authenticated only (revoked from public, anon, service_role). No table grant
-- changes; the ledger stays writable only by security definer functions.
--
-- Rollback: drop function public.mark_paid_outside(uuid, uuid, bigint, integer, text); the kind
-- 'paid_outside' must stay in the constraint once any such event exists (events are append-only).

begin;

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
  'account_deleted',
  'paid_outside'
));

create function public.mark_paid_outside(
  p_bill_id uuid,
  p_user_id uuid,
  p_expected_net bigint,
  p_cents integer,
  p_plan_key text default null
)
returns table (recorded_at timestamptz, created boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
  v_state text;
  v_net bigint;
  v_at timestamptz;
begin
  -- 0. Signed out.
  if v_uid is null then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  -- 1. Who may act, before any lock.
  if not exists (
    select 1 from public.bill_participants as bp
    where bp.bill_id = p_bill_id and bp.user_id = v_uid
  ) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  -- 2. The bill first (FOR SHARE, as mark_paid), then re-check.
  perform 1 from public.bills as b where b.id = p_bill_id for share;
  if not found or not exists (
    select 1 from public.bill_participants as bp
    where bp.bill_id = p_bill_id and bp.user_id = v_uid
  ) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  -- 3. Amounts.
  if p_cents is null or p_cents < 1 or p_cents > 99999999
     or p_expected_net is null or p_expected_net < -99999999 or p_expected_net > 99999999 then
    raise exception using errcode = '22023', message = 'invalid_amount';
  end if;

  -- 4. Plan key format.
  if p_plan_key is not null and p_plan_key !~ '^[0-9a-f]{16}$' then
    raise exception using errcode = '22023', message = 'invalid_plan_key';
  end if;

  -- 5. Only a current payer of the bill.
  if v_uid not in (select private.bill_payer_ids(p_bill_id)) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  -- 6. Only for a deleted account on this bill.
  if p_user_id is null
     or p_user_id = v_uid
     or not exists (select 1 from public.bill_participants as bp
                    where bp.bill_id = p_bill_id and bp.user_id = p_user_id)
     or not exists (select 1 from public.profiles as p
                    where p.id = p_user_id and p.deleted_at is not null) then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  -- 7-8. The bill's state, as mark_paid checks it for the ower.
  if not private.payers_valid(p_bill_id) then
    raise exception using errcode = '22023', message = 'payers_stale';
  end if;

  v_state := private.settle_state(p_bill_id, p_user_id);
  if v_state = 'all_zero' then
    raise exception using errcode = '22023', message = 'all_zero';
  end if;
  if v_state is null or v_state not in ('final', 'early') then
    raise exception using errcode = '22023', message = 'not_complete';
  end if;

  -- 9. The pair's lock: the ower's participant row, as mark_paid.
  perform 1 from public.bill_participants as bp
  where bp.bill_id = p_bill_id and bp.user_id = p_user_id
  for no key update;

  select ps.net, ps.mark_at into v_net, v_at
  from private.pair_state(p_bill_id, p_user_id, v_uid) as ps;

  -- 10. A retry after a lost answer: already exactly where the plan wanted it.
  if v_net = p_expected_net + p_cents then
    return query select v_at, false;
    return;
  end if;

  -- 11. The ledger moved since the screen computed the amount.
  if v_net <> p_expected_net then
    raise exception using errcode = '22023', message = 'mark_changed';
  end if;

  -- 12. The entry, the pair's flag, one event.
  insert into public.bill_payments
    (bill_id, from_user, to_user, cents, method, plan_key, recorded_by)
  values (p_bill_id, p_user_id, v_uid, p_cents, 'other', p_plan_key, v_uid)
  returning recorded_at into v_at;

  delete from public.bill_payment_flags as f
  where f.bill_id = p_bill_id and f.from_user = p_user_id and f.to_user = v_uid;

  perform private.log_event(
    p_bill_id, v_uid, 'paid_outside', null,
    jsonb_build_object('user_id', p_user_id, 'payer_id', v_uid, 'cents', p_cents, 'method', 'other')
  );
  return query select v_at, true;
end;
$$;

comment on function public.mark_paid_outside(uuid, uuid, bigint, integer, text) is
  'Delete account A1 Q3: the payer records that a deleted account paid them outside SplitIt '
  '(p_cents, method other). Errors: 42501 not_allowed; 22023 invalid_amount, invalid_plan_key, '
  'payers_stale, all_zero, not_complete, mark_changed, in_group. Idempotent on retry.';

alter function public.mark_paid_outside(uuid, uuid, bigint, integer, text) owner to postgres;
revoke execute on function public.mark_paid_outside(uuid, uuid, bigint, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.mark_paid_outside(uuid, uuid, bigint, integer, text) to authenticated;

commit;
