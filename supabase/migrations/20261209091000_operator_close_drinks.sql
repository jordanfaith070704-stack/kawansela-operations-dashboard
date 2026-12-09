-- Physical counts at closing are observations, never inventory adjustments.
create table app.operator_drink_closes (
  location_id uuid not null references public.locations(id),
  business_date date not null,
  request_id uuid not null,
  actor_id uuid not null references auth.users(id),
  request jsonb not null,
  drinks jsonb not null,
  response jsonb,
  primary key (location_id,business_date),
  unique (location_id,request_id),
  foreign key (location_id,business_date) references public.daily_reconciliations(location_id,business_date)
    deferrable initially deferred
);
alter table app.operator_drink_closes enable row level security;
revoke all on app.operator_drink_closes from public,anon,authenticated;

create function app.operator_close_drinks(p_location_id uuid,p_start timestamptz,p_as_of timestamptz)
returns table(recipe_id uuid,name text,expected_cups integer)
language sql stable set search_path = pg_catalog as $$
  with batches as (
    select v.recipe_id, max(v.serving_ml) as serving_ml,
      coalesce(sum(b.remaining_ml) filter (where b.status = 'open' and b.use_by > p_as_of),0) as ready_ml,
      bool_or(b.produced_at >= p_start) as made_today
    from public.production_batches b join public.recipe_versions v on v.id = b.recipe_version_id
    where b.location_id = p_location_id and b.produced_at <= p_as_of
      and (b.produced_at >= p_start or (b.status = 'open' and b.remaining_ml > 0 and b.use_by > p_as_of))
    group by v.recipe_id
  ), sold as (
    select distinct s.product_recipe_id from public.sales s where s.location_id = p_location_id
      and s.occurred_at >= p_start and s.occurred_at <= p_as_of and s.product_recipe_id is not null
  )
  select r.id,r.name,coalesce(b.ready_ml / coalesce(v.serving_ml,b.serving_ml),0)::integer
  from public.recipes r left join batches b on b.recipe_id = r.id
  left join public.recipe_versions v on v.recipe_id = r.id and v.version = r.active_version
  left join sold s on s.product_recipe_id = r.id
  where b.ready_ml > 0 or b.made_today or s.product_recipe_id is not null;
$$;
revoke all on function app.operator_close_drinks(uuid,timestamptz,timestamptz) from public,anon,authenticated;

create function public.get_operator_close_plan(p_location_id uuid,p_business_date date default null)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog as $$
declare
  zone text;
  at_time timestamptz := statement_timestamp();
  local_today date;
  business_day date;
  day_start timestamptz;
  saved_drinks jsonb;
  drinks jsonb;
  payments jsonb;
  rec jsonb;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized' using errcode='42501';
  end if;
  select l.timezone into zone from public.locations l where l.id = p_location_id and l.is_active and l.archived_at is null;
  if not found then raise exception 'location is not active' using errcode='42501'; end if;
  local_today := (at_time at time zone zone)::date;
  business_day := coalesce(p_business_date,local_today);
  if business_day > local_today or not isfinite(business_day) then raise exception 'invalid close date'; end if;
  day_start := business_day::timestamp at time zone zone;

  select c.drinks into saved_drinks from app.operator_drink_closes c
    where c.location_id = p_location_id and c.business_date = business_day and c.response is not null;
  select to_jsonb(d) into rec from public.daily_reconciliations d
    where d.location_id = p_location_id and d.business_date = business_day;
  if saved_drinks is not null then
    drinks := saved_drinks;
  elsif business_day = local_today and rec->>'closed_at' is null then
    select jsonb_agg(jsonb_build_object('recipe_id',m.recipe_id,'name',m.name,'expected_cups',m.expected_cups,
      'actual_cups',null,'variance_cups',null) order by m.name,m.recipe_id)
      into drinks from app.operator_close_drinks(p_location_id,day_start,at_time) m;
  end if;
  select jsonb_build_object('cash',coalesce(sum(s.total) filter(where s.payment_method='cash'),0),
    'qris',coalesce(sum(s.total) filter(where s.payment_method in ('qris_static','qris_provider')),0),
    'other',coalesce(sum(s.total) filter(where s.payment_method not in ('cash','qris_static','qris_provider')),0),
    'otherCount',count(*) filter(where s.payment_method not in ('cash','qris_static','qris_provider')),
    'sales',count(*)) into payments from public.sales s where s.location_id = p_location_id
      and s.occurred_at >= day_start and s.occurred_at < ((business_day+1)::timestamp at time zone zone);
  return jsonb_build_object('business_date',business_day,'timezone',zone,'closed',rec->>'closed_at' is not null,
    'recorded',saved_drinks is not null,'drinks',coalesce(drinks,'[]'::jsonb),'payments',payments,'reconciliation',rec);
