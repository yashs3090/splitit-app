-- pgTAP tests for delete account T1 (20261130212719_account_tombstone.sql; spec
-- docs/specs/2026-12-01-delete-account.md, contract T, rule N, criteria 1-8).
--
-- Every assertion filters to the fixture users below (the local DB may hold real data). Fixture
-- ids start with ac100000. Users: Ann ..01 (live), Cal ..02 (co-participant of Ann), Xen ..03
-- (stranger), Tom ..04 (deleted below), Hana ..05 (sign-up, "Hana"), Dee ..06 (sign-up,
-- "Deleted Account"). Bill B: Ann hosts; Cal and Tom join.

begin;

create extension if not exists pgtap with schema extensions;

select plan(33);

create function pg_temp.u(p text) returns uuid language sql immutable as $$
  select ('ac100000-0000-0000-0000-0000000000' || p)::uuid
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

insert into auth.users (id, email, raw_user_meta_data)
select pg_temp.u(v.s), 'acctomb-' || v.s || '@test.local', jsonb_build_object('full_name', v.name)
from (values ('01', 'Ann T1'), ('02', 'Cal T1'), ('03', 'Xen T1'), ('04', 'Tom T1'),
             ('05', 'Hana'), ('06', 'Deleted Account')) as v(s, name);

