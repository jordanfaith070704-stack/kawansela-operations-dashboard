-- A checkout owns its original receipt and links all of its item sales.
-- Sales reporting, stock allocations, and refunds continue to use sale lines.
create table public.operator_order_requests (
  id uuid primary key,
  location_id uuid not null references public.locations(id),
  request_id uuid not null,
  actor_id uuid not null references auth.users(id),
  items jsonb not null,
  payment_method public.payment_method not null,
  receipt jsonb not null,
  unique (location_id, request_id)
);
alter table public.operator_order_requests enable row level security;
revoke all on public.operator_order_requests from public, anon, authenticated;

alter table public.sales add column operator_order_id uuid
  references public.operator_order_requests(id);
create index sales_operator_order_id_idx on public.sales(operator_order_id)
  where operator_order_id is not null;

create function public.record_operator_order(
  p_location_id uuid, p_items jsonb, p_payment_method text, p_request_id uuid
) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare
  v_actor uuid := auth.uid();
  v_existing public.operator_order_requests%rowtype;
  v_order_id uuid;
  v_active boolean;
  v_timezone text;
  v_business_date date;
  v_occurred_at timestamptz;
  v_item jsonb;
  v_item_count integer;
  v_recipe_id uuid;
  v_quantity numeric;
  v_expected_price numeric;
  v_requested_items jsonb := '[]'::jsonb;
  v_canonical_items jsonb;
  v_distinct_items integer;
  v_menu record;
  v_menu_count integer := 0;
  v_pack record;
  v_pack_count integer := 0;
  v_cups integer := 0;
  v_total numeric := 0;
  v_line_receipt jsonb;
  v_receipt_lines jsonb := '[]'::jsonb;
  v_sale_ids uuid[] := array[]::uuid[];
  v_receipt jsonb;
