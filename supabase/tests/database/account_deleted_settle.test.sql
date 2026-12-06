-- pgTAP tests for delete account Amendment A1 Q3 (20261130212726_account_deleted_settle.sql):
-- public.mark_paid_outside, the payer recording "paid outside SplitIt" for a route owed by a
-- deleted account. Cases: only the payer, only for a deleted account, the exact remaining amount,
-- idempotent, 42501 for anyone else.
--
-- Every assertion filters to the fixture rows below (the local DB may hold real data). Fixture ids
-- start with af400000. Users: H ..01 (host), P ..02 (payer), D ..03 (owes 1000, paid 400 early,
-- then deletes their account), O ..04 (a live ower), Q ..05 (stranger). Bill X: H hosts; P, D, O
-- join; Dd 1000 (D), Oo 500 (O), Hh 300 (H); P pays. Group G (P, D) with receipt GR.

begin;

create extension if not exists pgtap with schema extensions;

select plan(22);

create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('af400000-0000-0000-0000-0000000000' || p)::uuid
$$;
create function pg_temp.act(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.run(p_user uuid, p_sql text) returns void language plpgsql as $$
begin
  perform pg_temp.act(p_user);
  set local role authenticated;
  execute p_sql;
  reset role;
end $$;
create function pg_temp.as_sql(p_user uuid, p_sql text) returns text language sql immutable as $$
  select format('select pg_temp.run(%L::uuid, %L)', p_user, p_sql)
$$;
create function pg_temp.bid(p_tag text) returns uuid language sql stable as
  $$ select current_setting('test.bill_' || p_tag)::uuid $$;
create function pg_temp.li(p_tag text, p_name text) returns uuid language sql stable as $$
  select li.id from public.line_items as li where li.bill_id = pg_temp.bid(p_tag) and li.name = p_name
$$;
create function pg_temp.item(p_pos integer, p_name text, p_cents integer) returns jsonb
language sql immutable as $$
  select jsonb_build_object('name', p_name, 'note', null, 'group_position', p_pos,
    'unit_index', 0, 'group_size', 1, 'total_cents', p_cents)
$$;
create function pg_temp.mk(p_tag text, p_host uuid, p_rows jsonb, p_total integer, p_joiners uuid[])
returns void language plpgsql as $$
declare r record; j uuid;
begin
  perform pg_temp.act(p_host);
  set local role authenticated;
  select * into r from public.create_bill(p_rows, null, 0, 0, 0, 0, 0, p_total);
  reset role;
  perform set_config('test.bill_' || p_tag, r.bill_id::text, true);
  foreach j in array coalesce(p_joiners, '{}'::uuid[]) loop
    perform pg_temp.run(j, format('select public.join_bill(%L)', r.join_code));
  end loop;
end $$;
create function pg_temp.claim(p_user uuid, p_tag text, p_name text) returns void language sql as $$
  select pg_temp.run(p_user, format('select public.set_claim(%L::uuid, true)', pg_temp.li(p_tag, p_name)))
$$;
-- The call as text: mark_paid_outside(bill, user, expected_net, cents, key).
create function pg_temp.mpo(p_tag text, p_user uuid, p_expected bigint, p_cents integer,
                            p_key text default 'a1b2c3d4e5f60718') returns text language sql stable as $$
  select format('select * from public.mark_paid_outside(%L::uuid, %L::uuid, %s, %s, %L)',
    pg_temp.bid(p_tag), p_user, p_expected, coalesce(p_cents::text, 'null'), p_key)
$$;
-- Run it as p_caller and return "created" (or null).
create function pg_temp.mpo_run(p_caller uuid, p_sql text) returns boolean language plpgsql as $$
declare v boolean;
begin
  perform pg_temp.act(p_caller);
  set local role authenticated;
  execute 'select s.created from (' || p_sql || ') as s' into v;
  reset role;
  return v;
end $$;
create function pg_temp.net(p_tag text, p_from uuid, p_to uuid) returns bigint language sql stable as $$
  select ps.net from private.pair_state(pg_temp.bid(p_tag), p_from, p_to) as ps
$$;

insert into auth.users (id, email, raw_user_meta_data)
select pg_temp.u(v.s), 'accsettle-' || v.s || '@test.local', jsonb_build_object('full_name', v.name)
from (values ('01', 'Hal S'), ('02', 'Pam S'), ('03', 'Dot S'), ('04', 'Oz S'), ('05', 'Quin S')) as v(s, name);

select pg_temp.mk('x', pg_temp.u('01'),
  jsonb_build_array(pg_temp.item(0, 'Dd', 1000), pg_temp.item(1, 'Oo', 500), pg_temp.item(2, 'Hh', 300)), 1800,
  array[pg_temp.u('02'), pg_temp.u('03'), pg_temp.u('04')]);
select pg_temp.claim(pg_temp.u('03'), 'x', 'Dd');
select pg_temp.claim(pg_temp.u('04'), 'x', 'Oo');
select pg_temp.claim(pg_temp.u('01'), 'x', 'Hh');
select pg_temp.run(pg_temp.u('01'), format('select public.set_payer(%L::uuid, %L::uuid)', pg_temp.bid('x'), pg_temp.u('02')));
-- D pays 400 of their 1000 before deleting.
select pg_temp.run(pg_temp.u('03'), format('select * from public.mark_paid(%L::uuid, %L::uuid, 400, %L)',
  pg_temp.bid('x'), pg_temp.u('02'), 'venmo'));

-- G (P, D) with a receipt GR that P hosts and D claims.
select pg_temp.run(pg_temp.u('02'), format('select public.create_group(%L::uuid, %L)', pg_temp.u('a1'), 'Settle group'));
select pg_temp.run(pg_temp.u('03'), format('select public.join_group(%L)',
  (select join_code from public.groups where id = pg_temp.u('a1'))));
select pg_temp.mk('gr', pg_temp.u('02'), jsonb_build_array(pg_temp.item(0, 'Gg', 700)), 700, null);
select pg_temp.run(pg_temp.u('02'), format('select public.attach_bill_to_group(%L::uuid, %L::uuid)', pg_temp.bid('gr'), pg_temp.u('a1')));
select pg_temp.claim(pg_temp.u('03'), 'gr', 'Gg');

-- ---------------------------------------------------------------------------
-- Only for a deleted account (D is still live here)
-- ---------------------------------------------------------------------------
select throws_ok(pg_temp.as_sql(pg_temp.u('02'), pg_temp.mpo('x', pg_temp.u('03'), 400, 600)),
  '42501', 'not_allowed', 'Q3: the payer can''t use it for a live account (D before deleting)'); -- 1

delete from auth.users where id = pg_temp.u('03');

-- ---------------------------------------------------------------------------
-- 42501 for anyone but the payer
-- ---------------------------------------------------------------------------
select throws_ok(pg_temp.as_sql(pg_temp.u('04'), pg_temp.mpo('x', pg_temp.u('03'), 400, 600)),
  '42501', 'not_allowed', 'Q3: another participant (O, not the payer) gets 42501');        -- 2
select throws_ok(pg_temp.as_sql(pg_temp.u('01'), pg_temp.mpo('x', pg_temp.u('03'), 400, 600)),
  '42501', 'not_allowed', 'Q3: the host who isn''t the payer gets 42501');                -- 3
select throws_ok(pg_temp.as_sql(pg_temp.u('05'), pg_temp.mpo('x', pg_temp.u('03'), 400, 600)),
  '42501', 'not_allowed', 'Q3: a stranger to the bill gets 42501');                       -- 4
select throws_ok(pg_temp.as_sql(pg_temp.u('03'), pg_temp.mpo('x', pg_temp.u('02'), 0, 600)),
  '42501', 'not_allowed', 'Q3: the deleted account''s stale token gets 42501 (not a payer)'); -- 5
set local role anon;
select throws_ok(pg_temp.mpo('x', pg_temp.u('03'), 400, 600), '42501', null,
  'Q3: anon gets 42501 (no EXECUTE)');                                                     -- 6
reset role;
select throws_ok(pg_temp.as_sql(pg_temp.u('02'), pg_temp.mpo('x', pg_temp.u('04'), 0, 500)),
  '42501', 'not_allowed', 'Q3: the payer can''t use it for a live ower (O)');              -- 7
select throws_ok(pg_temp.as_sql(pg_temp.u('02'), pg_temp.mpo('x', pg_temp.u('02'), 0, 500)),
  '42501', 'not_allowed', 'Q3: ... nor for themselves');                                   -- 8

-- ---------------------------------------------------------------------------
-- Input and stale checks
-- ---------------------------------------------------------------------------
select throws_ok(pg_temp.as_sql(pg_temp.u('02'), pg_temp.mpo('x', pg_temp.u('03'), 400, 0)),
  '22023', 'invalid_amount', 'Q3: 0 cents is invalid_amount');                             -- 9
select throws_ok(pg_temp.as_sql(pg_temp.u('02'), pg_temp.mpo('x', pg_temp.u('03'), 400, 600, 'NOT-A-KEY')),
  '22023', 'invalid_plan_key', 'Q3: a malformed plan key is invalid_plan_key');            -- 10
select throws_ok(pg_temp.as_sql(pg_temp.u('02'), pg_temp.mpo('x', pg_temp.u('03'), 0, 1000)),
  '22023', 'mark_changed', 'Q3: a stale screen (expected net 0, the ledger holds 400) is mark_changed'); -- 11
select is(
  (select count(*)::int from public.bill_payments where bill_id = pg_temp.bid('x') and from_user = pg_temp.u('03')),
  1, 'Q3: the refused calls wrote nothing (D''s one early entry only)');                  -- 12

-- ---------------------------------------------------------------------------
-- The payer records the exact remaining amount
-- ---------------------------------------------------------------------------
select is(pg_temp.mpo_run(pg_temp.u('02'), pg_temp.mpo('x', pg_temp.u('03'), 400, 600)), true,
  'Q3: the payer records D''s remaining 600 (created = true)');                            -- 13
select results_eq(
  format($$ select cents, method, plan_key, recorded_by from public.bill_payments
            where bill_id = %L and from_user = %L and to_user = %L order by recorded_at, id $$,
         pg_temp.bid('x'), pg_temp.u('03'), pg_temp.u('02')),
  format($$ values (400, 'venmo'::text, null::text, %L::uuid), (600, 'other'::text, 'a1b2c3d4e5f60718'::text, %L::uuid) $$,
         pg_temp.u('03'), pg_temp.u('02')),
  'Q3: one new entry D -> P of exactly 600, method other, under the plan key, recorded by P'); -- 14
select is(pg_temp.net('x', pg_temp.u('03'), pg_temp.u('02')), 1000::bigint,
  'Q3: the pair now nets exactly D''s share (400 + 600 = 1000)');                         -- 15
select results_eq(
  format($$ select actor_id, details from public.bill_events
            where bill_id = %L and kind = 'paid_outside' $$, pg_temp.bid('x')),
  format($$ values (%L::uuid, %L::jsonb) $$, pg_temp.u('02'),
         jsonb_build_object('user_id', pg_temp.u('03'), 'payer_id', pg_temp.u('02'), 'cents', 600, 'method', 'other')),
  'Q3: exactly one paid_outside event (actor P; user_id, payer_id, cents, method)');      -- 16

-- ---------------------------------------------------------------------------
-- Idempotent
-- ---------------------------------------------------------------------------
select is(pg_temp.mpo_run(pg_temp.u('02'), pg_temp.mpo('x', pg_temp.u('03'), 400, 600)), false,
  'Q3: the same call again (a retry after a lost answer) succeeds with created = false');  -- 17
select ok(
  (select count(*) from public.bill_payments where bill_id = pg_temp.bid('x') and from_user = pg_temp.u('03')) = 2
  and (select count(*) from public.bill_events where bill_id = pg_temp.bid('x') and kind = 'paid_outside') = 1,
  'Q3: ... and writes no entry and no event');                                             -- 18
select throws_ok(pg_temp.as_sql(pg_temp.u('02'), pg_temp.mpo('x', pg_temp.u('03'), 400, 300)),
  '22023', 'mark_changed', 'Q3: a different amount on the old token is mark_changed, not a second payment'); -- 19

-- ---------------------------------------------------------------------------
-- Other routes untouched; group bills refused; grants
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from public.bill_payments where bill_id = pg_temp.bid('x') and from_user <> pg_temp.u('03')),
  0, 'Q3: no other route of X changed (O still owes; no entry from anyone else)');        -- 20
select throws_ok(pg_temp.as_sql(pg_temp.u('02'), pg_temp.mpo('gr', pg_temp.u('03'), 0, 700)),
  '22023', 'in_group', 'Q3: a group receipt is refused (in_group: groups use record_payment)'); -- 21
select ok(
  has_function_privilege('authenticated', 'public.mark_paid_outside(uuid, uuid, bigint, integer, text)', 'execute')
  and not has_function_privilege('anon', 'public.mark_paid_outside(uuid, uuid, bigint, integer, text)', 'execute')
  and not has_function_privilege('service_role', 'public.mark_paid_outside(uuid, uuid, bigint, integer, text)', 'execute')
  and (select p.prosecdef and p.proconfig = array['search_path=""'] and pg_get_userbyid(p.proowner) = 'postgres'
       from pg_proc as p where p.oid = 'public.mark_paid_outside(uuid, uuid, bigint, integer, text)'::regprocedure),
  'Q3: EXECUTE for authenticated only; security definer, search_path '''', owner postgres'); -- 22

select * from finish();
rollback;