-- Bill B: Ann hosts, Cal and Tom join (so Cal and Tom are Ann's co-participants).
do $$
declare r record;
begin
  perform pg_temp.act(pg_temp.u('01'));
  set local role authenticated;
  select * into r from public.create_bill(
    jsonb_build_array(jsonb_build_object('name', 'Tea', 'note', null, 'group_position', 0,
      'unit_index', 0, 'group_size', 1, 'total_cents', 500)), null, 0, 0, 0, 0, 0, 500);
  reset role;
  perform pg_temp.run(pg_temp.u('02'), format('select public.join_bill(%L)', r.join_code));
  perform pg_temp.run(pg_temp.u('04'), format('select public.join_bill(%L)', r.join_code));
end $$;

-- ---------------------------------------------------------------------------
-- Criterion 1: the column, the FK, the grants
-- ---------------------------------------------------------------------------
select has_column('public', 'profiles', 'deleted_at', 'c1: profiles has deleted_at');      -- 1
select ok((select deleted_at is null from public.profiles where id = pg_temp.u('05')),
  'c1: a fresh sign-up has deleted_at null');                                               -- 2
select is(
  (select count(*)::int from pg_constraint as c
   where c.conrelid = 'public.profiles'::regclass and c.contype = 'f'
     and c.confrelid = 'auth.users'::regclass),
  0, 'c1: no FK from public.profiles to auth.users remains');                              -- 3

set local role authenticated;
select pg_temp.act(pg_temp.u('02'));
select is(
  (select count(*)::int from (
     select id, display_name, venmo_username, username, deleted_at
     from public.profiles where id = pg_temp.u('01')) as s),
  1, 'c1: a co-participant can select id, display_name, venmo_username, username, deleted_at'); -- 4
select pg_temp.act(pg_temp.u('01'));
select throws_ok(
  format($$ update public.profiles set deleted_at = now() where id = %L $$, pg_temp.u('01')),
  '42501', null, 'c1: the owner updating deleted_at gets 42501 (no UPDATE grant)');       -- 5
reset role;
select ok(not has_column_privilege('authenticated', 'public.profiles', 'deleted_at', 'UPDATE'),
  'c1: authenticated has no UPDATE privilege on deleted_at');                               -- 6
set local role anon;
select throws_ok($$ select id from public.profiles limit 1 $$, '42501', null,
  'c1: anon gets 42501 on any select');                                                     -- 7
reset role;

-- ---------------------------------------------------------------------------
-- Criterion 2: rule N, DB side (one boundary row per assertion, on live Ann, as postgres)
-- ---------------------------------------------------------------------------
select throws_ok(
  format($$ update public.profiles set display_name = %L where id = %L $$, 'Deleted account', pg_temp.u('01')),
  '23514', 'new row for relation "profiles" violates check constraint "profiles_display_name_not_deleted_label"',
  'c2: ''Deleted account'' is refused on a live profile');                                  -- 8
select throws_ok(
  format($$ update public.profiles set display_name = %L where id = %L $$, 'deleted ACCOUNT', pg_temp.u('01')),
  '23514', 'new row for relation "profiles" violates check constraint "profiles_display_name_not_deleted_label"',
  'c2: ''deleted ACCOUNT'' is refused (case-insensitive)');                                 -- 9
select throws_ok(
  format($$ update public.profiles set display_name = %L where id = %L $$, '  Deleted account  ', pg_temp.u('01')),
  '23514', 'new row for relation "profiles" violates check constraint "profiles_display_name_not_deleted_label"',
  'c2: ''  Deleted account  '' is refused (trimmed)');                                      -- 10
select lives_ok(
  format($$ update public.profiles set display_name = %L where id = %L $$, 'Deleted accounts', pg_temp.u('01')),
  'c2: ''Deleted accounts'' is allowed');                                                   -- 11
select lives_ok(
  format($$ update public.profiles set display_name = %L where id = %L $$, 'Deleted account.', pg_temp.u('01')),
  'c2: ''Deleted account.'' is allowed');                                                   -- 12
select lives_ok(
  format($$ update public.profiles set display_name = %L where id = %L $$, 'Deleted  account', pg_temp.u('01')),
  'c2: ''Deleted  account'' (two spaces) is allowed in the DB (lib normalizes it to one space first)'); -- 13
select throws_ok(
  $$ insert into public.profiles (id, display_name) values ('ac100000-0000-0000-0000-0000000000ff', 'Deleted account') $$,
  '23514', 'new row for relation "profiles" violates check constraint "profiles_display_name_not_deleted_label"',
  'c2: inserting a live profile named ''Deleted account'' is refused too');                -- 14
update public.profiles set display_name = 'Ann T1' where id = pg_temp.u('01');

-- ---------------------------------------------------------------------------
-- Criterion 3: handle_new_user maps the reserved name to null
-- ---------------------------------------------------------------------------
select ok(
  (select display_name is null and username is not null and deleted_at is null
   from public.profiles where id = pg_temp.u('06')),
  'c3: sign-up with full_name ''Deleted Account'' succeeds with display_name null (and a username)'); -- 15
select is((select display_name from public.profiles where id = pg_temp.u('05')), 'Hana',
  'c3: sign-up with ''Hana'' is unchanged');                                                -- 16

-- ---------------------------------------------------------------------------
-- Criterion 4: username required on a live profile only
-- ---------------------------------------------------------------------------
-- Setting the lock in the same statement gets past the username guard (postgres owns set_username),
-- so this reaches the CHECK.
select throws_ok(
  format($$ update public.profiles set username = null, username_locked_at = now() where id = %L $$, pg_temp.u('01')),
  '23514', 'new row for relation "profiles" violates check constraint "profiles_username_present"',
  'c4: username null on a live profile is refused (23514 profiles_username_present)');     -- 17

-- Tom's account is deleted (as postgres: what the dashboard / auth.admin.deleteUser do).
delete from auth.users where id = pg_temp.u('04');

select results_eq(
  format($$ select display_name, username, username_locked_at, venmo_username, deleted_at is not null
            from public.profiles where id = %L $$, pg_temp.u('04')),
  $$ values ('Deleted account'::text, null::text, null::timestamptz, null::text, true) $$,
  'c2 / c4: a tombstone named ''Deleted account'' with no username passes every CHECK');  -- 18

-- ---------------------------------------------------------------------------
-- Criterion 5: a tombstone is frozen for every role
-- ---------------------------------------------------------------------------
select throws_ok(
  pg_temp.as_sql(pg_temp.u('04'), format('update public.profiles set display_name = %L where id = %L', 'Tom again', pg_temp.u('04'))),
  '42501', 'account_deleted', 'c5: the owner''s own (stale) JWT can''t rename the tombstone'); -- 19
select throws_ok(
  pg_temp.as_sql(pg_temp.u('04'), format('update public.profiles set venmo_username = %L where id = %L', 'tom-venmo-1', pg_temp.u('04'))),
  '42501', 'account_deleted', 'c5: ... or set its Venmo username');                         -- 20
set local role service_role;
select throws_ok(
  format($$ update public.profiles set display_name = 'Tom again' where id = %L $$, pg_temp.u('04')),
  '42501', 'account_deleted', 'c5: service_role can''t rename the tombstone');              -- 21
select throws_ok(
  format($$ update public.profiles set username = 'tom_again' where id = %L $$, pg_temp.u('04')),
  '42501', 'account_deleted', 'c5: service_role can''t give it a username');                -- 22
select throws_ok(
  format($$ update public.profiles set venmo_username = 'tom-venmo-1' where id = %L $$, pg_temp.u('04')),
  '42501', 'account_deleted', 'c5: service_role can''t set its Venmo username');            -- 23
reset role;
select throws_ok(
  format($$ update public.profiles set display_name = 'Tom again' where id = %L $$, pg_temp.u('04')),
  '42501', 'account_deleted', 'c5: not even postgres can rename it');                       -- 24
select is((select display_name from public.profiles where id = pg_temp.u('04')), 'Deleted account',
  'c5: after the refused updates the tombstone is unchanged');                              -- 25

-- ---------------------------------------------------------------------------
-- Criterion 6: the username guard
-- ---------------------------------------------------------------------------
select pg_temp.run(pg_temp.u('01'), $$ select public.set_username('ann_t1_locked') $$);
select throws_ok(
  format($$ update public.profiles set username = 'ann_t1_other' where id = %L $$, pg_temp.u('01')),
  '42501', 'username_immutable', 'c6: a locked username still can''t change on a live profile'); -- 26
select throws_ok(
  format($$ update public.profiles set deleted_at = now(), username = null, username_locked_at = null where id = %L $$, pg_temp.u('02')),
  '42501', 'tombstone_only',
  'c6: a direct postgres UPDATE that sets deleted_at and clears username (outside tombstone_account) is refused'); -- 27
select set_config('splitit.tombstone_uid', pg_temp.u('02')::text, true);
set local role service_role;
select throws_ok(
  format($$ update public.profiles set deleted_at = now(), username = null, username_locked_at = null where id = %L $$, pg_temp.u('02')),
  '42501', 'tombstone_only',
  'c6: the setting alone isn''t enough: service_role is not tombstone_account''s owner');  -- 28
reset role;
select set_config('splitit.tombstone_uid', '', true);
select ok(
  (select deleted_at is null and username is not null from public.profiles where id = pg_temp.u('02')),
  'c6: Cal is still a live profile with a username after both refusals');                  -- 29

-- ---------------------------------------------------------------------------
-- Criterion 7: trigger order
-- ---------------------------------------------------------------------------
select is(
  (select array_agg(t.tgname::text order by t.tgname)
   from pg_trigger as t
   where t.tgrelid = 'public.profiles'::regclass and not t.tgisinternal
     and (t.tgtype & 2) = 2 and (t.tgtype & 16) = 16),
  array['profiles_deleted_frozen', 'profiles_set_updated_at', 'profiles_stamp_venmo_prompt',
        'profiles_username_lock'],
  'c7: BEFORE UPDATE triggers in name order; profiles_deleted_frozen first, before profiles_username_lock'); -- 30
select ok('profiles_deleted_frozen' < 'profiles_username_lock'::text,
  'c7: profiles_deleted_frozen sorts before profiles_username_lock');                       -- 31

-- ---------------------------------------------------------------------------
-- Criterion 8: begin/commit and the header (from the statements the CLI recorded)
-- ---------------------------------------------------------------------------
select ok(
  (select rtrim(m.statements[1]) ~ 'begin$'
          and m.statements[cardinality(m.statements)] = 'commit'
          and position('Client-readable (authenticated, SELECT): id, display_name, venmo_username, username, deleted_at.' in m.statements[1]) > 0
          and position('Client-UNREADABLE' in m.statements[1]) > 0
          and position('created_at, updated_at,' in m.statements[1]) > 0
          and position('venmo_prompt_dismissed_at, username_locked_at.' in m.statements[1]) > 0
   from supabase_migrations.schema_migrations as m where m.version = '20261130212719'),
  'c8: account_tombstone is wrapped in begin/commit and its header lists readable and unreadable columns'); -- 32
select is(
  (select count(*)::int from supabase_migrations.schema_migrations as m
   where m.version in ('20261130212719', '20261130212721', '20261130212724', '20261130212726')
     and rtrim(m.statements[1]) ~ 'begin$'
     and m.statements[cardinality(m.statements)] = 'commit'),
  4, 'c8 / R6: all four delete-account migrations are wrapped in begin/commit');            -- 33

select * from finish();
rollback;