end $$;
revoke all on function public.get_operator_close_plan(uuid,date) from public,anon;
grant execute on function public.get_operator_close_plan(uuid,date) to authenticated;

-- The legacy close path keeps its original count check. The only alternative
-- is evidence written by the atomic drink-count RPC in the same transaction.
create or replace function public.require_stock_opname_before_close()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare zone text; day_start timestamptz; day_end timestamptz; last_count uuid;
begin
  if new.closed_at is null or (tg_op='UPDATE' and old.closed_at is not null) then return new; end if;
  if exists(select 1 from app.operator_drink_closes c where c.location_id = new.location_id
    and c.business_date = new.business_date and c.response is null and c.actor_id = new.closed_by
    and c.actor_id = auth.uid()) then return new; end if;

  select l.timezone into strict zone from public.locations l where l.id = new.location_id for update;
  day_start := new.business_date::timestamp at time zone zone;
  day_end := (new.business_date+1)::timestamp at time zone zone;
  select c.id into last_count from public.stock_counts c where c.location_id = new.location_id
    and c.counted_at >= day_start and c.counted_at < day_end order by c.counted_at desc,c.id desc limit 1;
  if last_count is null then raise exception 'stock opname wajib diselesaikan sebelum tutup hari'; end if;
  if new.business_date = (clock_timestamp() at time zone zone)::date then
    perform 1 from public.location_inventory li where li.location_id = new.location_id order by li.item_id for update;
    if not app.count_covers_shift(new.location_id,day_start,day_end,last_count) then raise exception 'stock changed after count'; end if;
  end if;
  return new;
end $$;

create function public.close_operator_drink_day(
  p_location_id uuid,p_business_date date,p_opening_cash numeric,p_actual_cash numeric,p_actual_qris numeric,
  p_other_cash_in numeric,p_cash_refund numeric,p_note text,p_drink_counts jsonb,p_request_id uuid
) returns public.daily_reconciliations language plpgsql security definer set search_path = pg_catalog as $$
declare
  actor uuid := auth.uid();
  zone text;
  at_time timestamptz;
  day_start timestamptz;
  canonical jsonb;
  expected jsonb;
  snapshot jsonb;
  request jsonb;
  has_duplicates boolean;
  prior app.operator_drink_closes%rowtype;
  closed_row public.daily_reconciliations%rowtype;
