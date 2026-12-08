-- Recipe volumes remain in base units. Operators receive and count espresso
-- in liters and do not maintain a stock balance for recipe water.
alter table public.inventory_items
  add column operator_stock_tracked boolean not null default true,
  add column operator_stock_unit text check (operator_stock_unit is null or operator_stock_unit = 'L');

update public.inventory_items set operator_stock_tracked = false
where category = 'ingredient' and (upper(sku) = 'WATER' or lower(trim(name)) in ('water', 'air'));

update public.inventory_items set operator_stock_unit = 'L'
where category = 'ingredient' and lower(trim(unit)) = 'ml'
  and (upper(sku) = 'ESP-CONC' or lower(trim(name)) = 'espresso concentrate');

create or replace function public.create_production_batch(
  p_location_id uuid,
  p_recipe_version_id uuid,
  p_produced_at timestamptz default now()
) returns uuid
language plpgsql security definer set search_path = public, auth as $$
declare
  v_batch uuid;
  v_recipe public.recipe_versions%rowtype;
  v_cost numeric(14,2) := 0;
  v_line record;
  v_line_count integer := 0;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized';
  end if;
  if p_produced_at is null or p_produced_at > now() + interval '5 minutes' then
    raise exception 'production time cannot be in the future';
  end if;

  select rv.* into v_recipe
  from public.recipe_versions rv
  join public.recipes r on r.id = rv.recipe_id
  where rv.id = p_recipe_version_id
    and rv.version = r.active_version
  for share of rv, r;
  if not found then
    raise exception 'only the active Master Recipe version can be produced';
  end if;

  -- Create first so every exact raw-material movement has a durable source.
  insert into public.production_batches(
    location_id, recipe_version_id, produced_at, use_by, initial_ml, remaining_ml, batch_cost, created_by
  ) values (
    p_location_id, p_recipe_version_id, p_produced_at,
    p_produced_at + make_interval(days => v_recipe.carry_days),
    v_recipe.batch_ml, v_recipe.batch_ml, 0, auth.uid()
  ) returning id into v_batch;

  for v_line in
    select l.item_id, l.quantity, i.standard_unit_cost, i.operator_stock_tracked
    from public.recipe_version_lines l
    join public.inventory_items i on i.id = l.item_id
    where l.recipe_version_id = p_recipe_version_id
    order by l.item_id
  loop
    v_line_count := v_line_count + 1;
    v_cost := v_cost + v_line.quantity * v_line.standard_unit_cost;
    continue when not v_line.operator_stock_tracked;
    perform 1 from public.location_inventory
      where location_id = p_location_id and item_id = v_line.item_id
        and quantity >= v_line.quantity
      for update;
    if not found then
      raise exception 'insufficient inventory for recipe item %', v_line.item_id;
    end if;
    update public.location_inventory
      set quantity = quantity - v_line.quantity, updated_at = now()
      where location_id = p_location_id and item_id = v_line.item_id;
    insert into public.inventory_movements(
      location_id, item_id, quantity, movement_type, source_type, source_id, note, created_by
    ) values (
      p_location_id, v_line.item_id, -v_line.quantity, 'production_use',
      'production_batch', v_batch, format('%s ml production', v_recipe.batch_ml), auth.uid()
    );
  end loop;
  if v_line_count = 0 then
    raise exception 'active recipe has no ingredient lines';
  end if;

  update public.production_batches set batch_cost = v_cost where id = v_batch;
  return v_batch;
end $$;

-- System-originated inventory cleanup is audited without impersonating an operator.
alter table public.batch_waste_events alter column created_by drop not null;

