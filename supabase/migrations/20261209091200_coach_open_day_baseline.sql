-- Compare the same local clock time across every observed operating day, including
-- a day explicitly opened with no sales. Aggregate sales once per historical date.
create or replace function public.get_kawan_coach_live(p_location_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  zone text;
  as_of timestamptz := statement_timestamp();
  local_now timestamp;
  result jsonb;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized' using errcode='42501';
  end if;
  select timezone into zone from public.locations
    where id=p_location_id and is_active and archived_at is null;
  if not found then raise exception 'inactive location' using errcode='42501'; end if;
  local_now := as_of at time zone zone;

  with sales as materialized (
    select s.product_recipe_id as recipe, s.occurred_at,
      s.occurred_at at time zone zone as local_time,
      greatest(s.quantity-f.refunded,0) as cups,
      s.total*greatest(s.quantity-f.refunded,0)/s.quantity as revenue
    from public.sales s cross join lateral (
      select coalesce(sum(r.quantity),0) as refunded
      from public.refund_resolutions r where r.sale_id=s.id
    ) f
    where s.location_id=p_location_id and s.occurred_at<=as_of
      and s.occurred_at >= ((local_now::date-7)::timestamp at time zone zone)
  ), historical_sales as (
    select s.local_time::date as day,coalesce(sum(s.cups) filter(where s.local_time::time<=local_now::time),0) as cups
    from sales s where s.local_time::date<local_now::date group by s.local_time::date
  ), operating_days as (
    select h.day from historical_sales h
    union
    select d.business_date from public.operator_days d where d.location_id=p_location_id
      and d.business_date>=local_now::date-7 and d.business_date<local_now::date and d.opened_at<=as_of
    union
    select d.business_date from public.daily_reconciliations d where d.location_id=p_location_id
      and d.business_date>=local_now::date-7 and d.business_date<local_now::date
      and d.closed_at<=as_of and d.invalidated_at is null
  ), baseline as (
    select count(*) as days,case when count(*)>=3 then round(avg(coalesce(h.cups,0)),1) end as cups
    from operating_days d left join historical_sales h on h.day=d.day
  ), today as (
    select recipe,sum(cups) as cups,sum(revenue) as revenue
    from sales where local_time::date=local_now::date group by recipe
  ), recent as (
    select recipe,sum(cups) as cups from sales
    where occurred_at>=as_of-interval '1 hour' group by recipe
  ), packaging as (
    select coalesce(max(floor(greatest(li.quantity,0))) filter(where i.sku='CUP-12OZ'),0) as cups,
      coalesce(max(floor(greatest(li.quantity,0))) filter(where i.sku='LID-12OZ'),0) as lids
    from public.location_inventory li join public.inventory_items i on i.id=li.item_id
    where li.location_id=p_location_id and i.sku in ('CUP-12OZ','LID-12OZ')
  ), drinks as (
    select coalesce(d.recipe_id,t.recipe) as id,coalesce(d.name,r.name,'Produk lain') as name,
      coalesce(d.batch_count,0) as batches,coalesce(d.ready_cups,0) as prepared,
      coalesce(t.cups,0) as sold,coalesce(h.cups,0) as recent
    from public.get_operator_drink_stock(p_location_id) d
    full join today t on t.recipe=d.recipe_id
    left join recent h on h.recipe is not distinct from coalesce(d.recipe_id,t.recipe)
    left join public.recipes r on r.id=t.recipe
    where d.recipe_id is not null or t.cups>0
  )
  select jsonb_build_object('asOf',as_of,'timezone',zone,'date',local_now::date,
    'sold',coalesce((select sum(cups) from today),0),'revenue',coalesce((select sum(revenue) from today),0),
    'recent',coalesce((select sum(cups) from recent),0),
    'baselineDays',b.days,'baselineCups',b.cups,'cups',p.cups,'lids',p.lids,
    'leaders',coalesce((select jsonb_agg(jsonb_build_object('name',coalesce(r.name,'Produk lain'),'sold',t.cups)
      order by r.name,t.recipe) from today t left join public.recipes r on r.id=t.recipe where t.cups>0
      and t.cups=(select max(cups) from today)),'[]'::jsonb),
    'drinks',coalesce((select jsonb_agg(jsonb_build_object('id',coalesce(id::text,'unmapped'),'name',name,'batches',batches,
      'prepared',prepared,'sold',sold,'recent',recent) order by name,id) from drinks),'[]'::jsonb)
  ) into result from baseline b cross join packaging p;
  return result;
end $$;
revoke all on function public.get_kawan_coach_live(uuid) from public,anon;
grant execute on function public.get_kawan_coach_live(uuid) to authenticated;
