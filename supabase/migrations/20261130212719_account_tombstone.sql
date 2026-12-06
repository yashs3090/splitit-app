-- Delete account, Task T1: the profile tombstone schema (spec docs/specs/2026-12-01-delete-account.md,
-- contract T, rule N, "Guards on the tombstone"; Amendment A1). Earlier migrations are applied and
-- are not edited.
--
-- Adds / changes on public.profiles:
--   deleted_at timestamptz null      set once, by private.tombstone_account (T2), when the account
--                                    is deleted. null = a live account. Readable by authenticated
--                                    (same rows as display_name); no client UPDATE grant.
--   FK profiles.id -> auth.users     DROPPED (profiles_id_fkey, ON DELETE CASCADE; name checked in
--                                    pg_constraint on 2026-12-01). A profile now outlives its auth
--                                    user as an anonymised tombstone (option C), so no bill or
--                                    group row is deleted or rewritten when an account goes. Every
--                                    FK from public tables INTO profiles is unchanged.
--   username                         NOT NULL dropped; CHECK profiles_username_present
--                                    (username is not null or deleted_at is not null): a live
--                                    profile still always has one, a tombstone has none.
--   CHECK profiles_display_name_not_deleted_label   rule N: a live profile may not be named
--                                    "Deleted account" (trimmed, case-insensitive). Inline, no
--                                    function call, so no writing role needs EXECUTE (lesson
--                                    2026-11-27). Boundary rows (DB side; lib normalizes spaces
--                                    first, so "Deleted  account" differs there, see contract T):
--                                      'Deleted account' x, 'deleted ACCOUNT' x,
--                                      '  Deleted account  ' x, 'Deleted accounts' ok,
--                                      'Deleted account.' ok, 'Deleted  account' (two spaces) ok.
--   trigger profiles_deleted_frozen  BEFORE UPDATE, private.guard_deleted_frozen(): any UPDATE of a
--                                    row whose OLD.deleted_at is set raises 42501 account_deleted,
--                                    for every role (owner JWT, service_role, postgres). Also: a
--                                    change of deleted_at itself is allowed only inside
--                                    private.tombstone_account (42501 tombstone_only otherwise).
--   private.guard_username_lock()    re-created from 20261128111928_username_lock.sql (newest; the
--                                    live body matched it) with one exception: the tombstone write
--                                    (deleted_at null -> set) may clear username and
--                                    username_locked_at, when current_user is the owner of
--                                    private.tombstone_account AND the transaction-local setting
--                                    splitit.tombstone_uid equals the row's id (set only by that
--                                    function). A direct postgres UPDATE that clears username has
--                                    no such setting and is refused (criterion 6), unless it set the
--                                    setting itself, which only a role that could also drop the
--                                    trigger can do.
--   public.handle_new_user()         re-created from 20261128100019_username_required.sql (newest;
--                                    the live body matched it) with rule N: a metadata name equal
--                                    to "Deleted account" (trimmed, case-insensitive) becomes null,
--                                    so Google / Apple sign-up never fails on the new CHECK.
--
-- BEFORE UPDATE triggers on profiles fire in name order:
--   profiles_deleted_frozen < profiles_set_updated_at < profiles_stamp_venmo_prompt
--   < profiles_username_lock   ('d' < 's' < 'u'; pgTAP criterion 7 checks the names). So a frozen
-- row is refused before any other trigger runs, and the tombstone write reaches the username guard
-- only after the frozen guard let it through. (profiles_fill_username is BEFORE INSERT only.)
--
-- Columns of public.profiles after this migration:
--   Client-readable (authenticated, SELECT): id, display_name, venmo_username, username, deleted_at.
--   Client-UNREADABLE (no SELECT grant; anything that expands to * fails with 42501, so name the
--   columns, including in .select() after a write): created_at, updated_at,
--   venmo_prompt_dismissed_at, username_locked_at.
--   Client-updatable (unchanged): display_name, venmo_username. No client grant on deleted_at,
--   username or username_locked_at. anon: nothing.
--
-- Locks: ALTER TABLE takes ACCESS EXCLUSIVE on public.profiles for this short transaction (adding a
-- nullable column without a default and dropping NOT NULL are catalog-only; the two CHECKs scan the
-- table once). Dropping the FK also takes SHARE ROW EXCLUSIVE on auth.users (dropping its RI
-- triggers) for the same moment. lock_timeout 5 s: fail fast rather than queue every profiles read.
-- The pre-check (rule N on live rows) runs after the lock, so no row can change between the check
-- and the constraint.
--
-- Rollback (only while no account has been deleted; after that, tombstones have no auth user and
-- the FK can't come back without deleting them and, by cascade, their bill rows):
--   drop trigger profiles_deleted_frozen on public.profiles; drop function private.guard_deleted_frozen();
--   re-create private.guard_username_lock() and public.handle_new_user() from
--   20261128111928_username_lock.sql / 20261128100019_username_required.sql;
--   alter table public.profiles drop constraint profiles_display_name_not_deleted_label,
--     drop constraint profiles_username_present, alter column username set not null,
--     add constraint profiles_id_fkey foreign key (id) references auth.users (id) on delete cascade,
--     drop column deleted_at;
-- (T2's migration must be rolled back first: its functions write deleted_at.)

begin;

set local lock_timeout = '5s';

lock table public.profiles in access exclusive mode;

-- ---------------------------------------------------------------------------
-- deleted_at
-- ---------------------------------------------------------------------------
alter table public.profiles add column deleted_at timestamptz null;

comment on column public.profiles.deleted_at is
  'When the account was deleted (private.tombstone_account). null = live. A set row is a tombstone: '
  'display_name ''Deleted account'', no username or Venmo, frozen (profiles_deleted_frozen).';

grant select (deleted_at) on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- Drop the FK to auth.users (checked by name and shape; stop if it isn't what we expect)
-- ---------------------------------------------------------------------------
do $$
declare
  v_n integer;
begin
  select count(*) into v_n
  from pg_catalog.pg_constraint as c
  where c.conrelid = 'public.profiles'::regclass
    and c.contype = 'f'
    and c.confrelid = 'auth.users'::regclass;
  if v_n <> 1 or not exists (
    select 1 from pg_catalog.pg_constraint as c
    where c.conrelid = 'public.profiles'::regclass
      and c.conname = 'profiles_id_fkey'
      and c.confrelid = 'auth.users'::regclass) then
    raise exception 'expected exactly one FK profiles_id_fkey from public.profiles to auth.users, found %', v_n;
  end if;
end $$;

alter table public.profiles drop constraint profiles_id_fkey;

-- ---------------------------------------------------------------------------
-- username: optional on a tombstone only
-- ---------------------------------------------------------------------------
alter table public.profiles alter column username drop not null;
alter table public.profiles
  add constraint profiles_username_present
  check (username is not null or deleted_at is not null);

-- ---------------------------------------------------------------------------
-- Rule N (pre-check first: stop and report rather than fail on the constraint)
-- ---------------------------------------------------------------------------
do $$
declare
  v_n integer;
begin
  select count(*) into v_n
  from public.profiles as p
  where p.deleted_at is null
    and p.display_name is not null
    and lower(btrim(p.display_name)) = 'deleted account';
  if v_n <> 0 then
    raise exception 'rule N pre-check: % live profile(s) are named "Deleted account"; rename them first', v_n;
  end if;
end $$;

alter table public.profiles
  add constraint profiles_display_name_not_deleted_label
  check (deleted_at is not null or display_name is null
         or lower(btrim(display_name)) <> 'deleted account');

-- ---------------------------------------------------------------------------
-- Frozen tombstones (and deleted_at written only by the tombstone)
-- ---------------------------------------------------------------------------
-- SECURITY INVOKER on purpose: current_user must be the role running the UPDATE. Inside
-- private.tombstone_account (security definer) that is its owner. The owner is read from the
-- catalogs by name (pg_proc join pg_namespace), not with a regprocedure cast: a cast needs USAGE on
-- schema private, which service_role and authenticated don't have, and would turn the refusal
-- into "permission denied for schema private". If the function doesn't exist, the subquery is
-- null and every tombstone write is refused (fails closed).
create function private.guard_deleted_frozen()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.deleted_at is not null then
    raise exception using errcode = '42501', message = 'account_deleted';
  end if;

  if new.deleted_at is not null
     and (current_setting('splitit.tombstone_uid', true) is distinct from old.id::text
          or current_user is distinct from (
               select pg_catalog.pg_get_userbyid(p.proowner)
               from pg_catalog.pg_proc as p
               join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
               where n.nspname = 'private' and p.proname = 'tombstone_account')) then
    raise exception using errcode = '42501', message = 'tombstone_only';
  end if;

  return new;
end;
$$;

comment on function private.guard_deleted_frozen() is
  'BEFORE UPDATE guard on public.profiles (delete-account spec): a tombstone (deleted_at set) never '
  'changes (42501 account_deleted); deleted_at is set only by private.tombstone_account '
  '(42501 tombstone_only).';

revoke execute on function private.guard_deleted_frozen() from public, anon, authenticated, service_role;

create trigger profiles_deleted_frozen
  before update on public.profiles
  for each row
  execute function private.guard_deleted_frozen();

-- ---------------------------------------------------------------------------
-- private.guard_username_lock: re-created with the tombstone exception
-- ---------------------------------------------------------------------------
create or replace function private.guard_username_lock()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.username is not distinct from old.username
     and new.username_locked_at is not distinct from old.username_locked_at then
    return new;
  end if;

  -- Delete account: the tombstone write clears both, inside private.tombstone_account only.
  if old.deleted_at is null
     and new.deleted_at is not null
     and new.username is null
     and new.username_locked_at is null
     and current_setting('splitit.tombstone_uid', true) = old.id::text
     and current_user = (select pg_catalog.pg_get_userbyid(p.proowner)
                           from pg_catalog.pg_proc as p
                           join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
                          where n.nspname = 'private' and p.proname = 'tombstone_account') then
    return new;
  end if;

  if old.username_locked_at is not null then
    raise exception using errcode = '42501', message = 'username_immutable';
  end if;

  if new.username_locked_at is null
     or current_user <> (select pg_catalog.pg_get_userbyid(p.proowner)
                           from pg_catalog.pg_proc as p
                          where p.oid = 'public.set_username(text)'::pg_catalog.regprocedure) then
    raise exception using errcode = '42501', message = 'username_immutable';
  end if;

  return new;
end;
$$;

comment on function private.guard_username_lock() is
  'BEFORE UPDATE guard on public.profiles (Amendment A3.3): a locked username and its lock never '
  'change; an unlocked one changes only with the lock, through set_username. The account tombstone '
  '(private.tombstone_account) may clear both. 42501 username_immutable.';

revoke execute on function private.guard_username_lock() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- handle_new_user: unchanged, plus rule N (a reserved metadata name becomes null)
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Unchanged rule: full_name, else name (a blank full_name also falls back), trimmed, cut to 50,
  -- blank -> null, so it can never violate the display_name length check.
  v_display_name text := nullif(
    left(
      coalesce(
        nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
        btrim(new.raw_user_meta_data ->> 'name')
      ),
      50
    ),
    ''
  );
  v_constraint text;
begin
  -- Rule N: "Deleted account" is reserved for tombstones, so sign-up never fails on it.
  if lower(btrim(v_display_name)) = 'deleted account' then
    v_display_name := null;
  end if;

  for v_attempt in 1..5 loop
    begin
      insert into public.profiles (id, display_name, username)
      values (new.id, v_display_name, private.assign_username(v_display_name));
      return new;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint is distinct from 'profiles_username_lower_key' then
        raise;
      end if;
      -- Someone took the name between the pick and the insert: pick again.
    end;
  end loop;

  insert into public.profiles (id, display_name, username)
  values (new.id, v_display_name, 'u' || left(replace(gen_random_uuid()::text, '-', ''), 12));
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

commit;
