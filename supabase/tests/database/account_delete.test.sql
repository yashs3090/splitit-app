-- pgTAP tests for delete account T2 (20261130212721_account_delete.sql; spec
-- docs/specs/2026-12-01-delete-account.md, contracts T, D and L, criteria 9-24).
--
-- Every assertion filters to the fixture rows below (the local DB may hold real data). Fixture ids
-- start with ad200000. Users: H ..01 (host), P ..02 (payer), D ..03 (deletes their account),
-- O ..04 (other), O2 ..05 (deleted by the admin path), W ..06 (joins SG, then leaves).
-- Bills: X (H hosts, P pays; D claims incl. a split row, D marked paid, O's mark flagged Not
--   received), Y (H hosts, D the only payer), Z (D hosts; H and O on it), S (D alone), K (O hosts,
--   D joins and is the only claimer), GR (G's receipt, D "not part of this"), RS (SG's receipt),
--   V (H hosts, O2 on it).
-- Groups: G (D created it; O and H; expenses both ways, a payment D->O, GR), SG (D, W left: D is
--   the last member), G2 (H and O2).

begin;

create extension if not exists pgtap with schema extensions;

select plan(54);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('ad200000-0000-0000-0000-0000000000' || p)::uuid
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
create function pg_temp.item(p_pos integer, p_name text, p_cents integer) returns jsonb
language sql immutable as $$
  select jsonb_build_object('name', p_name, 'note', null, 'group_position', p_pos,
    'unit_index', 0, 'group_size', 1, 'total_cents', p_cents)
$$;
create function pg_temp.bid(p_tag text) returns uuid language sql stable as
  $$ select current_setting('test.bill_' || p_tag)::uuid $$;
create function pg_temp.li(p_tag text, p_name text) returns uuid language sql stable as $$
  select li.id from public.line_items as li where li.bill_id = pg_temp.bid(p_tag) and li.name = p_name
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
create function pg_temp.gcode(p_group uuid) returns text language sql stable as
  $$ select g.join_code from public.groups as g where g.id = p_group $$;
create function pg_temp.body(p regprocedure) returns text language sql as $$
  select lower(prosrc) from pg_proc where oid = p
$$;
create function pg_temp.pos(p_body text, p_needle text, p_from integer default 1) returns integer
language sql immutable as $$
  select nullif(strpos(substr(p_body, p_from), p_needle), 0) + p_from - 1
$$;
-- Every money input of one bill, each table ordered by its primary key (criterion 9).
create function pg_temp.money(p_bill uuid) returns text language sql stable as $$
  select concat_ws('|',
    (select md5(coalesce(string_agg(t::text, ',' order by t.id), '')) from public.line_items as t where t.bill_id = p_bill),
    (select md5(coalesce(string_agg(t::text, ',' order by t.line_item_id, t.user_id), '')) from public.claims as t where t.bill_id = p_bill),
    (select md5(coalesce(string_agg(t::text, ',' order by t.user_id), '')) from public.bill_participants as t where t.bill_id = p_bill),
    (select md5(coalesce(string_agg(t::text, ',' order by t.user_id), '')) from public.bill_payers as t where t.bill_id = p_bill),
    (select md5(coalesce(string_agg(t::text, ',' order by t.id), '')) from public.bill_payments as t where t.bill_id = p_bill),
    (select md5(coalesce(string_agg(t::text, ',' order by t.from_user, t.to_user), '')) from public.bill_payment_flags as t where t.bill_id = p_bill),
    (select md5(coalesce(string_agg(t::text, ',' order by t.user_id), '')) from public.bill_not_part as t where t.bill_id = p_bill),
    (select md5(t::text) from public.bills as t where t.id = p_bill))
$$;
create function pg_temp.events(p_bill uuid, p_kind text) returns integer language sql stable as $$
  select count(*)::int from public.bill_events as e where e.bill_id = p_bill and e.kind = p_kind
$$;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data)
select pg_temp.u(v.s), 'accdel-' || v.s || '@test.local', jsonb_build_object('full_name', v.name)
from (values ('01', 'Hal AD'), ('02', 'Pam AD'), ('03', 'Dot AD'), ('04', 'Oz AD'),
             ('05', 'Ola AD'), ('06', 'Wes AD')) as v(s, name);
update public.profiles set venmo_username = 'dot-ad-venmo' where id = pg_temp.u('03');
select pg_temp.run(pg_temp.u('03'), $$ select public.set_username('dot_ad_picked') $$);

-- X: H hosts; P, D, O join. Fries (D), Soup split D 2 / O 1, Cake (H), Pie (P). P pays.
select pg_temp.mk('x', pg_temp.u('01'),
  jsonb_build_array(pg_temp.item(0, 'Fries', 900), pg_temp.item(1, 'Soup', 600),
                    pg_temp.item(2, 'Cake', 300), pg_temp.item(3, 'Pie', 200)), 2000,
  array[pg_temp.u('02'), pg_temp.u('03'), pg_temp.u('04')]);
select pg_temp.claim(pg_temp.u('03'), 'x', 'Fries');
select pg_temp.claim(pg_temp.u('03'), 'x', 'Soup');
select pg_temp.claim(pg_temp.u('04'), 'x', 'Soup');
select pg_temp.run(pg_temp.u('03'), format('select public.set_item_split(%L, %L::jsonb)',
  pg_temp.li('x', 'Soup'), jsonb_build_object(pg_temp.u('03'), 2, pg_temp.u('04'), 1)));
