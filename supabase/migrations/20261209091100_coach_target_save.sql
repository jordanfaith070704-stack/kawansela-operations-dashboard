-- A sales target can be saved before the recipe's purchase prices are known.
-- A zero-line plan is a target-only draft, hydrated from the catalogue by the
-- editor. Persisting any actual recipe still requires the normal save RPC.
create function public.save_kawan_coach_target(
  p_location_id uuid,p_id uuid,p_revision integer,p_target jsonb,p_recipe_id uuid default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  prior app.coach_simulations%rowtype;
  saved app.coach_simulations%rowtype;
  desired jsonb;
  menu_name text;
  menu_price numeric;
  target_keys constant text[] := array['goal','days','expenses','expenseItems','targetBasis','targetMargin','mixCounts'];
  decimal_format constant text := '^[0-9]{1,12}([.][0-9]{1,9})?$';
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized' using errcode='42501';
  end if;
  perform 1 from public.locations l where l.id=p_location_id and l.is_active and l.archived_at is null for no key update;
  if not found then raise exception 'inactive location' using errcode='42501'; end if;
  if p_id is null or p_revision is null or p_revision<0 or jsonb_typeof(p_target) is distinct from 'object'
    or pg_column_size(p_target)>65536 or p_target-target_keys<>'{}'::jsonb
    or jsonb_typeof(p_target->'goal') is distinct from 'string' or (p_target->>'goal') !~ decimal_format
    or jsonb_typeof(p_target->'expenses') is distinct from 'string' or (p_target->>'expenses') !~ decimal_format
    or jsonb_typeof(p_target->'days') is distinct from 'string' or (p_target->>'days') !~ '^([1-9]|[12][0-9]|3[01])$' then
    raise exception 'invalid target settings';
  end if;
  if (p_target->>'goal')::numeric<=0 or not app.valid_coach_expense_items(p_target) then raise exception 'invalid target settings'; end if;
  if p_target ? 'targetBasis' and (jsonb_typeof(p_target->'targetBasis') is distinct from 'string'
    or (p_target->>'targetBasis') not in ('actual','mix','manual')) then raise exception 'invalid target basis'; end if;
  if (p_target ? 'targetMargin' or p_target->>'targetBasis'='manual') and (
    jsonb_typeof(p_target->'targetMargin') is distinct from 'string' or (p_target->>'targetMargin') !~ '^[0-9]{1,12}$'
    or (p_target->>'targetMargin') ~ '^0+$') then raise exception 'invalid target margin'; end if;
  if p_target ? 'mixCounts' then
    if jsonb_typeof(p_target->'mixCounts') is distinct from 'object' then raise exception 'invalid target mix'; end if;
    if exists(select 1 from jsonb_each(p_target->'mixCounts') m where jsonb_typeof(m.value)<>'string'
      or m.key='' or (m.value #>> '{}') !~ '^[0-9]{0,5}$') then raise exception 'invalid target mix'; end if;
  end if;

  select * into prior from app.coach_simulations s where s.location_id=p_location_id and s.id=p_id;
  if found then
    if p_recipe_id is not null and (prior.plan->>'recipeId') is distinct from p_recipe_id::text then
      raise exception 'simulation changed';
    end if;
    desired := (prior.plan-target_keys) || p_target;
    if desired = prior.plan then return jsonb_build_object('revision',prior.revision,'plan',prior.plan); end if;
    if prior.revision<>p_revision then raise exception 'simulation changed'; end if;
    if pg_column_size(desired)>65536 then raise exception 'invalid target settings'; end if;
    update app.coach_simulations set plan=desired,revision=revision+1,updated_at=now()
      where location_id=p_location_id and id=p_id returning * into saved;
  else
    if p_revision<>0 then raise exception 'simulation changed'; end if;
    if p_recipe_id is not null then
      select c.name,c.selling_price into menu_name,menu_price from public.get_operator_menu_catalog(p_location_id) c where c.id=p_recipe_id;
      if not found then raise exception 'menu no longer available'; end if;
    end if;
    desired := jsonb_build_object('name',coalesce(menu_name,'Target lokasi'),'price',coalesce(menu_price::text,''),
      'lines','[]'::jsonb) || p_target;
    if p_recipe_id is not null then desired := desired || jsonb_build_object('recipeId',p_recipe_id); end if;
    if pg_column_size(desired)>65536 then raise exception 'invalid target settings'; end if;
    insert into app.coach_simulations(location_id,id,plan) values(p_location_id,p_id,desired) returning * into saved;
  end if;
  return jsonb_build_object('revision',saved.revision,'plan',saved.plan);
end $$;
revoke all on function public.save_kawan_coach_target(uuid,uuid,integer,jsonb,uuid) from public,anon;
grant execute on function public.save_kawan_coach_target(uuid,uuid,integer,jsonb,uuid) to authenticated;
