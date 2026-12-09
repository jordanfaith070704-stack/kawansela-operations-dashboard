-- Simulations belong to a location. No calculator writes touch operational prices or stock.
create table app.coach_simulations (
  location_id uuid not null references public.locations(id) on delete cascade,
  id uuid not null,
  revision integer not null default 1 check(revision > 0),
  plan jsonb not null,
  updated_at timestamptz not null default now(),
  primary key(location_id,id)
);
revoke all on app.coach_simulations from public, anon, authenticated;

create function public.get_kawan_coach(p_location_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  city_name text;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized' using errcode='42501';
  end if;
  select l.city into city_name from public.locations l
    where l.id=p_location_id and l.is_active and l.archived_at is null;
  if not found then raise exception 'inactive location' using errcode='42501'; end if;

  return jsonb_build_object('city',city_name,
    'items',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'unit',i.unit,'sku',i.sku,
      'cost',app.effective_item_cost(p_location_id,i.id,i.standard_unit_cost)) order by i.name)
      from public.inventory_items i where i.operator_stock_tracked and i.category in ('ingredient','packaging')), '[]'::jsonb),
    'menus',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'price',m.selling_price,'lines',
      coalesce((select jsonb_agg(jsonb_build_object('itemId',l.item_id,'used',l.quantity*rv.serving_ml/rv.batch_ml) order by i.name)
        from public.recipe_version_lines l join public.inventory_items i on i.id=l.item_id
        where l.recipe_version_id=rv.id and i.operator_stock_tracked),'[]'::jsonb)) order by m.name)
      from public.get_operator_menu_catalog(p_location_id) m join public.recipes r on r.id=m.id
      join public.recipe_versions rv on rv.recipe_id=r.id and rv.version=r.active_version),'[]'::jsonb),
    'saved',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'revision',s.revision,'plan',s.plan)
      order by s.updated_at desc,s.id) from app.coach_simulations s where s.location_id=p_location_id),'[]'::jsonb));
end $$;

create function public.save_kawan_coach(p_location_id uuid,p_id uuid,p_revision integer,p_plan jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  old_plan app.coach_simulations%rowtype;
  item jsonb;
  number_pattern constant text := '^[0-9]{1,12}([.][0-9]{1,9})?$';
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized' using errcode='42501';
  end if;
  perform 1 from public.locations where id=p_location_id and is_active and archived_at is null for no key update;
  if not found then raise exception 'inactive location' using errcode='42501'; end if;
  if p_id is null or p_revision is null or p_revision<0 or p_plan is null or pg_column_size(p_plan)>65536
    or jsonb_typeof(p_plan) is distinct from 'object' or not(p_plan ?& array['name','price','goal','days','expenses','lines'])
    or jsonb_typeof(p_plan->'name') is distinct from 'string' or length(btrim(p_plan->>'name')) not between 1 and 80
    or jsonb_typeof(p_plan->'lines') is distinct from 'array' then raise exception 'invalid simulation'; end if;
  if jsonb_array_length(p_plan->'lines') not between 1 and 50
     or not coalesce((p_plan->>'price') ~ number_pattern,false)
     or not coalesce((p_plan->>'days') ~ '^([1-9]|[12][0-9]|3[01])$',false)
     or not coalesce((p_plan->>'goal')='' or (p_plan->>'goal') ~ number_pattern,false)
     or not coalesce((p_plan->>'expenses')='' or (p_plan->>'expenses') ~ number_pattern,false)
     then raise exception 'invalid simulation inputs'; end if;
  for item in select value from jsonb_array_elements(p_plan->'lines') loop
    if not(item ?& array['name','unit','pack','price','used']) or jsonb_typeof(item->'name') is distinct from 'string'
      or length(btrim(item->>'name')) not between 1 and 80 or not coalesce((item->>'unit') in ('L','ml','kg','g','pcs'),false)
      or not coalesce((item->>'pack') ~ number_pattern and (item->>'price') ~ number_pattern and (item->>'used') ~ number_pattern,false)
      then raise exception 'invalid ingredient'; end if;
    if (item->>'pack')::numeric<=0 or (item->>'used')::numeric<=0 then raise exception 'invalid quantity'; end if;
  end loop;
  select * into old_plan from app.coach_simulations where location_id=p_location_id and id=p_id;
  if found then
    if old_plan.plan = p_plan then return old_plan.revision; end if;
    if old_plan.revision <> p_revision then raise exception 'simulation changed'; end if;
    update app.coach_simulations set plan=p_plan,revision=revision+1,updated_at=now()
      where location_id=p_location_id and id=p_id;
    return p_revision+1;
  end if;
  if p_revision<>0 then raise exception 'simulation changed'; end if;
  insert into app.coach_simulations(location_id,id,plan) values(p_location_id,p_id,p_plan);
  return 1;
end $$;
revoke all on function public.get_kawan_coach(uuid),public.save_kawan_coach(uuid,uuid,integer,jsonb) from public,anon;
grant execute on function public.get_kawan_coach(uuid),public.save_kawan_coach(uuid,uuid,integer,jsonb) to authenticated;