select pg_temp.claim(pg_temp.u('01'), 'x', 'Cake');
select pg_temp.claim(pg_temp.u('02'), 'x', 'Pie');
select pg_temp.run(pg_temp.u('01'), format('select public.set_payer(%L::uuid, %L::uuid)', pg_temp.bid('x'), pg_temp.u('02')));
select pg_temp.run(pg_temp.u('03'), format('select * from public.mark_paid(%L::uuid, %L::uuid, 1000, %L)', pg_temp.bid('x'), pg_temp.u('02'), 'venmo'));
select pg_temp.run(pg_temp.u('04'), format('select * from public.mark_paid(%L::uuid, %L::uuid, 200, %L)', pg_temp.bid('x'), pg_temp.u('02'), 'venmo'));
select pg_temp.run(pg_temp.u('02'), format('select public.mark_not_received(%L::uuid, %L::uuid, %L::uuid, 200, %L::timestamptz)',
  pg_temp.bid('x'), pg_temp.u('04'), pg_temp.u('02'),
  (select ps.mark_at from private.pair_state(pg_temp.bid('x'), pg_temp.u('04'), pg_temp.u('02')) as ps)));
select pg_temp.run(pg_temp.u('03'), format('select public.mark_bill_seen(%L)', pg_temp.bid('x')));
select pg_temp.run(pg_temp.u('04'), format('select public.mark_bill_seen(%L)', pg_temp.bid('x')));

-- Y: H hosts; D and O join. Rice (O), Tea (D). D is the only payer.
select pg_temp.mk('y', pg_temp.u('01'),
  jsonb_build_array(pg_temp.item(0, 'Rice', 1000), pg_temp.item(1, 'Tea', 500)), 1500,
  array[pg_temp.u('03'), pg_temp.u('04')]);
select pg_temp.claim(pg_temp.u('04'), 'y', 'Rice');
select pg_temp.claim(pg_temp.u('03'), 'y', 'Tea');
select pg_temp.run(pg_temp.u('01'), format('select public.set_payer(%L::uuid, %L::uuid)', pg_temp.bid('y'), pg_temp.u('03')));

-- Z: D hosts; H and O join.
select pg_temp.mk('z', pg_temp.u('03'),
  jsonb_build_array(pg_temp.item(0, 'Pho', 800), pg_temp.item(1, 'Bun', 700)), 1500,
  array[pg_temp.u('01'), pg_temp.u('04')]);
select pg_temp.claim(pg_temp.u('01'), 'z', 'Pho');
select pg_temp.claim(pg_temp.u('04'), 'z', 'Bun');

-- S: D alone. K: O hosts, D joins and is the only claimer.
select pg_temp.mk('s', pg_temp.u('03'), jsonb_build_array(pg_temp.item(0, 'Solo', 400)), 400, null);
select pg_temp.claim(pg_temp.u('03'), 's', 'Solo');
select pg_temp.mk('k', pg_temp.u('04'), jsonb_build_array(pg_temp.item(0, 'Kale', 300)), 300, array[pg_temp.u('03')]);
select pg_temp.claim(pg_temp.u('03'), 'k', 'Kale');

-- G: D creates; O and H join. Expenses both ways, a payment D->O, a receipt GR (D opts out).
select pg_temp.run(pg_temp.u('03'), format('select public.create_group(%L::uuid, %L)', pg_temp.u('a1'), 'AD group'));
select pg_temp.run(pg_temp.u('04'), format('select public.join_group(%L)', pg_temp.gcode(pg_temp.u('a1'))));
select pg_temp.run(pg_temp.u('01'), format('select public.join_group(%L)', pg_temp.gcode(pg_temp.u('a1'))));
select pg_temp.run(pg_temp.u('03'), format('select public.add_expense(%L::uuid, %L::uuid, %L, %L::uuid, 900, %L, %L::jsonb)',
  pg_temp.u('e1'), pg_temp.u('a1'), 'Cab', pg_temp.u('03'), 'equal',
  jsonb_build_object(pg_temp.u('03'), 1, pg_temp.u('04'), 1, pg_temp.u('01'), 1)));
select pg_temp.run(pg_temp.u('04'), format('select public.add_expense(%L::uuid, %L::uuid, %L, %L::uuid, 600, %L, %L::jsonb)',
  pg_temp.u('e2'), pg_temp.u('a1'), 'Snacks', pg_temp.u('04'), 'equal',
  jsonb_build_object(pg_temp.u('03'), 1, pg_temp.u('04'), 1)));
select pg_temp.run(pg_temp.u('03'), format('select public.record_payment(%L::uuid, %L::uuid, %L::uuid, %L::uuid, 100, %L, %L)',
  pg_temp.u('f1'), pg_temp.u('a1'), pg_temp.u('03'), pg_temp.u('04'), 'venmo', 'manual'));
