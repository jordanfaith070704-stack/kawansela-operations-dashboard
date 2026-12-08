-- Retire Loyverse without deleting its historical receipts or allocations.
update public.pos_connections
set is_active = false, status = 'inactive',
  effective_until = coalesce(effective_until, greatest(clock_timestamp(), effective_from + interval '1 microsecond')),
  updated_at = clock_timestamp()
where provider = 'loyverse' and is_active;

alter table public.pos_connections
  add constraint pos_connections_loyverse_retired check (provider <> 'loyverse' or not is_active);

revoke all on function public.record_pos_sale(uuid,uuid,integer,numeric,public.payment_method,timestamptz,text)
  from public, anon, authenticated, service_role;
revoke all on function public.activate_pos_connection_replacement(uuid,text)
  from public, anon, authenticated, service_role;
revoke insert, update, delete on public.sales from anon, authenticated;

create table public.operator_sale_requests (
  location_id uuid not null references public.locations(id),
  request_id uuid not null,
  actor_id uuid not null references auth.users(id),
  sale_id uuid not null unique references public.sales(id),
  receipt jsonb not null,
  primary key (location_id, request_id)
);
alter table public.operator_sale_requests enable row level security;
revoke all on public.operator_sale_requests from public, anon, authenticated;

-- Match the cash-close cart lock without blocking stock writes that need
-- a foreign-key key-share lock on the location.
create or replace function public.invalidate_reconciliation_for_late_sale()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_timezone text;
  v_business_date date;
begin
  select timezone into v_timezone from public.locations where id = new.location_id for no key update;
  v_business_date := (new.occurred_at at time zone v_timezone)::date;
  update public.daily_reconciliations
  set invalidated_at = now(), invalidation_reason = 'Ada penjualan POS yang masuk setelah hari ditutup.'
  where location_id = new.location_id and business_date = v_business_date and closed_at is not null;
  return new;
end $$;

create function public.record_operator_sale(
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

  select r.name, r.selling_price, rv.serving_ml
  into v_product_name, v_price, v_serving_ml
  from public.recipes r
  join public.recipe_versions rv on rv.recipe_id = r.id and rv.version = r.active_version
  where r.id = p_recipe_id
  for share of r, rv;
  if not found then raise exception 'product is not available'; end if;
  if v_price <> p_expected_unit_price then raise exception 'price changed'; end if;
  if v_price * p_quantity > 999999999999.99 then raise exception 'invalid cashier sale'; end if;
  v_total := v_price * p_quantity;
  v_payment := p_payment_method::public.payment_method;
  v_remaining := p_quantity * v_serving_ml;

  for v_pack in
    select li.item_id, li.quantity, i.standard_unit_cost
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
    v_cogs := v_cogs + p_quantity * v_pack.standard_unit_cost;
  end loop;
  if v_pack_count <> 2 then raise exception 'required cup and lid inventory is not configured'; end if;

  insert into public.sales
    (location_id, external_id, product_recipe_id, quantity, total, payment_method, occurred_at, source)
  values
    (p_location_id, 'kasir:' || p_request_id::text, p_recipe_id, p_quantity, v_total, v_payment, v_occurred_at, 'manual')
  returning id into v_sale_id;

  for v_batch in
    select b.id, b.remaining_ml, b.initial_ml, b.batch_cost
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
  update public.sales set cogs = v_cogs where id = v_sale_id;

  v_receipt := jsonb_build_object(
    'sale_id', v_sale_id, 'request_id', p_request_id, 'recipe_id', p_recipe_id,
    'product_name', v_product_name, 'quantity', p_quantity, 'unit_price', v_price,
    'total', v_total, 'payment_method', v_payment, 'occurred_at', v_occurred_at
  );
  insert into public.operator_sale_requests (location_id, request_id, actor_id, sale_id, receipt)
  values (p_location_id, p_request_id, v_actor, v_sale_id, v_receipt);
  return v_receipt;
end $$;

revoke all on function public.record_operator_sale(uuid,uuid,integer,text,uuid,numeric)
  from public, anon, authenticated;
grant execute on function public.record_operator_sale(uuid,uuid,integer,text,uuid,numeric)
  to authenticated;
