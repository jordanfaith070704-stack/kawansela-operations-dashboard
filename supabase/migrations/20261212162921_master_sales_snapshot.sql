-- One snapshot for the Master charts. Only aggregates leave Postgres.
-- The network follows the same WIB clock as Laporan & Audit. A single
-- location uses its own business clock, including for period comparisons.
create function public.get_master_sales_snapshot(p_period text, p_location_id uuid default null, p_until date default null)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog as $$
declare
  tz text := 'Asia/Jakarta';
  as_of timestamptz := statement_timestamp();
  local_now timestamp;
  last_day date;
  first_day date;
  prev_day date;
  prev_end timestamptz;
  start_at timestamptz;
  result jsonb;
begin
  if auth.uid() is null or not app.is_master() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_period is null or p_period not in ('day','week','month') then
    raise exception 'invalid period' using errcode = '22023';
  end if;
  if p_location_id is not null then
    select l.timezone into tz from public.locations l
      where l.id = p_location_id and l.archived_at is null;
    if not found then raise exception 'unknown location' using errcode = '22023'; end if;
  end if;
  local_now := as_of at time zone tz;
  if p_until is not null and (not isfinite(p_until) or p_until > local_now::date or p_until < date '2000-01-01') then
    raise exception 'invalid date' using errcode = '22023';
  end if;
  last_day := coalesce(p_until,local_now::date);
  first_day := case p_period when 'month' then date_trunc('month', last_day::timestamp)::date
    when 'week' then last_day - 6 else last_day end;
  prev_day := case p_period when 'month' then (first_day - interval '1 month')::date
    when 'week' then first_day - 7 else first_day - 1 end;
  start_at := first_day::timestamp at time zone tz;
  prev_end := least(start_at, (prev_day + (least(local_now,(last_day+1)::timestamp) - first_day::timestamp)) at time zone tz);

  with scope as materialized (
    select l.id,l.code,l.name from public.locations l where l.archived_at is null and
      case when p_location_id is not null then l.id = p_location_id
           else l.is_active and l.code <> 'DEMO-001' end
  ), lines as materialized (
    select s.location_id, s.occurred_at >= start_at as current_period,
      s.occurred_at at time zone tz as sold, s.product_recipe_id,
      coalesce(s.operator_order_id::text,substring(s.external_id from '^(.+):line:'),s.external_id,s.id::text) as receipt,
      greatest(s.quantity - f.qty,0) as cups,
      s.total * greatest(s.quantity - f.qty,0) / s.quantity as revenue,
      s.total as gross, s.payment_method
    from scope l join public.sales s on s.location_id=l.id
    cross join lateral (
      select coalesce(sum(rr.quantity),0) as qty
      from public.refund_resolutions rr where rr.sale_id=s.id
    ) f
    where s.occurred_at >= (prev_day::timestamp at time zone tz)
      and s.occurred_at <= as_of and s.occurred_at < ((last_day+1)::timestamp at time zone tz)
      and (s.occurred_at >= start_at or s.occurred_at < prev_end)
  ), live as materialized (
    select * from lines where current_period and cups>0
  ), points as (
    select case when p_period='day' then extract(hour from sold)::int
      else sold::date-first_day end as slot, sum(cups) as cups, sum(revenue) as revenue
    from live group by 1
  ), periods as (
    select extract(hour from sold)::int as hour, sum(cups) as cups, sum(revenue) as revenue
    from live group by 1
  ), products as (
    select coalesce(r.name,'Produk') as name,sum(t.cups) as cups,sum(t.revenue) as revenue
    from live t left join public.recipes r on r.id=t.product_recipe_id group by 1
  ), sites as (
    select l.id,l.name,l.code,coalesce(sum(t.cups),0) as cups,coalesce(sum(t.revenue),0) as revenue
    from scope l left join live t on t.location_id=l.id group by l.id,l.name,l.code
  )
  select jsonb_build_object(
    'asOf',as_of,'timezone',tz,'period',p_period,'location',p_location_id,
    'start',first_day,'end',last_day,'today',local_now::date,
    'previousRevenue',coalesce((select sum(revenue) from lines where not current_period),0),
    'refunds',coalesce((select sum(gross-revenue) from lines where current_period),0),
    'receipts',count(distinct (location_id,receipt)),
    'cash',coalesce(sum(revenue) filter(where payment_method='cash'),0),
    'qris',coalesce(sum(revenue) filter(where payment_method in ('qris_static','qris_provider')),0),
    'points',coalesce((select jsonb_agg(p order by slot) from points p),'[]'::jsonb),
    'hours',coalesce((select jsonb_agg(h order by cups desc, hour) from periods h),'[]'::jsonb),
    'menus',coalesce((select jsonb_agg(m order by cups desc,revenue desc,name) from products m),'[]'::jsonb),
    'sites',coalesce((select jsonb_agg(s order by revenue desc,cups desc,code) from sites s),'[]'::jsonb)
  ) into result from live;
  return result;
end $$;
revoke all on function public.get_master_sales_snapshot(text,uuid,date) from public,anon;
grant execute on function public.get_master_sales_snapshot(text,uuid,date) to authenticated;
