-- A local day, its preceding two seven-day windows, and their clock-hour totals.
create function public.get_kawan_coach_trends(p_location_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog as $$
declare
  as_of timestamptz := statement_timestamp();
  location_zone text;
  local_day date;
  result jsonb;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select l.timezone into location_zone from public.locations l
    where l.id = p_location_id and l.is_active and l.archived_at is null;
  if not found then raise exception 'inactive location' using errcode = '42501'; end if;
  local_day := (as_of at time zone location_zone)::date;

  with sales as (
    select (s.occurred_at at time zone location_zone)::date as day,
      extract(hour from s.occurred_at at time zone location_zone)::integer as hour,
      s.product_recipe_id as recipe_id,greatest(s.quantity - f.refunded,0) as cups
    from public.sales s cross join lateral (
      select coalesce(sum(rr.quantity),0) as refunded
      from public.refund_resolutions rr where rr.sale_id = s.id and rr.resolved_at <= as_of
    ) f
    where s.location_id = p_location_id and s.occurred_at <= as_of
      and s.occurred_at >= ((local_day - 14)::timestamp at time zone location_zone)
  ), operating_days as (
    select s.day from sales s
    union
    select od.business_date from public.operator_days od
      where od.location_id = p_location_id and od.business_date between local_day - 14 and local_day
        and od.opened_at <= as_of
    union
    select dr.business_date from public.daily_reconciliations dr
      where dr.location_id = p_location_id and dr.business_date between local_day - 14 and local_day
        and dr.closed_at <= as_of and dr.invalidated_at is null
  ), menu_sales as (
    select day,recipe_id,sum(cups) as cups from sales group by day,recipe_id
  ), daily as (
    select ms.day,sum(ms.cups) as cups,
      jsonb_agg(jsonb_build_object('id',ms.recipe_id,'name',coalesce(r.name,'Produk lain'),'cups',ms.cups)
        order by ms.cups desc,r.name,ms.recipe_id nulls last) as menus
    from menu_sales ms left join public.recipes r on r.id = ms.recipe_id group by ms.day
  ), hourly as (
    select s.hour,sum(s.cups) filter (where s.day = local_day) as today,
      sum(s.cups) filter (where s.day >= local_day - 7 and s.day < local_day) as current_week,
      sum(s.cups) filter (where s.day < local_day - 7) as previous_week
    from sales s group by s.hour
  )
  select jsonb_build_object(
    'asOf',as_of,'timezone',location_zone,'today',local_day,
    'start',local_day - 7,'end',local_day - 1,'previousStart',local_day - 14,'previousEnd',local_day - 8,
    'days',(
      select jsonb_agg(jsonb_build_object('date',calendar.day,'open',od.day is not null,
        'cups',coalesce(d.cups,0),'menus',coalesce(d.menus,'[]'::jsonb)) order by calendar.day)
      from (select local_day - 14 + n as day from generate_series(0,14) n) calendar
      left join operating_days od on od.day = calendar.day left join daily d on d.day = calendar.day
    ),
    'hours',(
      select jsonb_agg(jsonb_build_object('hour',h,'today',coalesce(a.today,0),
        'current',coalesce(a.current_week,0),'previous',coalesce(a.previous_week,0)) order by h)
      from generate_series(0,23) h left join hourly a on a.hour = h
    )
  ) into result;
  return result;
end $$;
revoke all on function public.get_kawan_coach_trends(uuid) from public, anon;
grant execute on function public.get_kawan_coach_trends(uuid) to authenticated;
