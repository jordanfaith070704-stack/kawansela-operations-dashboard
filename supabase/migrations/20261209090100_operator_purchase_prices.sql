-- Each delivery can carry the invoice amount for this item across all units received.
-- The existing location lock and immutable request also protect its purchase price.
alter table app.operator_stock_movement_requests
  add column purchase_total numeric(12,0),
  add column priced_at timestamptz,
  add constraint operator_stock_purchase_price_valid check (
    (purchase_total is null and priced_at is null) or
    (kind = 'receive' and purchase_total is not null and purchase_total > 0 and priced_at is not null)
  );

create index operator_stock_latest_price
  on app.operator_stock_movement_requests(location_id, subject_id, priced_at desc, request_id desc)
  where purchase_total is not null;

create function app.effective_item_cost(
  p_location_id uuid, p_item_id uuid, p_standard_unit_cost numeric
) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((
    select r.purchase_total / r.quantity from app.operator_stock_movement_requests r
    where r.location_id = p_location_id and r.subject_id = p_item_id and r.purchase_total is not null
    order by r.priced_at desc, r.request_id desc limit 1
  ), p_standard_unit_cost)
  where (select auth.uid()) is not null and app.is_location_member(p_location_id)
$$;
revoke all on function app.effective_item_cost(uuid,uuid,numeric) from public, anon;
grant execute on function app.effective_item_cost(uuid,uuid,numeric) to authenticated;