create function public.discard_remaining_batches(
  p_location_id uuid, p_batch_ids uuid[], p_reason text
) returns integer
language plpgsql security definer set search_path = public, auth as $$
declare
  v_batch_id uuid;
  v_requested integer;
  v_seen integer := 0;
  v_discarded integer := 0;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized';
  end if;
  if p_reason is null or p_reason not in ('expired', 'spill', 'damaged', 'remake') then
    raise exception 'invalid discard reason';
  end if;
  if coalesce(cardinality(p_batch_ids), 0) = 0 or array_position(p_batch_ids, null) is not null then
    raise exception 'select at least one batch';
  end if;

  select count(distinct id) into v_requested from unnest(p_batch_ids) as ids(id);
  for v_batch_id in
    select b.id from public.production_batches b
    where b.location_id = p_location_id and b.id = any(p_batch_ids)
    order by b.produced_at, b.id
    for update
  loop
    v_seen := v_seen + 1;
    if public.discard_remaining_batch(p_location_id, v_batch_id, p_reason) then
      v_discarded := v_discarded + 1;
    end if;
  end loop;
  if v_seen <> v_requested then
    raise exception 'batch not found';
  end if;
  return v_discarded;
end $$;

revoke all on function public.discard_remaining_batches(uuid,uuid[],text) from public, anon;
grant execute on function public.discard_remaining_batches(uuid,uuid[],text) to authenticated;

create table public.operator_stock_corrections (
  location_id uuid not null references public.locations(id),
  request_id uuid not null,
  subject_type text not null check (subject_type in ('prepared_drink', 'ingredient')),
  subject_id uuid not null,
  previous_quantity numeric(14,3) not null,
  corrected_quantity numeric(14,3) not null,
  actor_id uuid not null references auth.users(id),
  corrected_at timestamptz not null default now(),
  primary key (location_id, request_id)
);
alter table public.operator_stock_corrections enable row level security;
revoke all on public.operator_stock_corrections from public, anon, authenticated;

create function public.set_operator_batch_count(
  p_location_id uuid, p_recipe_id uuid, p_expected_count integer, p_target_count integer,
  p_request_id uuid
) returns integer
language plpgsql security definer set search_path = public, auth as $$
declare
  v_active_version integer;
  v_recipe public.recipe_versions%rowtype;
  v_batch_ids uuid[];
  v_batch_id uuid;
  v_remaining integer;
  v_difference integer;
  v_previous public.operator_stock_corrections%rowtype;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized';
  end if;
  if p_expected_count is null or p_target_count is null
    or p_expected_count < 0 or p_target_count < 0 or p_request_id is null then
    raise exception 'invalid stock quantity';
  end if;

  -- Serialize against new production for this recipe while counting the
  -- currently usable batches. Lock batches in the same order as POS FIFO.
  select r.active_version into v_active_version from public.recipes r
  where r.id = p_recipe_id for no key update;
  if not found then raise exception 'recipe not found'; end if;

  select * into v_previous from public.operator_stock_corrections
  where location_id = p_location_id and request_id = p_request_id;
  if found then
    if (v_previous.subject_type, v_previous.subject_id, v_previous.previous_quantity,
        v_previous.corrected_quantity, v_previous.actor_id)
      is distinct from ('prepared_drink'::text, p_recipe_id, p_expected_count::numeric,
        p_target_count::numeric, auth.uid()) then
      raise exception 'stock correction request already used';
    end if;
    return v_previous.corrected_quantity::integer;
  end if;

  select * into strict v_recipe from public.recipe_versions
  where recipe_id = p_recipe_id and version = v_active_version;

  select coalesce(array_agg(locked.id order by locked.produced_at desc, locked.id desc), array[]::uuid[])
  into v_batch_ids
  from (
    select b.id, b.produced_at
    from public.production_batches b
    join public.recipe_versions rv on rv.id = b.recipe_version_id
    where b.location_id = p_location_id and rv.recipe_id = p_recipe_id
      and b.status = 'open' and b.remaining_ml > 0
      and b.produced_at <= now() and b.use_by > now()
    order by b.produced_at, b.id
    for update of b
  ) locked;

  if cardinality(v_batch_ids) <> p_expected_count then
    raise exception 'stock changed';
  end if;

  v_difference := p_target_count - p_expected_count;
  if v_difference > 50 then
    raise exception 'adding more than 50 batches is not allowed';
  elsif v_difference > 0 then
    if v_recipe.carry_days <= 0 then
      raise exception 'recipe cannot add usable stock';
    end if;
    perform public.create_production_batches(p_location_id, v_recipe.id, now(), v_difference);
  elsif v_difference < 0 then
    foreach v_batch_id in array v_batch_ids[1:abs(v_difference)]
    loop
      select remaining_ml into strict v_remaining from public.production_batches where id = v_batch_id;
      perform public.record_batch_waste(p_location_id, v_batch_id, v_remaining, now(), 'stock_correction');
    end loop;
  end if;

  insert into public.operator_stock_corrections
    (location_id, request_id, subject_type, subject_id, previous_quantity, corrected_quantity, actor_id)
  values
    (p_location_id, p_request_id, 'prepared_drink', p_recipe_id, p_expected_count, p_target_count, auth.uid());
  return p_target_count;