select pg_temp.mk('gr', pg_temp.u('01'), jsonb_build_array(pg_temp.item(0, 'Gr', 600)), 600, null);
select pg_temp.run(pg_temp.u('01'), format('select public.attach_bill_to_group(%L::uuid, %L::uuid)', pg_temp.bid('gr'), pg_temp.u('a1')));
select pg_temp.claim(pg_temp.u('04'), 'gr', 'Gr');
select pg_temp.run(pg_temp.u('03'), format('select public.set_not_part(%L, true)', pg_temp.bid('gr')));
select pg_temp.run(pg_temp.u('03'), format('select public.set_group_hidden(%L, true)', pg_temp.u('a1')));
select pg_temp.run(pg_temp.u('04'), format('select public.set_group_hidden(%L, true)', pg_temp.u('a1')));

-- SG: D creates, W joins and leaves (criterion 20). An expense and a receipt RS.
select pg_temp.run(pg_temp.u('03'), format('select public.create_group(%L::uuid, %L)', pg_temp.u('a2'), 'AD solo group'));
select pg_temp.run(pg_temp.u('06'), format('select public.join_group(%L)', pg_temp.gcode(pg_temp.u('a2'))));
select pg_temp.run(pg_temp.u('06'), format('select public.leave_group(%L)', pg_temp.u('a2')));
select pg_temp.run(pg_temp.u('03'), format('select public.add_expense(%L::uuid, %L::uuid, %L, %L::uuid, 500, %L, %L::jsonb)',
  pg_temp.u('e3'), pg_temp.u('a2'), 'Solo cab', pg_temp.u('03'), 'equal', jsonb_build_object(pg_temp.u('03'), 1)));
select pg_temp.mk('rs', pg_temp.u('03'), jsonb_build_array(pg_temp.item(0, 'Rs', 200)), 200, null);
select pg_temp.claim(pg_temp.u('03'), 'rs', 'Rs');
select pg_temp.run(pg_temp.u('03'), format('select public.attach_bill_to_group(%L::uuid, %L::uuid)', pg_temp.bid('rs'), pg_temp.u('a2')));
select pg_temp.run(pg_temp.u('03'), format('select public.set_group_hidden(%L, true)', pg_temp.u('a2')));

-- Auth rows for D (criterion 12): an identity, a session with a refresh token, an MFA factor.
insert into auth.identities (provider_id, user_id, identity_data, provider)
values ('ad200000-google-03', pg_temp.u('03'), '{"sub":"ad200000-google-03"}', 'google');
insert into auth.sessions (id, user_id) values (pg_temp.u('5e'), pg_temp.u('03'));
insert into auth.refresh_tokens (token, user_id, session_id, revoked)
values ('ad200000-refresh-03', pg_temp.u('03')::text, pg_temp.u('5e'), false);
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
values (pg_temp.u('af'), pg_temp.u('03'), 'ad200000 totp', 'totp', 'unverified', now(), now());
-- Review R3: Supabase Auth rows with no FK to auth.users. Audit entries D made (actor_id) and one
-- that names D (traits.user_id, as Auth writes for an admin action), plus an unrelated entry for O;
-- an unfinished PKCE flow of D.
insert into auth.audit_log_entries (id, payload, created_at) values
  (pg_temp.u('b1'), json_build_object('action', 'login', 'actor_id', pg_temp.u('03'),
     'actor_username', 'accdel-03@test.local', 'traits', json_build_object('provider', 'google')), now()),
  (pg_temp.u('b2'), json_build_object('action', 'user_signedup', 'actor_id', '00000000-0000-0000-0000-000000000000',
     'actor_username', 'service_role', 'traits', json_build_object('user_email', 'accdel-03@test.local',
     'user_id', pg_temp.u('03'))), now()),
  (pg_temp.u('b3'), json_build_object('action', 'login', 'actor_id', pg_temp.u('04'),
     'actor_username', 'accdel-04@test.local'), now());
insert into auth.flow_state (id, user_id, auth_code, code_challenge_method, code_challenge, provider_type,
                             provider_access_token, provider_refresh_token, authentication_method)
values (pg_temp.u('b4'), pg_temp.u('03'), 'ad200000-code', 's256', 'ad200000-challenge', 'google',
        'ad200000-provider-access', 'ad200000-provider-refresh', 'oauth');

-- Snapshots before.
create temp table before_money as
  select t.tag, pg_temp.money(pg_temp.bid(t.tag)) as h
  from unnest(array['x', 'y', 'z', 'gr', 'k']) as t(tag);
create temp table before_misc as select
  private.group_money_fingerprint(pg_temp.u('a1')) as g_fp,
  (select count(*) from public.group_members where group_id = pg_temp.u('a1'))::text || '/' ||
  (select count(*) from public.expenses where group_id = pg_temp.u('a1')) || '/' ||
  (select count(*) from public.expense_shares where group_id = pg_temp.u('a1')) || '/' ||
  (select count(*) from public.group_payments where group_id = pg_temp.u('a1')) as g_counts,
  pg_temp.events(pg_temp.bid('y'), 'payers_changed') as y_payers_changed,
  (select count(*)::int from public.bill_seen where bill_id = pg_temp.bid('x') and user_id = pg_temp.u('04')) as o_seen,
  (select count(*)::int from public.group_hidden where group_id = pg_temp.u('a1') and user_id = pg_temp.u('04')) as o_hidden,
  (select count(*)::int from public.bill_seen where user_id = pg_temp.u('03'))
  + (select count(*)::int from public.group_hidden where user_id = pg_temp.u('03')) as d_private;

