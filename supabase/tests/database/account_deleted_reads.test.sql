-- pgTAP tests for delete account T3 (20261130212724_account_deleted_reads.sql; spec
-- docs/specs/2026-12-01-delete-account.md, criteria 25-27).
--
-- Every assertion filters to the fixture rows below (the local DB may hold real data). Fixture ids
-- start with ad300000. Users: H ..01, P ..02, D ..03 (deleted below), O ..04, N ..05 (shares
-- nothing with D). Bill X: H hosts; P, D, O join. Group G: O creates; D and H join.

begin;

create extension if not exists pgtap with schema extensions;

select plan(11);

create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('ad300000-0000-0000-0000-0000000000' || p)::uuid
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
-- group_snapshot(G) as p_user.
create function pg_temp.snap(p_user uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform pg_temp.act(p_user);
  set local role authenticated;
  v := public.group_snapshot(pg_temp.u('a1'));
  reset role;
  return v;
end $$;
-- people_i_split_with() ids as p_user, restricted to the fixture users.
create function pg_temp.people(p_user uuid) returns uuid[] language plpgsql as $$
declare v uuid[];
begin
  perform pg_temp.act(p_user);
  set local role authenticated;
  select array_agg(x.user_id order by x.user_id) into v
  from public.people_i_split_with() as x where x.user_id::text like 'ad300000-%';
  reset role;
  return v;
end $$;
-- Rows of D's profile visible to p_user through the client columns.
create function pg_temp.see_d(p_user uuid) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.act(p_user);
  set local role authenticated;
  select string_agg(p.display_name || '|' || (p.deleted_at is not null)::text, ',') into v
  from (select id, display_name, deleted_at from public.profiles where id = pg_temp.u('03')) as p;
  reset role;
  return coalesce(v, '<no rows>');
end $$;

insert into auth.users (id, email, raw_user_meta_data)
select pg_temp.u(v.s), 'accreads-' || v.s || '@test.local', jsonb_build_object('full_name', v.name)
from (values ('01', 'Hal R'), ('02', 'Pam R'), ('03', 'Dot R'), ('04', 'Oz R'), ('05', 'Nell R')) as v(s, name);

do $$
declare r record;
begin
  perform pg_temp.act(pg_temp.u('01'));
  set local role authenticated;
  select * into r from public.create_bill(
    jsonb_build_array(jsonb_build_object('name', 'Dal', 'note', null, 'group_position', 0,
      'unit_index', 0, 'group_size', 1, 'total_cents', 900)), null, 0, 0, 0, 0, 0, 900);
  reset role;
  perform pg_temp.run(pg_temp.u('02'), format('select public.join_bill(%L)', r.join_code));
  perform pg_temp.run(pg_temp.u('03'), format('select public.join_bill(%L)', r.join_code));
  perform pg_temp.run(pg_temp.u('04'), format('select public.join_bill(%L)', r.join_code));
end $$;
select pg_temp.run(pg_temp.u('04'), format('select public.create_group(%L::uuid, %L)', pg_temp.u('a1'), 'Reads group'));
select pg_temp.run(pg_temp.u('03'), format('select public.join_group(%L)',
  (select join_code from public.groups where id = pg_temp.u('a1'))));
select pg_temp.run(pg_temp.u('01'), format('select public.join_group(%L)',
  (select join_code from public.groups where id = pg_temp.u('a1'))));
select pg_temp.run(pg_temp.u('03'), format('select public.add_expense(%L::uuid, %L::uuid, %L, %L::uuid, 600, %L, %L::jsonb)',
  pg_temp.u('e1'), pg_temp.u('a1'), 'Cab', pg_temp.u('03'), 'equal',
  jsonb_build_object(pg_temp.u('03'), 1, pg_temp.u('04'), 1)));

create temp table before_snap as select pg_temp.snap(pg_temp.u('04')) as s;

select ok(
  pg_temp.people(pg_temp.u('04')) @> array[pg_temp.u('01'), pg_temp.u('02'), pg_temp.u('03')]
  and (select bool_and((m ->> 'deleted')::boolean = false)
       from before_snap, jsonb_array_elements(s -> 'members') as m),
  'positive control: before, O''s people list D, H and P, and no member is deleted');      -- 1

delete from auth.users where id = pg_temp.u('03');

-- ---------------------------------------------------------------------------
-- Criterion 25: group_snapshot members carry "deleted"
-- ---------------------------------------------------------------------------
select results_eq(
  $$ select m ->> 'user_id', (m -> 'deleted')::text
     from jsonb_array_elements(pg_temp.snap(pg_temp.u('04')) -> 'members') as m
     order by m ->> 'user_id' $$,
  format($$ values (%L, 'false'), (%L, 'true'), (%L, 'false') $$,
         pg_temp.u('01'), pg_temp.u('03'), pg_temp.u('04')),
  'c25: members[].deleted is the JSON boolean true for D, false for the others');          -- 2
select is(
  (select array_agg(distinct k order by k)
   from jsonb_array_elements(pg_temp.snap(pg_temp.u('04')) -> 'members') as m, jsonb_object_keys(m) as k),
  array['deleted', 'display_name', 'joined_at', 'user_id', 'venmo_username'],
  'c25: every member has the old keys plus deleted, nothing else');                       -- 3
select is(
  (select array_agg(k order by k) from jsonb_object_keys(pg_temp.snap(pg_temp.u('04'))) as k),
  (select array_agg(k order by k) from before_snap, jsonb_object_keys(s) as k),
  'c25: the snapshot''s top-level keys are unchanged');                                   -- 4
select is(
  pg_temp.snap(pg_temp.u('04')) - 'members',
  (select s - 'members' from before_snap),
  'c25: everything outside members (bills, expenses, payments, money_fingerprint, ...) is unchanged by D''s deletion'); -- 5
select is(
  pg_temp.snap(pg_temp.u('04')) ->> 'money_fingerprint',
  private.group_money_fingerprint(pg_temp.u('a1')),
  'c25: money_fingerprint still equals contract F');                                       -- 6
select is(
  (select jsonb_agg(m - 'deleted' order by m ->> 'user_id')
   from jsonb_array_elements(pg_temp.snap(pg_temp.u('04')) -> 'members') as m
   where m ->> 'user_id' <> pg_temp.u('03')::text),
  (select jsonb_agg(m - 'deleted' order by m ->> 'user_id')
   from before_snap, jsonb_array_elements(s -> 'members') as m
   where m ->> 'user_id' <> pg_temp.u('03')::text),
  'c25: the other members'' objects are unchanged apart from the new key');               -- 7

-- ---------------------------------------------------------------------------
-- Criterion 26: people_i_split_with leaves deleted accounts out
-- ---------------------------------------------------------------------------
select ok(not (pg_temp.people(pg_temp.u('04')) @> array[pg_temp.u('03')]),
  'c26: O''s people_i_split_with no longer lists D');                                     -- 8
select ok(pg_temp.people(pg_temp.u('04')) @> array[pg_temp.u('01'), pg_temp.u('02')],
  'c26: ... and still lists H and P');                                                     -- 9

-- ---------------------------------------------------------------------------
-- Criterion 27: reading the tombstone's profile
-- ---------------------------------------------------------------------------
select is(pg_temp.see_d(pg_temp.u('04')), 'Deleted account|true',
  'c27: a co-participant selects id, display_name, deleted_at: Deleted account, deleted_at set'); -- 10
select is(pg_temp.see_d(pg_temp.u('05')), '<no rows>',
  'c27: someone who shares nothing with D gets 0 rows (policy unchanged)');               -- 11

select * from finish();
rollback;
