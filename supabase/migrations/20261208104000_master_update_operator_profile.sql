create function public.update_operator_profile(
  p_user_id uuid,
  p_display_name text,
  p_location_id uuid,
  p_expected_display_name text,
  p_expected_location_id uuid
) returns boolean
language plpgsql security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_display_name text := regexp_replace(p_display_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  v_previous public.memberships%rowtype;
  v_updated integer;
begin
  if v_actor is null or not app.is_master() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_user_id is null or p_location_id is null or v_display_name is null
     or char_length(v_display_name) not between 1 and 120 or v_display_name ~ '[[:cntrl:]]' then
    raise exception 'invalid operator account update';
  end if;

  -- Lock the destination before the membership, matching archive_location's order.
  perform 1 from public.locations
  where id = p_location_id and is_active and archived_at is null
  for share;
  if not found then
    raise exception 'location unavailable';
  end if;

  begin
    select * into strict v_previous
    from public.memberships
    where user_id = p_user_id
    for update;
  exception
    when no_data_found then raise exception 'account not found';
    when too_many_rows then raise exception 'operator account changed';
  end;

  if v_previous.role <> 'operator' then
    raise exception 'operator account required';
  end if;
  if v_previous.display_name is distinct from p_expected_display_name
     or v_previous.location_id is distinct from p_expected_location_id then
    raise exception 'operator account changed';
  end if;
  if v_previous.display_name is not distinct from v_display_name
     and v_previous.location_id = p_location_id then
    return false;
  end if;

  update public.memberships
  set display_name = v_display_name, location_id = p_location_id
  where user_id = p_user_id and role = 'operator'
    and display_name is not distinct from v_previous.display_name
    and location_id is not distinct from v_previous.location_id;
  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'operator account changed';
  end if;

  insert into public.audit_logs(
    location_id, actor_id, action, entity_type, entity_id, before_data, after_data
  ) values (
    p_location_id, v_actor, 'operator_profile_updated', 'memberships', p_user_id,
    jsonb_build_object('display_name', v_previous.display_name, 'location_id', v_previous.location_id),
    jsonb_build_object('display_name', v_display_name, 'location_id', p_location_id)
  );
  return true;
end
$$;

revoke all on function public.update_operator_profile(uuid,text,uuid,text,uuid) from public, anon;
grant execute on function public.update_operator_profile(uuid,text,uuid,text,uuid) to authenticated;