select ok(
  (select d_private >= 3 and o_seen = 1 and o_hidden = 1 from before_misc)
  and (select count(*) from public.bill_not_part where bill_id = pg_temp.bid('gr') and user_id = pg_temp.u('03')) = 1
  and (select count(*) from public.bill_payment_flags where bill_id = pg_temp.bid('x')) = 1
  and (select count(*) from public.claims where bill_id = pg_temp.bid('x') and user_id = pg_temp.u('03') and parts = 2) = 1
  and (select count(*) from auth.identities where user_id = pg_temp.u('03')) = 1
  and (select count(*) from auth.sessions where user_id = pg_temp.u('03')) = 1
  and (select count(*) from auth.refresh_tokens where user_id = pg_temp.u('03')::text) = 1
  and (select count(*) from auth.mfa_factors where user_id = pg_temp.u('03')) = 1
  and (select count(*) from auth.audit_log_entries where id in (pg_temp.u('b1'), pg_temp.u('b2'), pg_temp.u('b3'))) = 3
  and (select count(*) from auth.flow_state where user_id = pg_temp.u('03')) = 1,
  'positive control: D''s seen / hidden rows, the opt-out, the flag, the split claim and the auth rows (audit, flow state included) exist before'); -- 1

-- ---------------------------------------------------------------------------
-- Criterion 15 (first half): D deletes their own account
-- ---------------------------------------------------------------------------
select lives_ok(pg_temp.as_sql(pg_temp.u('03'), 'select public.delete_my_account()'),
  'c15: delete_my_account as D succeeds');                                                  -- 2

-- ---------------------------------------------------------------------------
-- Criterion 9: MR-1 on bills, byte for byte
-- ---------------------------------------------------------------------------
select is(pg_temp.money(pg_temp.bid('x')), (select h from before_money where tag = 'x'),
  'c9: bill X (P pays; D claims incl. a 2-of-3 split, D marked paid, a flag): every money row identical'); -- 3
select is(pg_temp.money(pg_temp.bid('y')), (select h from before_money where tag = 'y'),
  'c9: bill Y (D the only payer): every money row identical');                            -- 4
select is(pg_temp.money(pg_temp.bid('z')), (select h from before_money where tag = 'z'),
  'c9: bill Z (D the host): every money row identical');                                   -- 5
select is(pg_temp.money(pg_temp.bid('gr')), (select h from before_money where tag = 'gr'),
  'c9: group receipt GR (D not part of it): every money row identical, bill_not_part kept'); -- 6
select is((select host_id from public.bills where id = pg_temp.bid('z')), pg_temp.u('03'),
  'c9: Z still has host_id = D');                                                           -- 7

-- ---------------------------------------------------------------------------
-- Criterion 10: MR-1 on groups
-- ---------------------------------------------------------------------------
select is(private.group_money_fingerprint(pg_temp.u('a1')), (select g_fp from before_misc),
  'c10: group G''s money fingerprint is unchanged');                                       -- 8
select is(
  (select count(*) from public.group_members where group_id = pg_temp.u('a1'))::text || '/' ||
  (select count(*) from public.expenses where group_id = pg_temp.u('a1')) || '/' ||
  (select count(*) from public.expense_shares where group_id = pg_temp.u('a1')) || '/' ||
  (select count(*) from public.group_payments where group_id = pg_temp.u('a1')),
  (select g_counts from before_misc),
  'c10: G''s group_members / expenses / expense_shares / group_payments counts are unchanged'); -- 9
select is((select created_by from public.groups where id = pg_temp.u('a1')), pg_temp.u('03'),
  'c10: G''s created_by is still D');                                                       -- 10

-- ---------------------------------------------------------------------------
-- Criterion 11: no payer reset on Y
-- ---------------------------------------------------------------------------
select ok(
  (select payer_id = pg_temp.u('03') from public.bills where id = pg_temp.bid('y'))
  and pg_temp.events(pg_temp.bid('y'), 'payers_changed') = (select y_payers_changed from before_misc),
  'c11: Y''s payer is still D and no payers_changed event was written (ledger: criterion 9)'); -- 11

-- ---------------------------------------------------------------------------
-- Criterion 12: auth rows gone; the tombstone's exact values
-- ---------------------------------------------------------------------------
select is(
  (select count(*) from auth.users where id = pg_temp.u('03'))::int
  + (select count(*) from auth.identities where user_id = pg_temp.u('03'))::int
  + (select count(*) from auth.sessions where user_id = pg_temp.u('03'))::int
  + (select count(*) from auth.refresh_tokens where user_id = pg_temp.u('03')::text)::int
  + (select count(*) from auth.mfa_factors where user_id = pg_temp.u('03'))::int
  + (select count(*) from auth.one_time_tokens where user_id = pg_temp.u('03'))::int,
  0, 'c12: auth.users, identities, sessions, refresh_tokens, mfa_factors and one_time_tokens rows of D are all gone'); -- 12
