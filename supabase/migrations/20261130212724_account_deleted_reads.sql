-- Delete account, Task T3: reads that know about deleted accounts (spec
-- docs/specs/2026-12-01-delete-account.md, T3, criteria 25-27). Builds on
-- 20261130212719_account_tombstone.sql (profiles.deleted_at). Earlier migrations are applied and
-- are not edited.
--
--   public.group_snapshot(p_group_id)   re-created from 20261128100232_group_delete.sql (the newest
--                       definition; its body matched pg_get_functiondef on the scratch stack, which
--                       is what this copy was taken from). One change: each object in "members"
--                       gains "deleted": p.deleted_at is not null (a boolean, never null). Every
--                       other key and the money_fingerprint are unchanged (the fingerprint reads no
--                       profile column). The app's parser (T6) will REQUIRE the key, so this
--                       migration ships before that app build (docs/before-production.md).
--   public.people_i_split_with()        re-created from 20261127060131_group_bills.sql (newest;
--                       matched the live body) with "where p.deleted_at is null": a deleted account
--                       is no longer offered as someone you split with (MR-5). Output columns,
--                       ranking and limit unchanged.
--
-- No table, column, policy or grant on a table changes. Both functions keep their grants
-- (EXECUTE: authenticated only), restated below. Client-readable columns of public.profiles stay
-- id, display_name, venmo_username, username, deleted_at (unreadable: created_at, updated_at,
-- venmo_prompt_dismissed_at, username_locked_at).
--
-- Locks: both are STABLE reads in one statement; no row locks.
--
-- Rollback: re-create both functions from the files named above (the app build that requires
-- "deleted" must be rolled back first).

begin;

create or replace function public.group_snapshot(p_group_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := (select auth.uid());
  v_out jsonb;
begin
  -- One statement: the membership check and the payload read one snapshot. (A stable plpgsql
  -- function also runs every statement on the calling query's snapshot.)
  select jsonb_build_object(
    'group', jsonb_build_object(
      'id', g.id,
      'name', g.name,
      'join_code', g.join_code,
      'created_by', g.created_by,
      'created_at', g.created_at),
    'me', jsonb_build_object(
      'hidden', exists (
        select 1 from public.group_hidden as h
        where h.group_id = g.id and h.user_id = v_uid),
      'not_part_bill_ids', coalesce((
        select jsonb_agg(np.bill_id order by np.bill_id)
        from public.bill_not_part as np
        join public.bills as nb on nb.id = np.bill_id
        where np.user_id = v_uid and nb.group_id = g.id), '[]'::jsonb)),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', m.user_id,
               'display_name', p.display_name,
               'venmo_username', p.venmo_username,
               'joined_at', m.joined_at,
               'deleted', p.deleted_at is not null)
             order by m.joined_at, m.user_id)
      from public.group_members as m
      join public.profiles as p on p.id = m.user_id
      where m.group_id = g.id), '[]'::jsonb),
    'bills', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', b.id,
               'host_id', b.host_id,
               'payer_id', b.payer_id,
               'total_cents', b.total_cents,
               'extras_split', b.extras_split,
               'created_at', b.created_at,
               'rows', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', li.id,
                          'total_cents', li.total_cents,
                          'kind', li.kind,
                          'name', case when rc.claims is null then li.name end,
                          'claims', coalesce(rc.claims, '{}'::jsonb))
                        order by li.group_position, li.unit_index)
                 from public.line_items as li
                 left join lateral (
                   select jsonb_object_agg(c.user_id::text, c.parts) as claims
                   from public.claims as c
                   where c.line_item_id = li.id
                 ) as rc on true
                 where li.bill_id = b.id), '[]'::jsonb),
               'participant_ids', coalesce((
                 select jsonb_agg(bp.user_id order by bp.user_id)
                 from public.bill_participants as bp
                 where bp.bill_id = b.id), '[]'::jsonb))
             order by b.created_at, b.id)
      from public.bills as b
      where b.group_id = g.id), '[]'::jsonb),
    'expenses', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id,
               'title', e.title,
               'payer_id', e.payer_id,
               'amount_cents', e.amount_cents,
               'split_method', e.split_method,
               'created_by', e.created_by,
               'created_at', e.created_at,
               'edited_at', e.edited_at,
               'version', e.version,
               'shares', coalesce((
                 select jsonb_agg(jsonb_build_object('user_id', s.user_id, 'cents', s.cents)
                                  order by s.user_id)
                 from public.expense_shares as s
                 where s.expense_id = e.id), '[]'::jsonb))
             order by e.created_at, e.id)
      from public.expenses as e
      where e.group_id = g.id and e.deleted_at is null), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', gp.id,
               'from_user', gp.from_user,
               'to_user', gp.to_user,
               'cents', gp.cents,
               'method', gp.method,
               'source', gp.source,
               'recorded_by', gp.recorded_by,
               'bill_id', gp.bill_id,
               'created_at', gp.created_at)
             order by gp.created_at, gp.id)
      from public.group_payments as gp
      where gp.group_id = g.id and gp.undone_at is null), '[]'::jsonb),
    'not_received', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', nr.id,
               'from', nr.from_user,
               'to', nr.to_user,
               'cents', nr.cents,
               'method', nr.method,
               'undone_at', nr.undone_at)
             order by nr.undone_at desc, nr.id)
      from public.group_payments as nr
      where nr.group_id = g.id
        and nr.undone_reason = 'not_received'
        and nr.undone_at > now() - interval '30 days'
        and (nr.from_user = v_uid or nr.to_user = v_uid)), '[]'::jsonb),
    -- Contract F, on this statement's snapshot (a stable function called here sees it).
    'money_fingerprint', private.group_money_fingerprint(g.id)
  )
  into v_out
  from public.groups as g
  where g.id = p_group_id
    and v_uid is not null
    and exists (
      select 1 from public.group_members as me
      where me.group_id = g.id and me.user_id = v_uid);

  if v_out is null then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;
  return v_out;
end;
$function$

;

revoke execute on function public.group_snapshot(uuid) from public, anon, authenticated;
grant execute on function public.group_snapshot(uuid) to authenticated;

create or replace function public.people_i_split_with()
returns table (
  user_id uuid,
  display_name text,
  venmo_username text,
  shared_bills integer,
  last_shared_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception using errcode = '42501', message = 'not_allowed';
  end if;

  return query
  select l.user_id, p.display_name, p.venmo_username,
         count(distinct l.bill_id)::integer as shared_bills,
         max(l.bill_created_at) as last_shared_at
  from private.my_links() as l
  join public.profiles as p on p.id = l.user_id
  -- Delete account (MR-5): a deleted account isn't someone to split with any more.
  where p.deleted_at is null
  group by l.user_id, p.display_name, p.venmo_username
  -- Spelled as expressions, not output names: inside plpgsql, the RETURNS TABLE column names are
  -- variables and would shadow the aliases.
  order by count(distinct l.bill_id) desc, max(l.bill_created_at) desc,
           lower(p.display_name) asc nulls last, l.user_id asc
  limit 200;
end;
$$;

revoke execute on function public.people_i_split_with() from public, anon, authenticated;
grant execute on function public.people_i_split_with() to authenticated;

commit;