begin
  if v_actor is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized';
  end if;
  if p_request_id is null or p_payment_method is null
    or p_payment_method not in ('cash', 'qris_static')
    or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'invalid cashier order';
  end if;
  v_item_count := jsonb_array_length(p_items);
  if v_item_count not between 1 and 50 then raise exception 'invalid cashier order'; end if;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item->'recipe_id') is distinct from 'string'
      or jsonb_typeof(v_item->'quantity') is distinct from 'number'
      or jsonb_typeof(v_item->'expected_unit_price') is distinct from 'number' then
      raise exception 'invalid cashier order';
    end if;
    begin
      v_recipe_id := (v_item->>'recipe_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'invalid cashier order';
    end;
    v_quantity := (v_item->>'quantity')::numeric;
    v_expected_price := (v_item->>'expected_unit_price')::numeric;
    if v_quantity not between 1 and 50 or v_quantity <> trunc(v_quantity)
      or v_expected_price not between 0 and 999999999999.99
      or v_expected_price <> round(v_expected_price, 2) then
      raise exception 'invalid cashier order';
    end if;

    v_cups := v_cups + v_quantity::integer;
    v_requested_items := v_requested_items || jsonb_build_object(
      'recipe_id', v_recipe_id, 'quantity', v_quantity::integer, 'expected_unit_price', v_expected_price
    );
  end loop;

  select jsonb_agg(item order by item->>'recipe_id'), count(distinct item->>'recipe_id')
  into v_canonical_items, v_distinct_items
  from jsonb_array_elements(v_requested_items) as items(item);
  if v_distinct_items <> v_item_count then raise exception 'invalid cashier order'; end if;

  -- Serialize checkout, menu price changes, and closing the same cart.
  select l.is_active and l.archived_at is null, l.timezone into v_active, v_timezone
  from public.locations l where l.id = p_location_id
  for no key update;
  if not found then raise exception 'location is not active'; end if;

  select * into v_existing
  from public.operator_order_requests requests
  where requests.location_id = p_location_id and requests.request_id = p_request_id;
  if found then
    if v_existing.actor_id is distinct from v_actor
      or v_existing.items is distinct from v_canonical_items
      or v_existing.payment_method::text is distinct from p_payment_method then
      raise exception 'order request already used';
    end if;
    return v_existing.receipt;
  end if;
  if not v_active then raise exception 'location is not active'; end if;

  v_business_date := (clock_timestamp() at time zone v_timezone)::date;
  if exists (
    select 1 from public.daily_reconciliations dr
    where dr.location_id = p_location_id and dr.business_date = v_business_date
      and dr.closed_at is not null
  ) then
    raise exception 'this business date is already closed';
  end if;

  -- Lock the menu versions before the shared packaging rows to match the
  -- existing cashier/production lock order. Validate all quoted cart prices.
  for v_menu in
    select items.expected_unit_price, coalesce(mp.unit_price, r.selling_price) as current_price
    from jsonb_to_recordset(v_canonical_items) as items(recipe_id uuid, expected_unit_price numeric)
    join public.recipes r on r.id = items.recipe_id
    join public.recipe_versions rv on rv.recipe_id = r.id and rv.version = r.active_version
    left join public.operator_menu_prices mp on mp.location_id = p_location_id and mp.recipe_id = r.id
    order by r.id
    for share of r, rv
  loop
    v_menu_count := v_menu_count + 1;
    if v_menu.expected_unit_price <> v_menu.current_price then raise exception 'price changed'; end if;
  end loop;
  if v_menu_count <> v_item_count then raise exception 'product is not available'; end if;

  for v_pack in
    select li.quantity
    from public.location_inventory li
    join public.inventory_items i on i.id = li.item_id
    where li.location_id = p_location_id and i.category = 'packaging'
      and i.sku in ('CUP-12OZ', 'LID-12OZ')
    order by li.item_id
    for update of li
  loop
    v_pack_count := v_pack_count + 1;
    if v_pack.quantity < v_cups then raise exception 'insufficient packaging'; end if;
  end loop;
  if v_pack_count <> 2 then raise exception 'required cup and lid inventory is not configured'; end if;

  -- The existing per-product checkout handles FIFO, costs, and packaging.
  -- Any failed item rolls back every sale and inventory change in the order.
  for v_item in select value from jsonb_array_elements(v_requested_items)
  loop
    v_line_receipt := public.record_operator_sale(
      p_location_id,
      (v_item->>'recipe_id')::uuid,
      (v_item->>'quantity')::integer,
      p_payment_method,
      gen_random_uuid(),
      (v_item->>'expected_unit_price')::numeric
    );
    v_occurred_at := coalesce(v_occurred_at, (v_line_receipt->>'occurred_at')::timestamptz);
    v_total := v_total + (v_line_receipt->>'total')::numeric;
    v_sale_ids := array_append(v_sale_ids, (v_line_receipt->>'sale_id')::uuid);
    v_receipt_lines := v_receipt_lines || (v_line_receipt - array['request_id','occurred_at','payment_method']);
  end loop;

  v_order_id := gen_random_uuid();
  v_receipt := jsonb_build_object(
    'order_id', v_order_id, 'request_id', p_request_id, 'occurred_at', v_occurred_at,
    'payment_method', p_payment_method, 'quantity', v_cups, 'total', v_total, 'items', v_receipt_lines
  );
  insert into public.operator_order_requests (id, location_id, request_id, actor_id, items, payment_method, receipt)
  values (v_order_id, p_location_id, p_request_id, v_actor, v_canonical_items, p_payment_method::public.payment_method, v_receipt);

  -- Set the same checkout timestamp and common reference on all sale lines
  -- so both reporting periods and receipt history group the order together.
  update public.sales s
  set operator_order_id = v_order_id, occurred_at = v_occurred_at,
    external_id = format('kasir:receipt:%s:line:%s', v_order_id, line.position)
  from unnest(v_sale_ids) with ordinality as line(sale_id, position)
  where s.location_id = p_location_id and s.id = line.sale_id;
  return v_receipt;
end $$;

revoke all on function public.record_operator_order(uuid,jsonb,text,uuid) from public, anon;
grant execute on function public.record_operator_order(uuid,jsonb,text,uuid) to authenticated;