select results_eq(
  format($$ select display_name, username, username_locked_at, venmo_username, venmo_prompt_dismissed_at,
                   deleted_at is not null
            from public.profiles where id = %L $$, pg_temp.u('03')),
  $$ values ('Deleted account'::text, null::text, null::timestamptz, null::text, null::timestamptz, true) $$,
  'c12: D''s profile row exists with exactly contract T''s values');                      -- 13

select is(
  (select count(*)::int from auth.audit_log_entries
   where id in (pg_temp.u('b1'), pg_temp.u('b2')) or payload::text like '%accdel-03@%')
  + (select count(*)::int from auth.flow_state where user_id = pg_temp.u('03')),
  0, 'c12 / R3: D''s auth.audit_log_entries (as actor and as target, with the email) and auth.flow_state rows are gone'); -- 13b
select is((select count(*)::int from auth.audit_log_entries where id = pg_temp.u('b3')), 1,
  'c12 / R3: another user''s audit entry stays');                                          -- 13c

-- ---------------------------------------------------------------------------
-- Criterion 13: sole bill and group deleted; one event per kept bill / group
-- ---------------------------------------------------------------------------
select is(
  (select count(*) from public.bills where id = pg_temp.bid('s'))::int
  + (select count(*) from public.line_items where bill_id = pg_temp.bid('s'))::int
  + (select count(*) from public.claims where bill_id = pg_temp.bid('s'))::int
  + (select count(*) from public.bill_participants where bill_id = pg_temp.bid('s'))::int
  + (select count(*) from public.bill_events where bill_id = pg_temp.bid('s'))::int,
  0, 'c13: bill S (D alone) is gone with its rows, claims, participants and events');       -- 14
select is(
  (select count(*) from public.groups where id = pg_temp.u('a2'))::int
  + (select count(*) from public.group_members where group_id = pg_temp.u('a2'))::int
  + (select count(*) from public.group_events where group_id = pg_temp.u('a2'))::int
  + (select count(*) from public.expenses where group_id = pg_temp.u('a2'))::int
  + (select count(*) from public.expense_shares where group_id = pg_temp.u('a2'))::int
  + (select count(*) from public.group_payments where group_id = pg_temp.u('a2'))::int
  + (select count(*) from public.group_hidden where group_id = pg_temp.u('a2'))::int
  + (select count(*) from public.bills where id = pg_temp.bid('rs'))::int
  + (select count(*) from public.line_items where bill_id = pg_temp.bid('rs'))::int
  + (select count(*) from public.bill_participants where bill_id = pg_temp.bid('rs'))::int,
  0, 'c13 / c20: group SG (W left earlier, D the last member) is gone with its expense, receipt and events'); -- 15
select results_eq(
  format($$ select t.tag, (select count(*)::int from public.bill_events as e
                           where e.bill_id = t.id and e.kind = 'account_deleted'
                             and e.actor_id = %L and e.details = '{}'::jsonb and e.item_name is null)
            from (values ('x', %L::uuid), ('y', %L::uuid), ('z', %L::uuid), ('gr', %L::uuid), ('k', %L::uuid))
                 as t(tag, id) order by t.tag $$,
         pg_temp.u('03'), pg_temp.bid('x'), pg_temp.bid('y'), pg_temp.bid('z'), pg_temp.bid('gr'), pg_temp.bid('k')),
  $$ values ('gr', 1), ('k', 1), ('x', 1), ('y', 1), ('z', 1) $$,
  'c13: X, Y, Z, K and the group receipt GR each have exactly one account_deleted (actor D, details {})'); -- 16
select is(
  (select count(*)::int from public.bill_events as e
   where e.bill_id in (pg_temp.bid('x'), pg_temp.bid('y'), pg_temp.bid('z'), pg_temp.bid('gr'), pg_temp.bid('k'))
     and e.kind = 'account_deleted'),
  5, 'c13: no other account_deleted bill event (one per bill)');                            -- 17
select is(
  (select count(*)::int from public.group_events as e
   where e.group_id = pg_temp.u('a1') and e.kind = 'account_deleted'
     and e.actor_id = pg_temp.u('03') and e.details = '{}'::jsonb),
  1, 'c13: G has exactly one account_deleted (actor D, details {})');                       -- 18

-- ---------------------------------------------------------------------------
-- Criterion 14: owner-only usage data
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::int from public.bill_seen where user_id = pg_temp.u('03'))
  + (select count(*)::int from public.group_hidden where user_id = pg_temp.u('03')),
  0, 'c14: D''s bill_seen and group_hidden rows are gone');                               -- 19
select ok(
  (select count(*)::int from public.bill_seen where bill_id = pg_temp.bid('x') and user_id = pg_temp.u('04'))
    = (select o_seen from before_misc)
  and (select count(*)::int from public.group_hidden where group_id = pg_temp.u('a1') and user_id = pg_temp.u('04'))
    = (select o_hidden from before_misc),
  'c14: O''s bill_seen and group_hidden rows are unchanged');                               -- 20

-- ---------------------------------------------------------------------------
-- Criterion 15 (second half): retries, anon, signed out
-- ---------------------------------------------------------------------------
create temp table after_first as select
  (select deleted_at from public.profiles where id = pg_temp.u('03')) as deleted_at,
  (select count(*)::int from public.bill_events where actor_id = pg_temp.u('03')) as d_events,
  (select count(*)::int from public.group_events where actor_id = pg_temp.u('03')) as d_gevents;
