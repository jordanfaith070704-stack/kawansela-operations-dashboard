-- Totals and an explicit denominator for one location's last seven completed dates.
create function public.get_kawan_coach_average(p_location_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog as $$
declare
  location_zone text;
  today_local date;
  first_day date;
  result jsonb;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select l.timezone into location_zone from public.locations l
    where l.id = p_location_id and l.is_active and l.archived_at is null;
  if not found then raise exception 'inactive location' using errcode = '42501'; end if;
  today_local := (statement_timestamp() at time zone location_zone)::date;
  first_day := today_local - 7;

  with sales_lines as (
    select s.product_recipe_id, (s.occurred_at at time zone location_zone)::date as sale_day,
      greatest(s.quantity - f.refunded,0) as cups,
      s.total * greatest(s.quantity - f.refunded,0) / s.quantity as revenue,
      case
        -- All products and their packaging returned to stock. Separate partial
        -- refunds can differ from the saved line cost by a rounding cent.
        when f.restored >= s.quantity then 0
        when s.cost_complete is true and s.cogs > 0 then greatest(s.cogs - f.restored_cost,0)
      end as cogs
    from public.sales s
    cross join lateral (
      select coalesce(sum(rr.quantity),0) as refunded,
        coalesce(sum(rr.quantity) filter (where rr.inventory_effect = 'restored'),0) as restored,
        coalesce(sum(rr.cogs) filter (where rr.inventory_effect = 'restored'),0) as restored_cost
      from public.refund_resolutions rr where rr.sale_id = s.id and rr.resolved_at <= statement_timestamp()
    ) f
    where s.location_id = p_location_id
      and s.occurred_at >= (first_day::timestamp at time zone location_zone)
      and s.occurred_at < (today_local::timestamp at time zone location_zone)
  ), operating_days as (
    select sale_day from sales_lines
    union
    select od.business_date from public.operator_days od
      where od.location_id = p_location_id and od.business_date >= first_day and od.business_date < today_local and od.opened_at <= statement_timestamp()
    union
    select dr.business_date from public.daily_reconciliations dr
      where dr.location_id = p_location_id and dr.business_date >= first_day and dr.business_date < today_local
        and dr.closed_at <= statement_timestamp() and dr.invalidated_at is null
  ), menu_totals as (
    select product_recipe_id as id,sum(cups) as cups from sales_lines group by product_recipe_id
  )
  select jsonb_build_object(
    'start',first_day,'end',today_local - 1,'days',(select count(*) from operating_days),
    'cups',coalesce(sum(s.cups),0),'revenue',coalesce(sum(s.revenue),0),
    'cogs',case when count(*) = count(s.cogs) then coalesce(sum(s.cogs),0) end,
    'menus',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'cups',m.cups)
      order by m.cups desc,m.id nulls last) from menu_totals m),'[]'::jsonb)
  ) into result from sales_lines s;
  return result;
end $$;
revoke all on function public.get_kawan_coach_average(uuid) from public, anon;
grant execute on function public.get_kawan_coach_average(uuid) to authenticated;
