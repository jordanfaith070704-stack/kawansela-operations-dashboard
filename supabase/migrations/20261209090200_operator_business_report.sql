-- Measure seven completed local dates so a half-finished trading day never
-- gets compared with a full day. Stock and replacement HPP are current.
create function public.get_operator_business_report(p_location_id uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog as $$
declare
  zone text;
  today_local date;
  start_ts timestamptz;
  previous_ts timestamptz;
  end_ts timestamptz;
  result jsonb;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select l.timezone into zone from public.locations l
    where l.id = p_location_id and l.is_active and l.archived_at is null;
  if not found then raise exception 'inactive location' using errcode = '42501'; end if;
  today_local := (statement_timestamp() at time zone zone)::date;
  start_ts := (today_local - 7)::timestamp at time zone zone;
  previous_ts := (today_local - 14)::timestamp at time zone zone;
  end_ts := today_local::timestamp at time zone zone;

  with sales_lines as (
    select s.product_recipe_id, s.occurred_at >= start_ts as recent,
      (s.occurred_at at time zone zone)::date as business_date,
      greatest(s.quantity - r.returned, 0) as cups,
      s.total * greatest(s.quantity - r.returned, 0) / s.quantity as revenue,
      s.total as original_revenue, greatest(0, s.cogs - r.restored_cost) as cogs,
      s.cost_complete is true and s.cogs > 0 as complete, r.returned > 0 as refunded
    from public.sales s
    cross join lateral (
      select coalesce(sum(rr.quantity),0) as returned,
        coalesce(sum(rr.cogs) filter (where rr.inventory_effect = 'restored'),0) as restored_cost
      from public.refund_resolutions rr where rr.sale_id = s.id
    ) r
    where s.location_id = p_location_id and s.occurred_at >= previous_ts and s.occurred_at < end_ts
  ), daily as (
    select recent, business_date, sum(original_revenue) as original_revenue, sum(revenue) as revenue,
      sum(cups) as cups, sum(cogs) as cogs, bool_and(complete) as complete, bool_or(refunded) as refunded
    from sales_lines group by recent, business_date
  ), totals as (
    select count(*) filter (where recent) as days, count(*) filter (where not recent) as previous_days,
      count(*) filter (where recent and dr.closed_at is not null and dr.invalidated_at is null
        and dr.actual_cash is not null and dr.actual_qris is not null and dr.cash_variance = 0
        and dr.qris_variance = 0 and dr.sales_total = d.original_revenue) as closed_sales_days,
      coalesce(sum(d.cups) filter (where recent),0) as cups,
      coalesce(sum(d.revenue) filter (where recent),0) as revenue,
      coalesce(sum(d.cogs) filter (where recent),0) as cogs,
      coalesce(bool_and(d.complete) filter (where recent),false) as complete,
      coalesce(bool_or(d.refunded) filter (where recent),false) as refunded
    from daily d left join public.daily_reconciliations dr
      on dr.location_id = p_location_id and dr.business_date = d.business_date
  ), items as (
    select i.id, i.name, i.sku, i.unit, i.operator_stock_unit, i.operator_stock_tracked,
      app.effective_item_cost(p_location_id,i.id,i.standard_unit_cost) as cost,
      coalesce(li.quantity,0) as on_hand, coalesce(li.lead_days,1) as lead_days,
      coalesce(li.safety_stock,0) as safety_stock
    from public.inventory_items i left join public.location_inventory li
      on li.item_id = i.id and li.location_id = p_location_id
  ), packaging as (
    select case when count(*) = 2 and bool_and(cost > 0 and cost is not null) then sum(cost) end as cost,
      case when count(*) = 2 then min(on_hand) else 0 end as on_hand
    from items where sku in ('CUP-12OZ','LID-12OZ')
  ), menu_sales as (
    select product_recipe_id, coalesce(sum(cups) filter (where recent),0) as cups,
      coalesce(sum(cups) filter (where not recent),0) as previous_cups,
      count(distinct business_date) filter (where cups > 0 and recent) as days,
      count(distinct business_date) filter (where cups > 0 and not recent) as previous_days
    from sales_lines group by product_recipe_id
  ), menu_stock as (
    select c.id,c.name,c.selling_price as price,rv.id as version_id, rv.batch_ml,rv.serving_ml,
      rv.carry_days,ds.ready_cups,coalesce(ms.cups,0) as cups,coalesce(ms.previous_cups,0) as previous_cups,
      coalesce(ms.days,0) as days,coalesce(ms.previous_days,0) as previous_days,
      case when mix.complete then round(mix.batch_cost * rv.serving_ml / rv.batch_ml + p.cost,2) end as hpp,
      mix.can_prepare and p.on_hand > 0 as can_prepare
    from public.get_operator_menu_catalog(p_location_id) c
    join public.get_operator_drink_stock(p_location_id) ds on ds.recipe_id = c.id
    join public.recipe_versions rv on rv.id = ds.recipe_version_id
    left join menu_sales ms on ms.product_recipe_id = c.id
    cross join packaging p
    cross join lateral (
      select count(*) filter (where i.operator_stock_tracked) > 0
          and bool_and(not i.operator_stock_tracked or (i.cost is not null and i.cost > 0)) as complete,
        sum(l.quantity * i.cost) filter (where i.operator_stock_tracked) as batch_cost,
        bool_and(not i.operator_stock_tracked or i.on_hand >= l.quantity) as can_prepare
      from public.recipe_version_lines l join items i on i.id = l.item_id where l.recipe_version_id = rv.id
    ) mix
  ), menus as (
    select m.*, case
      when t.days < 3 or t.previous_days < 3 or abs(t.days - t.previous_days) > 1
        or m.previous_days < 2 or (m.cups > 0 and m.days < 2) then 'unknown'
      when m.cups - m.previous_cups >= greatest(2,m.previous_cups * 0.20) then 'up'
      when m.previous_cups - m.cups >= greatest(2,m.previous_cups * 0.20) then 'down'
      else 'steady' end as trend
    from menu_stock m cross join totals t
  ), usage as (
    select im.item_id,-sum(im.quantity) as weekly_use
    from public.inventory_movements im where im.location_id = p_location_id
      and im.created_at >= start_ts and im.created_at < end_ts
      and (im.movement_type in ('sale_packaging','production_use') or im.source_type = 'sale_refund')
    group by im.item_id
  ), recipe_shortages as (
    -- A sold menu can run out before a replacement batch has been made within
    -- this window. Consider its recipe only when ready portions are also low.
    select l.item_id,sum(m.cups * rv.serving_ml::numeric / rv.batch_ml * l.quantity) as weekly_need
    from menus m join public.recipe_versions rv on rv.id = m.version_id
    join public.recipe_version_lines l on l.recipe_version_id = rv.id
    join items i on i.id = l.item_id and i.operator_stock_tracked
    where m.days >= 2 and m.ready_cups < ceil(m.cups / 7.0) and i.on_hand < l.quantity
    group by l.item_id
  ), supplies as (
    select i.*, greatest(coalesce(u.weekly_use,0),coalesce(r.weekly_need,0),
      case when i.sku in ('CUP-12OZ','LID-12OZ') then t.cups else 0 end) / 7.0 as daily_use,
      case when i.operator_stock_unit = 'L' and lower(trim(i.unit)) = 'ml' then 1000 else 1 end as scale
    from items i cross join totals t left join usage u on u.item_id = i.id
    left join recipe_shortages r on r.item_id = i.id
    where i.operator_stock_tracked and t.days >= 3
  ), stock_alerts as (
    select 'restock'::text as kind,s.id,s.name,s.on_hand / s.scale as quantity,
      case when s.scale = 1000 then 'L' else s.unit end as unit,
      s.on_hand / s.daily_use as days_cover,s.daily_use / s.scale as daily_use,1 as priority
    from supplies s where s.daily_use > 0 and
      s.on_hand <= s.daily_use * greatest(1,s.lead_days) + s.safety_stock
    union all
    select 'produce',m.id,m.name,m.ready_cups,'gelas',m.ready_cups / nullif(m.cups/7.0,0),
      m.cups/7.0,2 from menus m cross join totals t
    where t.days >= 3 and m.days >= 2 and m.can_prepare and m.price > m.hpp
      and m.ready_cups < ceil(m.cups/7.0)
      and m.cups/7.0 * m.carry_days - m.ready_cups >= m.batch_ml::numeric / m.serving_ml
    union all
    select 'reduce',m.id,m.name,m.ready_cups,'gelas',m.ready_cups / nullif(m.cups/7.0,0),
      m.cups/7.0,3 from menus m where m.trend = 'down'
      and m.ready_cups > 0 and m.ready_cups > m.cups/7.0 * greatest(1,m.carry_days)
  ), money as (
    select coalesce((select sum(e.amount) from public.operator_cash_movements e where e.location_id = p_location_id
        and e.business_date >= today_local - 7 and e.business_date < today_local and e.kind = 'expense'),0) as expenses,
      coalesce((select sum(d.cash_refund) from public.daily_reconciliations d where d.location_id = p_location_id
        and d.business_date >= today_local - 7 and d.business_date < today_local),0) as refunds,
      coalesce((select sum(w.cogs) from public.batch_waste_events w where w.location_id = p_location_id
        and w.occurred_at >= start_ts and w.occurred_at < end_ts),0) as waste
  )
  select jsonb_build_object(
    'start',today_local - 7,'end',today_local - 1,'previousStart',today_local - 14,'previousEnd',today_local - 8,
    'daysWithSales',t.days,'previousDaysWithSales',t.previous_days,'closedSalesDays',t.closed_sales_days,
    'cups',t.cups,'revenue',round(t.revenue,2),'recordedCogs',round(t.cogs,2),'completeCosts',t.complete,
    'grossProfit',case when t.complete then round(t.revenue - t.cogs,2) end,
    'cashExpenses',f.expenses,'refunds',f.refunds,'wasteCost',f.waste,
    -- All cash outflows are a conservative veto, not a second deduction in
    -- gross profit. They may include purchases already reflected in HPP.
    'canReviewProfit',t.complete and t.days >= 3 and t.closed_sales_days = t.days and t.cups > 0
      and t.revenue - t.cogs > f.expenses + f.waste and f.refunds = 0 and not t.refunded
      and not exists (select 1 from stock_alerts a where a.kind in ('restock','produce'))
      and not exists (select 1 from menu_sales ms left join menus m on m.id = ms.product_recipe_id
        where ms.cups > 0 and (m.hpp is null or m.price <= m.hpp)),
    'menus',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'price',m.price,
      'hpp',m.hpp,'margin',m.price - m.hpp,'cups',m.cups,'previousCups',m.previous_cups,
      'readyCups',m.ready_cups,'trend',m.trend) order by m.cups desc,m.name,m.id) from menus m),'[]'::jsonb),
    'actions',coalesce((select jsonb_agg(jsonb_build_object('kind',a.kind,'name',a.name,'quantity',round(a.quantity,3),
      'unit',a.unit,'daysCover',round(a.days_cover,1),'dailyUse',round(a.daily_use,3))
      order by a.priority,a.days_cover nulls last,a.daily_use desc,a.name,a.id)
      from (select * from stock_alerts order by priority,days_cover nulls last,daily_use desc,name,id limit 3) a),'[]'::jsonb)
  ) into result from totals t cross join money f;
  return result;
end $$;
revoke all on function public.get_operator_business_report(uuid) from public,anon;
grant execute on function public.get_operator_business_report(uuid) to authenticated;
