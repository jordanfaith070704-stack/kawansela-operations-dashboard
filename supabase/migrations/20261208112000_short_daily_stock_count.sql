-- The daily checklist follows real inventory movements, including supplies received,
-- ingredients used for production, and packaging. A full physical count remains available.
alter table public.stock_counts add column if not exists operator_request_id uuid,
  add column if not exists operator_request jsonb;
create unique index if not exists stock_counts_operator_request_idx
  on public.stock_counts(location_id, operator_request_id) where operator_request_id is not null;
alter table public.stock_count_lines add column if not exists inventory_updated_at timestamptz;

create or replace function app.operator_count_items(p_location_id uuid, p_start timestamptz, p_end timestamptz)
returns table (id uuid, name text, unit text, stock_unit text, quantity numeric, updated_at timestamptz, daily boolean)
language sql stable set search_path = pg_catalog as $$
  select i.id, i.name, i.unit, i.operator_stock_unit, li.quantity, li.updated_at,
    (i.category = 'packaging' and i.sku in ('CUP-12OZ','LID-12OZ')) or exists (
      select 1 from public.inventory_movements m where m.location_id = p_location_id and m.item_id = i.id
        and m.created_at >= p_start and m.created_at < p_end and m.quantity <> 0 and m.source_type <> 'stock_opname'
    )
  from public.location_inventory li join public.inventory_items i on i.id = li.item_id
  where li.location_id = p_location_id and i.operator_stock_tracked
$$;
revoke all on function app.operator_count_items(uuid,timestamptz,timestamptz) from public, anon, authenticated;

create or replace function app.count_covers_shift(p_location_id uuid, p_start timestamptz, p_end timestamptz, p_count_id uuid)
returns boolean language sql stable set search_path = pg_catalog as $$
  select p_count_id is not null and not exists (
    select 1 from app.operator_count_items(p_location_id,p_start,p_end) i
    where i.daily and not exists (
      select 1 from public.stock_count_lines line join public.stock_counts c on c.id = line.stock_count_id
      where line.stock_count_id = p_count_id and line.item_id = i.id and line.physical_quantity = i.quantity
        and (line.inventory_updated_at = i.updated_at or (line.inventory_updated_at is null and i.updated_at <= c.counted_at))
    )
  )
$$;
revoke all on function app.count_covers_shift(uuid,timestamptz,timestamptz,uuid) from public, anon, authenticated;

create or replace function public.get_operator_count_plan(p_location_id uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog as $$
declare
  zone text; business_day date; day_start timestamptz; day_end timestamptz; last_count uuid;
  items jsonb; count_lines jsonb; payments jsonb; reconciliation jsonb;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then raise exception 'not authorized'; end if;
  select l.timezone into strict zone from public.locations l where l.id = p_location_id and l.is_active and l.archived_at is null;
  business_day := (statement_timestamp() at time zone zone)::date;
  day_start := business_day::timestamp at time zone zone;
  day_end := (business_day + 1)::timestamp at time zone zone;
  select c.id into last_count from public.stock_counts c where c.location_id = p_location_id
    and c.counted_at >= day_start and c.counted_at < day_end order by c.counted_at desc, c.id desc limit 1;
  select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'unit',i.unit,'operatorStockUnit',i.stock_unit,
    'systemQuantity',i.quantity,'updatedAt',i.updated_at,'daily',i.daily) order by i.name,i.id),'[]'::jsonb)
    into items from app.operator_count_items(p_location_id,day_start,day_end) i;
  select coalesce(jsonb_agg(jsonb_build_object('system_quantity',cl.system_quantity,'physical_quantity',cl.physical_quantity,
    'inventory_items',jsonb_build_object('name',i.name,'unit',i.unit,'operator_stock_unit',i.operator_stock_unit)) order by i.name,i.id),'[]'::jsonb)
    into count_lines from public.stock_count_lines cl join public.inventory_items i on i.id = cl.item_id
    where cl.stock_count_id = last_count and i.operator_stock_tracked;
  select jsonb_build_object('cash',coalesce(sum(s.total) filter(where s.payment_method = 'cash'),0),
    'qris',coalesce(sum(s.total) filter(where s.payment_method in ('qris_static','qris_provider')),0),
    'other',coalesce(sum(s.total) filter(where s.payment_method not in ('cash','qris_static','qris_provider')),0),
    'otherCount',count(*) filter(where s.payment_method not in ('cash','qris_static','qris_provider')), 'sales',count(*))
    into payments from public.sales s where s.location_id = p_location_id and s.occurred_at >= day_start and s.occurred_at < day_end;
  select to_jsonb(r) into reconciliation from public.daily_reconciliations r where r.location_id = p_location_id and r.business_date = business_day;
  return jsonb_build_object('business_date',business_day,'timezone',zone,'items',items,
    'count_current',app.count_covers_shift(p_location_id,day_start,day_end,last_count),'has_count',last_count is not null,
    'last_count_lines',count_lines,'payments',payments,'reconciliation',reconciliation);
end $$;
revoke all on function public.get_operator_count_plan(uuid) from public, anon;
grant execute on function public.get_operator_count_plan(uuid) to authenticated;

create or replace function public.record_operator_stock_count(p_location_id uuid, p_business_date date, p_mode text,
  p_lines jsonb, p_request_id uuid, p_note text default null)