select lives_ok(pg_temp.as_sql(pg_temp.u('03'), 'select public.delete_my_account()'),
  'c15: called again with D''s same (stale) JWT claims: success');                          -- 21
select ok(
  (select deleted_at from public.profiles where id = pg_temp.u('03')) = (select deleted_at from after_first)
  and (select count(*)::int from public.bill_events where actor_id = pg_temp.u('03')) = (select d_events from after_first)
  and (select count(*)::int from public.group_events where actor_id = pg_temp.u('03')) = (select d_gevents from after_first),
  'c15: the retry wrote nothing (no new event, deleted_at unchanged)');                    -- 22
set local role anon;
select throws_ok($$ select public.delete_my_account() $$, '42501', null,
  'c15: anon gets 42501');                                                                  -- 23
reset role;
set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated"}';
select throws_ok($$ select public.delete_my_account() $$, '42501', 'not_allowed',
  'c15: a signed-out caller (no sub) gets 42501 not_allowed');                             -- 24
reset role;

-- ---------------------------------------------------------------------------
-- Criterion 20: kept when someone else is on it
-- ---------------------------------------------------------------------------
select ok(
  exists (select 1 from public.bills where id = pg_temp.bid('k'))
  and (select count(*) from public.bill_participants where bill_id = pg_temp.bid('k')) = 2,
  'c20: bill K (D and O on it, only D claimed) is kept with both participants');           -- 25

-- ---------------------------------------------------------------------------
-- Criterion 21: MR-2 / MR-3 after the deletion
-- ---------------------------------------------------------------------------
select lives_ok(
  pg_temp.as_sql(pg_temp.u('04'), format('select * from public.mark_paid(%L::uuid, %L::uuid, 1000, %L, %L)',
    pg_temp.bid('y'), pg_temp.u('03'), 'cash', '0123456789abcdef')),
  'c21: O''s mark_paid(Y, D, 1000, cash, key) to the deleted payer succeeds (MR-2)');      -- 26
select is(
  (select count(*)::int from public.bill_payments
   where bill_id = pg_temp.bid('y') and from_user = pg_temp.u('04') and to_user = pg_temp.u('03')
     and cents = 1000 and method = 'cash'),
  1, 'c21: ... and the entry is on the ledger');                                           -- 27
select throws_ok(
  pg_temp.as_sql(pg_temp.u('03'), format('select public.mark_not_received(%L::uuid, %L::uuid, %L::uuid, 1000, %L::timestamptz)',
    pg_temp.bid('y'), pg_temp.u('04'), pg_temp.u('03'),
    (select ps.mark_at from private.pair_state(pg_temp.bid('y'), pg_temp.u('04'), pg_temp.u('03')) as ps))),
  '42501', 'account_deleted',
  'c21: mark_not_received with D''s stale claims on that pair is REFUSED (42501 account_deleted)'); -- 28
select is(
  (select count(*)::int from public.bill_payments
   where bill_id = pg_temp.bid('y') and from_user = pg_temp.u('04') and to_user = pg_temp.u('03')),
  1, 'c21: ... and O''s payment is still there');                                          -- 29
select lives_ok(
  pg_temp.as_sql(pg_temp.u('04'), format('select public.record_payment(%L::uuid, %L::uuid, %L::uuid, %L::uuid, 200, %L, %L)',
    pg_temp.u('f2'), pg_temp.u('a1'), pg_temp.u('03'), pg_temp.u('04'), 'other', 'manual')),
  'c21: O''s record_payment(G, from D, to O, other, manual) succeeds (MR-3)');            -- 30
select isnt(private.group_money_fingerprint(pg_temp.u('a1')), (select g_fp from before_misc),
  'c21: ... and it changes G''s money state (positive control for criterion 10)');         -- 31

-- ---------------------------------------------------------------------------
-- Criterion 16: the admin path (delete from auth.users as postgres) gives the same result
-- ---------------------------------------------------------------------------
select pg_temp.mk('v', pg_temp.u('01'), jsonb_build_array(pg_temp.item(0, 'Veg', 500)), 500, array[pg_temp.u('05')]);
select pg_temp.claim(pg_temp.u('05'), 'v', 'Veg');
select pg_temp.run(pg_temp.u('01'), format('select public.create_group(%L::uuid, %L)', pg_temp.u('a3'), 'AD admin group'));
select pg_temp.run(pg_temp.u('05'), format('select public.join_group(%L)', pg_temp.gcode(pg_temp.u('a3'))));
select pg_temp.mk('v2', pg_temp.u('05'), jsonb_build_array(pg_temp.item(0, 'Alone', 100)), 100, null);
select set_config('test.v_money', pg_temp.money(pg_temp.bid('v')), true);
select lives_ok(format($$ delete from auth.users where id = %L $$, pg_temp.u('05')),
  'c16: deleting O2''s auth user as postgres (dashboard / auth.admin.deleteUser) succeeds'); -- 32