begin
  if actor is null or not app.is_location_member(p_location_id) then raise exception 'not authorized' using errcode='42501'; end if;
  if p_actual_cash is null or p_actual_qris is null then raise exception 'actual cash and QRIS counts are required'; end if;
  if p_request_id is null or p_business_date is null or jsonb_typeof(p_drink_counts) is distinct from 'array'
    then raise exception 'invalid drink count'; end if;
  if exists(select 1 from jsonb_array_elements(p_drink_counts) e
    where jsonb_typeof(e->'recipe_id') is distinct from 'string'
      or jsonb_typeof(e->'expected_cups') is distinct from 'number'
      or jsonb_typeof(e->'actual_cups') is distinct from 'number'
      or (e->>'expected_cups') !~ '^[0-9]{1,10}$' or (e->>'actual_cups') !~ '^[0-9]{1,10}$') then
    raise exception 'invalid drink count';
  end if;
  begin
    select coalesce(jsonb_agg(to_jsonb(x) order by x.recipe_id),'[]'::jsonb),count(*) <> count(distinct x.recipe_id)
      into canonical,has_duplicates from jsonb_to_recordset(p_drink_counts) x(recipe_id uuid,expected_cups integer,actual_cups integer);
  exception when invalid_text_representation or numeric_value_out_of_range then raise exception 'invalid drink count'; end;
  if has_duplicates then raise exception 'invalid drink count'; end if;
  request := jsonb_build_array(p_business_date,p_opening_cash,p_actual_cash,p_actual_qris,p_other_cash_in,p_cash_refund,p_note,canonical);

  -- Cashier checkout, cash recording, and competing closes all lock the location.
  select l.timezone into zone from public.locations l
    where l.id = p_location_id and l.is_active and l.archived_at is null for update;
  if not found then raise exception 'location is not active' using errcode='42501'; end if;
  select * into prior from app.operator_drink_closes c where c.location_id=p_location_id and c.request_id=p_request_id;
  if found then
    if prior.actor_id <> actor or prior.request is distinct from request then raise exception 'close request already used'; end if;
    select * into closed_row from jsonb_populate_record(null::public.daily_reconciliations,prior.response);
    return closed_row;
  end if;
  at_time := clock_timestamp();
  if p_business_date <> (at_time at time zone zone)::date then raise exception 'close day changed'; end if;
  day_start := p_business_date::timestamp at time zone zone;
  if exists(select 1 from public.daily_reconciliations d where d.location_id=p_location_id
    and d.business_date=p_business_date and d.closed_at is not null) then raise exception 'this business date is already closed'; end if;
  if not exists(select 1 from public.operator_days d where d.location_id=p_location_id and d.business_date=p_business_date) then
    raise exception 'record opening cash before closing';
  end if;
  if exists(select 1 from public.sales s where s.location_id=p_location_id and s.occurred_at>=day_start
    and s.occurred_at<((p_business_date+1)::timestamp at time zone zone)
    and s.payment_method not in ('cash','qris_static','qris_provider')) then raise exception 'unresolved payment method'; end if;

  -- Stock edits can lock a batch before touching its location. Ask for a fresh
  -- count on contention instead of holding the location lock while waiting.
  begin
    perform 1 from public.production_batches b where b.location_id=p_location_id and b.use_by>at_time
      and b.status in ('open','consumed') order by b.id for share of b nowait;
  exception when lock_not_available then raise exception 'drink stock changed'; end;
  select coalesce(jsonb_agg(jsonb_build_object('recipe_id',m.recipe_id,'expected_cups',m.expected_cups)
    order by m.recipe_id),'[]'::jsonb),coalesce(jsonb_agg(jsonb_build_object('recipe_id',m.recipe_id,'name',m.name,
    'expected_cups',m.expected_cups,'actual_cups',x.actual_cups,'variance_cups',x.actual_cups-m.expected_cups)
    order by m.name,m.recipe_id),'[]'::jsonb) into expected,snapshot
  from app.operator_close_drinks(p_location_id,day_start,at_time) m
  left join jsonb_to_recordset(canonical) x(recipe_id uuid,expected_cups integer,actual_cups integer) using(recipe_id);
  if expected is distinct from (select coalesce(jsonb_agg(e-'actual_cups' order by (e->>'recipe_id')::uuid),'[]'::jsonb)
    from jsonb_array_elements(canonical) e) then raise exception 'drink stock changed'; end if;

  insert into app.operator_drink_closes(location_id,business_date,request_id,actor_id,request,drinks)
    values(p_location_id,p_business_date,p_request_id,actor,request,snapshot);
  closed_row := public.close_daily_reconciliation(p_location_id,p_business_date,p_opening_cash,p_actual_cash,p_actual_qris,
    p_other_cash_in,p_cash_refund,p_note);
  if (closed_row.cash_variance<>0 or closed_row.qris_variance<>0) and nullif(btrim(p_note),'') is null then
    raise exception 'explain cash or QRIS difference';
  end if;
  update app.operator_drink_closes c set response=to_jsonb(closed_row)
    where c.location_id=p_location_id and c.business_date=p_business_date;
  return closed_row;
end $$;
revoke all on function public.close_operator_drink_day(uuid,date,numeric,numeric,numeric,numeric,numeric,text,jsonb,uuid) from public,anon;
grant execute on function public.close_operator_drink_day(uuid,date,numeric,numeric,numeric,numeric,numeric,text,jsonb,uuid) to authenticated;