returns uuid language plpgsql security definer set search_path = pg_catalog as $$
declare
  zone text; day_start timestamptz; day_end timestamptz; stock_count uuid; prior public.stock_counts%rowtype;
  lines jsonb; request jsonb; needed integer; counted_at timestamptz;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then raise exception 'not authorized'; end if;
  if p_request_id is null or p_business_date is null or p_mode is null or p_mode not in ('daily','full')
    or jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'invalid stock count'; end if;
  select l.timezone into strict zone from public.locations l where l.id = p_location_id and l.is_active and l.archived_at is null for update;
  request := jsonb_build_array(p_business_date,p_mode,p_lines,p_note);
  select * into prior from public.stock_counts c where c.location_id = p_location_id and c.operator_request_id = p_request_id;
  if found then
    if prior.created_by <> auth.uid() or prior.operator_request is distinct from request then raise exception 'different stock count request'; end if;
    return prior.id;
  end if;
  if p_business_date <> (clock_timestamp() at time zone zone)::date then raise exception 'stock count day changed'; end if;
  if exists(select 1 from public.daily_reconciliations r where r.location_id = p_location_id and r.business_date = p_business_date and r.closed_at is not null) then
    raise exception 'stock count day closed';
  end if;
  day_start := p_business_date::timestamp at time zone zone;
  day_end := (p_business_date + 1)::timestamp at time zone zone;
  -- Match the existing cart-then-inventory lock order. All rows are locked so
  -- a previously unused item cannot move into the daily set during validation.
  perform 1 from public.location_inventory li where li.location_id = p_location_id order by li.item_id for update;
  counted_at := clock_timestamp();
  if counted_at >= day_end then raise exception 'stock count day changed'; end if;
  select count(*) into needed from app.operator_count_items(p_location_id,day_start,day_end) i where p_mode = 'full' or i.daily;
  if jsonb_array_length(p_lines) <> needed or exists (
    select 1 from app.operator_count_items(p_location_id,day_start,day_end) i
    where (p_mode = 'full' or i.daily) and not exists (
      select 1 from jsonb_to_recordset(p_lines) f(item_id uuid,expected_quantity numeric,expected_updated_at timestamptz)
      where f.item_id = i.id and f.expected_quantity = i.quantity and f.expected_updated_at = i.updated_at)
  ) then raise exception 'stock changed during count'; end if;
  if exists(select 1 from jsonb_to_recordset(p_lines) f(item_id uuid,physical_quantity numeric)
    join public.inventory_items i on i.id = f.item_id where f.physical_quantity is null or f.physical_quantity < 0
      or f.physical_quantity > 99999999999.999 or f.physical_quantity <> round(f.physical_quantity,3)
      or (lower(trim(i.unit)) in ('pcs','pc','buah','unit','lembar','cup','lid','botol') and f.physical_quantity <> trunc(f.physical_quantity))) then
    raise exception 'invalid physical stock quantity';
  end if;
  if needed = 0 then
    insert into public.stock_counts(location_id,mode,counted_at,created_by) values(p_location_id,p_mode,counted_at,auth.uid()) returning id into stock_count;
  else
    -- The original writer preserves existing ledger entries and physical-vs-system history.
    select jsonb_agg(value order by value->>'item_id') into lines from jsonb_array_elements(p_lines);
    stock_count := public.record_stock_opname(p_location_id,p_mode,lines,counted_at,p_note);
  end if;
  update public.stock_count_lines cl set inventory_updated_at = li.updated_at from public.location_inventory li
    where cl.stock_count_id = stock_count and li.location_id = p_location_id and li.item_id = cl.item_id;
  update public.stock_counts set operator_request_id = p_request_id, operator_request = request where id = stock_count;
  return stock_count;
end $$;
revoke all on function public.record_operator_stock_count(uuid,date,text,jsonb,uuid,text) from public, anon;
grant execute on function public.record_operator_stock_count(uuid,date,text,jsonb,uuid,text) to authenticated;

create or replace function public.require_stock_opname_before_close()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare zone text; day_start timestamptz; day_end timestamptz; last_count uuid;
begin
  if new.closed_at is null or (tg_op = 'UPDATE' and old.closed_at is not null) then return new; end if;
  select l.timezone into strict zone from public.locations l where l.id = new.location_id for update;
  day_start := new.business_date::timestamp at time zone zone;
  day_end := (new.business_date+1)::timestamp at time zone zone;
  select c.id into last_count from public.stock_counts c where c.location_id = new.location_id
    and c.counted_at >= day_start and c.counted_at < day_end order by c.counted_at desc, c.id desc limit 1;
  if last_count is null then raise exception 'stock opname wajib diselesaikan sebelum tutup hari'; end if;
  -- Historical closes retain their same-day evidence, independent of today's balances.
  if new.business_date = (clock_timestamp() at time zone zone)::date then
    perform 1 from public.location_inventory li where li.location_id = new.location_id order by li.item_id for update;
    if not app.count_covers_shift(new.location_id,day_start,day_end,last_count) then raise exception 'stock changed after count'; end if;
  end if;
  return new;
end $$;
revoke all on function public.require_stock_opname_before_close() from public, anon, authenticated;