select ok(
  pg_temp.money(pg_temp.bid('v')) = current_setting('test.v_money')
  and pg_temp.events(pg_temp.bid('v'), 'account_deleted') = 1
  and (select count(*) from public.group_events where group_id = pg_temp.u('a3') and kind = 'account_deleted'
         and actor_id = pg_temp.u('05')) = 1
  and (select count(*) from public.group_members where group_id = pg_temp.u('a3')) = 2
  and not exists (select 1 from public.bills where id = pg_temp.bid('v2'))
  and (select display_name = 'Deleted account' and username is null and deleted_at is not null
       from public.profiles where id = pg_temp.u('05')),
  'c16: same contract T: V''s money unchanged + one event, G2 kept + one event, O2''s solo bill gone, tombstone'); -- 33

-- ---------------------------------------------------------------------------
-- Criterion 17: EXECUTE
-- ---------------------------------------------------------------------------
select ok(
  not exists (
    select 1
    from unnest(array['private.tombstone_account(uuid)', 'private.delete_group_rows(uuid)',
                      'private.on_auth_user_deleted()', 'private.guard_flag_deleted_recipient()',
                      'private.guard_deleted_frozen()']) as f(sig),
         unnest(array['public', 'anon', 'authenticated', 'service_role']) as r(role)
    where case when r.role = 'public'
               then exists (select 1 from pg_proc as p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
                            where p.oid = f.sig::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE')
               else has_function_privilege(r.role, f.sig, 'execute') end),
  'c17: tombstone_account, delete_group_rows and the trigger functions: no EXECUTE for public, anon, authenticated, service_role'); -- 34
select ok(
  has_function_privilege('authenticated', 'public.delete_my_account()', 'execute')
  and not has_function_privilege('anon', 'public.delete_my_account()', 'execute')
  and not has_function_privilege('service_role', 'public.delete_my_account()', 'execute')
  and not exists (select 1 from pg_proc as p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
                  where p.oid = 'public.delete_my_account()'::regprocedure and a.grantee = 0),
  'c17: delete_my_account is executable by authenticated only');                           -- 35
select ok(
  (select bool_and(p.proconfig = array['search_path=""'] and pg_get_userbyid(p.proowner) = 'postgres')
   from pg_proc as p
   where p.oid in ('private.tombstone_account(uuid)'::regprocedure, 'public.delete_my_account()'::regprocedure,
                   'private.on_auth_user_deleted()'::regprocedure, 'private.delete_group_rows(uuid)'::regprocedure))
  and (select bool_and(p.prosecdef) from pg_proc as p
       where p.oid in ('private.tombstone_account(uuid)'::regprocedure, 'public.delete_my_account()'::regprocedure,
                       'private.on_auth_user_deleted()'::regprocedure))
  and not (select p.prosecdef from pg_proc as p where p.oid = 'private.delete_group_rows(uuid)'::regprocedure),
  'c17: owner postgres, search_path ''''; definer where needed, delete_group_rows invoker'); -- 36

-- ---------------------------------------------------------------------------
-- Criterion 18: delete_group uses the one copy of the deletes
-- ---------------------------------------------------------------------------
select ok(
  position('perform private.delete_group_rows(p_group_id)' in pg_temp.body('public.delete_group(uuid, text)')) > 0
  and position('delete from public.' in pg_temp.body('public.delete_group(uuid, text)')) = 0,
  'c18: delete_group calls private.delete_group_rows and has no delete of its own (delete_group.test.sql passes)'); -- 37

-- ---------------------------------------------------------------------------
-- Criterion 19: lock order on the body, and the walk in the header
-- ---------------------------------------------------------------------------
create temp table tb as select pg_temp.body('private.tombstone_account(uuid)') as b;
select ok(
  (select pg_temp.pos(b, 'pg_advisory_xact_lock') < pg_temp.pos(b, 'from public.groups as g where g.id = v_id for update')
          and pg_temp.pos(b, 'from public.groups as g where g.id = v_id for update')
              < pg_temp.pos(b, 'from public.groups as g where g.id = v_id for key share')
          and pg_temp.pos(b, 'from public.groups as g where g.id = v_id for key share')
              < pg_temp.pos(b, 'from public.bills as b where b.id = v_id for update')
          and pg_temp.pos(b, 'order by gm.group_id') < pg_temp.pos(b, 'order by b.id')
          and pg_temp.pos(b, 'or b.group_id = any (v_sole_groups)') < pg_temp.pos(b, 'order by b.id')
   from tb),
  'c19: groups (ascending id) are locked before bills (ascending id)');                     -- 38
select ok(
  (select pg_temp.pos(b, 'if not exists (select 1 from public.group_members as o',
                      pg_temp.pos(b, 'from public.groups as g where g.id = v_id for update')) is not null
          and pg_temp.pos(b, 'if not exists (select 1 from public.bill_participants as o',
                          pg_temp.pos(b, 'and not exists (select 1 from public.bill_participants as o') + 10) is not null
          and pg_temp.pos(b, 'if not exists (select 1 from public.bill_participants as o')
              > pg_temp.pos(b, 'from public.bills as b where b.id = v_id for update')
   from tb),
  'c19: the sole-member and sole-participant checks are repeated AFTER the FOR UPDATE');   -- 39
select ok(
  (select pg_temp.pos(b, 'order by b.id') < pg_temp.pos(b, 'perform private.delete_group_rows(v_id)')
          and pg_temp.pos(b, 'perform private.delete_group_rows(v_id)') < pg_temp.pos(b, 'update public.profiles as p')
   from tb)
  and pg_temp.pos(pg_temp.body('public.delete_my_account()'), 'from public.profiles as p')
      < pg_temp.pos(pg_temp.body('public.delete_my_account()'), 'delete from auth.users'),
  'c19: every group and bill lock comes before the profile UPDATE; the auth.users delete comes from delete_my_account'); -- 40
select ok(
  (select bool_and(position(f in m.statements[1]) > 0)
   from supabase_migrations.schema_migrations as m,
        unnest(array['delete_group ', 'leave_group ', 'join_bill ', 'join_group ', 'set_username ',
                     'mark_paid ', 'set_payer,', 'update_bill,', 'set_not_part,', 'LOCK ORDER (contract L)']) as f
   where m.version = '20261130212721'),
  'c19: the T2 header walks delete_group, leave_group, join_bill, join_group, set_username, mark_paid, set_payer, update_bill, set_not_part'); -- 41

-- ---------------------------------------------------------------------------
-- Criterion 22: event kinds
-- ---------------------------------------------------------------------------
select is(
  (select array_agg(m[1] order by m[1])
   from pg_constraint as c, regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') as m
   where c.conrelid = 'public.group_events'::regclass and c.conname = 'group_events_kind_known'),
  (select array_agg(k order by k) from unnest(array[
    'group_created', 'member_joined', 'member_left', 'renamed', 'link_rotated', 'expense_added',
    'expense_edited', 'expense_deleted', 'payment_recorded', 'payment_undone', 'bill_added',
    'bill_removed', 'account_deleted']) as k),
  'c22: group_events_kind_known = the 12 old kinds + account_deleted');                   -- 42
select ok(
  (select array_agg(m[1]) @> array[
     'bill_created', 'joined', 'claimed', 'unclaimed', 'split_changed', 'item_added', 'item_removed',
     'item_changed', 'amounts_changed', 'link_rotated', 'extras_split_changed', 'payer_changed',
     'marked_paid', 'unmarked_paid', 'participant_added', 'participant_removed', 'left',
     'paid_difference', 'paid_back', 'not_received', 'moved_to_group', 'removed_from_group',
     'assigned', 'unassigned', 'payers_changed', 'account_deleted']
   from pg_constraint as c, regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') as m
   where c.conrelid = 'public.bill_events'::regclass and c.conname = 'bill_events_kind_known'),
  'c22: bill_events_kind_known keeps all 25 old kinds and adds account_deleted (exact set: assign_item.test.sql)'); -- 43
select throws_ok(
  format($$ insert into public.group_events (group_id, kind) values (%L, 'account_gone') $$, pg_temp.u('a1')),
  '23514', null, 'c22: an unknown group kind is still refused');                           -- 44

-- ---------------------------------------------------------------------------
-- Criterion 23: the privilege, locally, and recorded in the header
-- ---------------------------------------------------------------------------
select ok(has_table_privilege('postgres', 'auth.users', 'DELETE'),
  'c23: postgres can DELETE from auth.users on this stack');                               -- 45
select ok(
  (select position('has_table_privilege(''postgres'', ''auth.users'', ''DELETE'')  = true' in m.statements[1]) > 0
   from supabase_migrations.schema_migrations as m where m.version = '20261130212721'),
  'c23: the value is recorded in the T2 header');                                           -- 46
select ok(has_table_privilege('postgres', 'auth.users', 'TRIGGER'),
  'c23: postgres has TRIGGER on auth.users (needed to create on_auth_user_deleted)');      -- 47
select is(
  (select pg_get_triggerdef(t.oid) from pg_trigger as t
   where t.tgrelid = 'auth.users'::regclass and t.tgname = 'on_auth_user_deleted'),
  'CREATE TRIGGER on_auth_user_deleted BEFORE DELETE ON auth.users FOR EACH ROW EXECUTE FUNCTION private.on_auth_user_deleted()',
  'c23: the BEFORE DELETE trigger on auth.users exists');                                  -- 48

-- ---------------------------------------------------------------------------
-- Criterion 24: the label
-- ---------------------------------------------------------------------------
select is((select display_name || ':' || char_length(display_name) from public.profiles where id = pg_temp.u('03')),
  'Deleted account:15', 'c24: the tombstone''s display_name is exactly ''Deleted account'' (15 characters)'); -- 49

-- ---------------------------------------------------------------------------
-- Contract D 3b and tombstone idempotency
-- ---------------------------------------------------------------------------
-- A live profile without an auth user: delete_my_account tombstones it directly.
insert into public.profiles (id, display_name) values (pg_temp.u('0a'), 'Orphan AD');
select lives_ok(pg_temp.as_sql(pg_temp.u('0a'), 'select public.delete_my_account()'),
  'D 3b: a live profile with no auth user is tombstoned directly');                        -- 50
select ok((select deleted_at is not null and display_name = 'Deleted account' from public.profiles where id = pg_temp.u('0a')),
  'D 3b: ... with contract T''s values');                                                   -- 51
select throws_ok(pg_temp.as_sql(pg_temp.u('0b'), 'select public.delete_my_account()'), '42501', 'not_allowed',
  'D 2: a caller with no profile gets 42501 not_allowed');                                 -- 52

select * from finish();
rollback;