create function public.record_operator_stock_movement(
  p_location_id uuid, p_request_id uuid, p_kind text, p_subject_id uuid,
  p_quantity numeric, p_reference text, p_note text,
  p_expected_actor_id uuid, p_purchase_total numeric
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_reference text := nullif(btrim(p_reference), '');
  v_note text := nullif(btrim(p_note), '');
  v_previous app.operator_stock_movement_requests%rowtype;
  v_active boolean;
  v_unit text;
  v_result uuid;
begin
  if v_actor is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized';
  end if;
  if p_expected_actor_id is not null and p_expected_actor_id is distinct from v_actor then
    raise exception 'stock account changed' using errcode = '42501';
  end if;
  if p_request_id is null or p_kind is null or p_kind not in ('receive','waste','batch_waste')
    or p_subject_id is null or p_quantity is null or p_quantity <= 0
    or p_quantity > 99999999999.999 or p_quantity <> round(p_quantity, 3)
    or length(v_reference) > 180 or length(v_note) > 1050
    or (p_kind <> 'receive' and (v_reference is not null or v_note is null)) then
    raise exception 'invalid stock movement';
  end if;

  if p_purchase_total is not null and (
    p_kind <> 'receive' or p_purchase_total <= 0 or p_purchase_total > 999999999999
    or p_purchase_total <> trunc(p_purchase_total)
  ) then raise exception 'invalid purchase total'; end if;

  select l.is_active and l.archived_at is null into v_active
  from public.locations l where l.id = p_location_id for no key update;
  if not found then raise exception 'location is not active'; end if;

  select * into v_previous from app.operator_stock_movement_requests
  where location_id = p_location_id and request_id = p_request_id;
  if found then
    if (v_previous.actor_id, v_previous.kind, v_previous.subject_id, v_previous.quantity,
        v_previous.reference, v_previous.note, v_previous.purchase_total)
      is distinct from (v_actor, p_kind, p_subject_id, p_quantity, v_reference, v_note, p_purchase_total) then
      raise exception 'stock movement request already used';
    end if;
    return v_previous.movement_id;
  end if;
  if not v_active then raise exception 'location is not active'; end if;

  if p_kind = 'batch_waste' then
    if p_quantity <> trunc(p_quantity) or p_quantity > 2147483647 then
      raise exception 'invalid prepared volume';
    end if;
    v_result := public.record_batch_waste(p_location_id, p_subject_id, p_quantity::integer, now(), v_note);
  else
    select lower(trim(i.unit)) into v_unit from public.inventory_items i
    where i.id = p_subject_id and i.operator_stock_tracked and i.category in ('ingredient','packaging');
    if not found then raise exception 'stock item not found'; end if;
    if v_unit in ('pcs','pc','buah','unit','lembar','cup','lid','botol') and p_quantity <> trunc(p_quantity) then
      raise exception 'stock quantity must be a whole number';
    end if;
    if p_kind = 'receive' then
      v_result := public.receive_inventory(p_location_id, p_subject_id, p_quantity, now(), v_reference, v_note);
    else
      v_result := public.record_inventory_waste(p_location_id, p_subject_id, p_quantity, now(), v_note);
    end if;
  end if;

  insert into app.operator_stock_movement_requests
    (location_id, request_id, actor_id, kind, subject_id, quantity, reference, note, movement_id, purchase_total, priced_at)
  values (p_location_id, p_request_id, v_actor, p_kind, p_subject_id, p_quantity, v_reference, v_note, v_result,
    p_purchase_total, case when p_purchase_total is not null then clock_timestamp() end);
  return v_result;
end $$;

revoke all on function public.record_operator_stock_movement(uuid,uuid,text,uuid,numeric,text,text,uuid,numeric) from public, anon;
grant execute on function public.record_operator_stock_movement(uuid,uuid,text,uuid,numeric,text,text,uuid,numeric) to authenticated;

-- Keep older browsers and pending stock records on the same idempotency path.
create or replace function public.record_operator_stock_movement(
  p_location_id uuid, p_request_id uuid, p_kind text, p_subject_id uuid,
  p_quantity numeric, p_reference text default null, p_note text default null,
  p_expected_actor_id uuid default null
) returns uuid language sql security invoker set search_path = '' as $$
  select public.record_operator_stock_movement(
    p_location_id, p_request_id, p_kind, p_subject_id, p_quantity, p_reference, p_note,
    p_expected_actor_id, null::numeric
  )
$$;

-- Older batches and sales cannot prove whether every component was priced.
alter table public.production_batches add column cost_complete boolean;
alter table public.sales add column cost_complete boolean;

-- Snapshot current ingredient prices when the batch is made.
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
  v_cost_complete boolean := true;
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
    select l.item_id, l.quantity, app.effective_item_cost(p_location_id, i.id, i.standard_unit_cost) as unit_cost, i.operator_stock_tracked
    from public.recipe_version_lines l
    join public.inventory_items i on i.id = l.item_id
    where l.recipe_version_id = p_recipe_version_id
    order by l.item_id
  loop
    v_line_count := v_line_count + 1;
    continue when not v_line.operator_stock_tracked;
    v_cost_complete := v_cost_complete and v_line.unit_cost > 0;
    v_cost := v_cost + v_line.quantity * v_line.unit_cost;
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

  update public.production_batches set batch_cost = v_cost, cost_complete = v_cost_complete where id = v_batch;
  return v_batch;
end $$;

-- Snapshot packaging on sale and continue consuming historical batch costs through FIFO.
create or replace function public.record_operator_sale(
  p_location_id uuid,
  p_recipe_id uuid,
  p_quantity integer,
  p_payment_method text,
  p_request_id uuid,
  p_expected_unit_price numeric
) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare
  v_actor uuid := auth.uid();
  v_timezone text;
  v_active boolean;
  v_existing public.operator_sale_requests%rowtype;
  v_business_date date;
  v_occurred_at timestamptz;
  v_price numeric(14,2);
  v_product_name text;
  v_serving_ml integer;
  v_total numeric(14,2);
  v_payment public.payment_method;
  v_pack record;
  v_pack_count integer := 0;
  v_pack_items uuid[] := array[]::uuid[];
  v_pack_item_id uuid;
  v_batch record;
  v_remaining integer;
  v_take integer;
  v_take_cost numeric(14,2);
  v_cogs numeric := 0;
  v_cost_complete boolean := true;
  v_sale_id uuid;
  v_receipt jsonb;
begin
  if v_actor is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized';
  end if;
  if p_recipe_id is null or p_request_id is null or p_quantity is null
    or p_quantity not between 1 and 50 or p_payment_method is null
    or p_payment_method not in ('cash', 'qris_static')
    or p_expected_unit_price is null or p_expected_unit_price < 0
    or p_expected_unit_price > 999999999999.99
    or p_expected_unit_price <> round(p_expected_unit_price, 2) then
    raise exception 'invalid cashier sale';
  end if;

  select l.timezone, l.is_active and l.archived_at is null
  into v_timezone, v_active
  from public.locations l where l.id = p_location_id
  for no key update;
  if not found then raise exception 'location is not active'; end if;

  -- Once a payment was recorded, respond with that exact receipt on replay
  -- even when the day has been closed or the menu price has changed.
  select * into v_existing
  from public.operator_sale_requests sr
  where sr.location_id = p_location_id and sr.request_id = p_request_id;
  if found then
    if v_existing.actor_id is distinct from v_actor
      or (v_existing.receipt->>'recipe_id')::uuid is distinct from p_recipe_id
      or (v_existing.receipt->>'quantity')::integer is distinct from p_quantity
      or v_existing.receipt->>'payment_method' is distinct from p_payment_method
      or (v_existing.receipt->>'unit_price')::numeric is distinct from p_expected_unit_price then
      raise exception 'sale request already used';
    end if;
    return v_existing.receipt;
  end if;
  if not v_active then raise exception 'location is not active'; end if;

  v_occurred_at := clock_timestamp();
  v_business_date := (v_occurred_at at time zone v_timezone)::date;
  if exists (
    select 1 from public.daily_reconciliations dr
    where dr.location_id = p_location_id and dr.business_date = v_business_date
      and dr.closed_at is not null
  ) then
    raise exception 'this business date is already closed';
  end if;

  select r.name, coalesce(mp.unit_price, r.selling_price), rv.serving_ml
  into v_product_name, v_price, v_serving_ml
  from public.recipes r
  join public.recipe_versions rv on rv.recipe_id = r.id and rv.version = r.active_version
  left join public.operator_menu_prices mp on mp.location_id = p_location_id and mp.recipe_id = r.id
  where r.id = p_recipe_id
  for share of r, rv;
  if not found then raise exception 'product is not available'; end if;
  if v_price <> p_expected_unit_price then raise exception 'price changed'; end if;
  if v_price * p_quantity > 999999999999.99 then raise exception 'invalid cashier sale'; end if;
  v_total := v_price * p_quantity;
  v_payment := p_payment_method::public.payment_method;
  v_remaining := p_quantity * v_serving_ml;

  for v_pack in
    select li.item_id, li.quantity, app.effective_item_cost(p_location_id, i.id, i.standard_unit_cost) as unit_cost
    from public.location_inventory li
    join public.inventory_items i on i.id = li.item_id
    where li.location_id = p_location_id and i.category = 'packaging'
      and i.sku in ('CUP-12OZ', 'LID-12OZ')
    order by li.item_id
    for update of li
  loop
    v_pack_count := v_pack_count + 1;
    if v_pack.quantity < p_quantity then raise exception 'insufficient packaging'; end if;
    v_pack_items := array_append(v_pack_items, v_pack.item_id);
    v_cost_complete := v_cost_complete and v_pack.unit_cost > 0;
    v_cogs := v_cogs + p_quantity * v_pack.unit_cost;
  end loop;
  if v_pack_count <> 2 then raise exception 'required cup and lid inventory is not configured'; end if;

  insert into public.sales
    (location_id, external_id, product_recipe_id, quantity, total, payment_method, occurred_at, source)
  values
    (p_location_id, 'kasir:' || p_request_id::text, p_recipe_id, p_quantity, v_total, v_payment, v_occurred_at, 'manual')
  returning id into v_sale_id;

  for v_batch in
    select b.id, b.remaining_ml, b.initial_ml, b.batch_cost, b.cost_complete
    from public.production_batches b
    join public.recipe_versions rv on rv.id = b.recipe_version_id
    where b.location_id = p_location_id and rv.recipe_id = p_recipe_id
      and b.status = 'open' and b.remaining_ml > 0
      and b.produced_at <= v_occurred_at and b.use_by > v_occurred_at
    order by b.produced_at, b.id
    for update of b
  loop
    v_take := least(v_remaining, v_batch.remaining_ml);
    v_take_cost := round(v_take::numeric / v_batch.initial_ml * v_batch.batch_cost, 2);
    update public.production_batches
    set remaining_ml = remaining_ml - v_take,
      status = case when remaining_ml = v_take then 'consumed' else 'open' end
    where id = v_batch.id;
    insert into public.sale_batch_allocations (sale_id, batch_id, ml_used, cogs)
    values (v_sale_id, v_batch.id, v_take, v_take_cost);
    v_cost_complete := v_cost_complete and (v_batch.cost_complete is true);
    v_cogs := v_cogs + v_take_cost;
    v_remaining := v_remaining - v_take;
    exit when v_remaining = 0;
  end loop;
  if v_remaining <> 0 then raise exception 'insufficient FIFO batch volume'; end if;

  foreach v_pack_item_id in array v_pack_items
  loop
    update public.location_inventory set quantity = quantity - p_quantity, updated_at = v_occurred_at
    where location_id = p_location_id and item_id = v_pack_item_id;
    insert into public.inventory_movements
      (location_id, item_id, quantity, movement_type, source_type, source_id, note, created_by, created_at)
    values
      (p_location_id, v_pack_item_id, -p_quantity, 'sale_packaging', 'sale',
        v_sale_id, 'Kasir Kawansela', v_actor, v_occurred_at);
  end loop;
  update public.sales set cogs = v_cogs, cost_complete = v_cost_complete where id = v_sale_id;

  v_receipt := jsonb_build_object(
    'sale_id', v_sale_id, 'request_id', p_request_id, 'recipe_id', p_recipe_id,
    'product_name', v_product_name, 'quantity', p_quantity, 'unit_price', v_price,
    'total', v_total, 'payment_method', v_payment, 'occurred_at', v_occurred_at
  );
  insert into public.operator_sale_requests (location_id, request_id, actor_id, sale_id, receipt)
  values (p_location_id, p_request_id, v_actor, v_sale_id, v_receipt);
  return v_receipt;
end $$;
