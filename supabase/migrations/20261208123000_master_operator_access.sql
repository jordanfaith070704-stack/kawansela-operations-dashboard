-- Keep the user's identity, assignment and historical attribution when access is paused.
alter table public.memberships
  add column access_suspended boolean not null default false,
  add column access_version integer not null default 0,
  add constraint master_access_cannot_be_paused check (role <> 'master' or not access_suspended);

create or replace function app.is_location_member(target_location uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select app.is_master() or exists (
    select 1 from public.memberships
    where user_id = (select auth.uid()) and location_id = target_location and not access_suspended
  )
$$;

create function app.has_active_membership()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships where user_id = (select auth.uid()) and not access_suspended
  )
$$;

revoke all on function app.has_active_membership() from public, anon;
grant execute on function app.has_active_membership() to authenticated;

-- The member can still read their own membership for the disabled-access screen.
-- The rest of the location and catalogue data requires an active membership.
alter policy "locations scoped" on public.locations using ((select app.is_location_member(id)));
alter policy "authenticated reads master catalog" on public.suppliers using ((select app.has_active_membership()));
alter policy "authenticated reads items" on public.inventory_items using ((select app.has_active_membership()));
alter policy "catalog recipes readable" on public.recipes using ((select app.has_active_membership()));
alter policy "versions readable" on public.recipe_versions using ((select app.has_active_membership()));
alter policy "recipe lines readable" on public.recipe_version_lines using ((select app.has_active_membership()));

create function app.audit_membership_access()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs(location_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (
    new.location_id, auth.uid(),
    case when new.access_suspended then 'operator_access_suspended' else 'operator_access_restored' end,
    'memberships', new.user_id,
    jsonb_build_object('user_id', old.user_id, 'access_suspended', old.access_suspended),
    jsonb_build_object('user_id', new.user_id, 'access_suspended', new.access_suspended)
  );
  return new;
end
$$;

revoke all on function app.audit_membership_access() from public, anon, authenticated;

create trigger audit_membership_access
after update of access_suspended on public.memberships
for each row when (old.access_suspended is distinct from new.access_suspended)
execute function app.audit_membership_access();

create function public.set_operator_access(
  p_user_id uuid, p_expected_location_id uuid, p_expected_version integer, p_suspended boolean
) returns integer language plpgsql security invoker set search_path = '' as $$
declare
  current_version integer;
  is_suspended boolean;
  active_location boolean;
begin
  if (select auth.uid()) is null or not (select app.is_master()) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user_id is null or p_expected_location_id is null or p_expected_version is null
     or p_expected_version < 0 or p_suspended is null then
    raise exception 'invalid access request' using errcode = '22023';
  end if;

  -- Match the cart-then-membership order for checkout, reassignment and archival.
  select is_active and archived_at is null into active_location
  from public.locations where id = p_expected_location_id for no key update;

  select m.access_version, m.access_suspended into current_version, is_suspended
  from public.memberships m
  where m.user_id = p_user_id and m.location_id = p_expected_location_id
    and m.role in ('operator', 'location_manager')
  for update;

  if not found or current_version <> p_expected_version then raise exception 'account access changed'; end if;
  if is_suspended = p_suspended then return current_version; end if;
  if not p_suspended and active_location is distinct from true then raise exception 'location unavailable'; end if;

  update public.memberships
  set access_suspended = p_suspended, access_version = current_version + 1
  where user_id = p_user_id and location_id = p_expected_location_id and role <> 'master';
  return current_version + 1;
end
$$;

revoke all on function public.set_operator_access(uuid,uuid,integer,boolean) from public, anon;
grant execute on function public.set_operator_access(uuid,uuid,integer,boolean) to authenticated;