end $$;

revoke all on function public.set_operator_batch_count(uuid,uuid,integer,integer,uuid) from public, anon;
grant execute on function public.set_operator_batch_count(uuid,uuid,integer,integer,uuid) to authenticated;

create function public.set_operator_ingredient_quantity(
  p_location_id uuid, p_item_id uuid, p_expected_quantity numeric, p_target_quantity numeric,
  p_request_id uuid
) returns numeric
language plpgsql security definer set search_path = public, auth as $$
declare
  v_existing numeric(14,3);
  v_unit text;
  v_previous public.operator_stock_corrections%rowtype;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized';
  end if;
  if p_expected_quantity is null or p_target_quantity is null or p_request_id is null
    or p_expected_quantity not between 0 and 99999999999.999
    or p_target_quantity not between 0 and 99999999999.999
    or p_expected_quantity <> round(p_expected_quantity, 3)
    or p_target_quantity <> round(p_target_quantity, 3) then
    raise exception 'invalid stock quantity';
  end if;

  select li.quantity, lower(trim(i.unit)) into v_existing, v_unit
  from public.location_inventory li
  join public.inventory_items i on i.id = li.item_id
  where li.location_id = p_location_id and li.item_id = p_item_id
    and i.category in ('ingredient', 'packaging') and i.operator_stock_tracked
  for update of li;
  if not found then raise exception 'stock item not found'; end if;
  if v_unit in ('pcs','pc','buah','unit','lembar','cup','lid','botol')
    and p_target_quantity <> trunc(p_target_quantity) then
    raise exception 'stock quantity must be a whole number';
  end if;

  select * into v_previous from public.operator_stock_corrections
  where location_id = p_location_id and request_id = p_request_id;
  if found then
    if (v_previous.subject_type, v_previous.subject_id, v_previous.previous_quantity,
        v_previous.corrected_quantity, v_previous.actor_id)
      is distinct from ('ingredient'::text, p_item_id, p_expected_quantity,
        p_target_quantity, auth.uid()) then
      raise exception 'stock correction request already used';
    end if;
    return v_previous.corrected_quantity;
  end if;

  if v_existing <> p_expected_quantity then raise exception 'stock changed'; end if;

  if v_existing <> p_target_quantity then
    update public.location_inventory
    set quantity = p_target_quantity, updated_at = now()
    where location_id = p_location_id and item_id = p_item_id;

    insert into public.inventory_movements
      (location_id, item_id, quantity, movement_type, source_type, source_id, note, created_by)
    values
      (p_location_id, p_item_id, p_target_quantity - v_existing, 'opname_adjustment',
       'operator_stock_correction', p_request_id, 'Koreksi stok bahan atau kemasan', auth.uid());
  end if;

  insert into public.operator_stock_corrections
    (location_id, request_id, subject_type, subject_id, previous_quantity, corrected_quantity, actor_id)
  values
    (p_location_id, p_request_id, 'ingredient', p_item_id, v_existing, p_target_quantity, auth.uid());
  return p_target_quantity;
end $$;

revoke all on function public.set_operator_ingredient_quantity(uuid,uuid,numeric,numeric,uuid) from public, anon;
grant execute on function public.set_operator_ingredient_quantity(uuid,uuid,numeric,numeric,uuid) to authenticated;
