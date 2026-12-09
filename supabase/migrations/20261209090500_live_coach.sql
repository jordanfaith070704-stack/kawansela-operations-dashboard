-- Read one location-local snapshot. All figures are based on committed sales and stock.
create function public.get_kawan_coach_live(p_location_id uuid)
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
  ), operating_days as (
    select local_time::date as day from sales where local_time::date<local_now::date
    union
    select business_date as day from public.daily_reconciliations
      where location_id=p_location_id and business_date>=local_now::date-7
      and business_date<local_now::date and closed_at is not null and invalidated_at is null
  ), baseline as (
    select count(*) as days, case when count(*)>=3 then round(avg(by_time.cups),1) end as cups
    from operating_days d cross join lateral (
      select coalesce(sum(s.cups),0) as cups from sales s
      where s.local_time::date=d.day and s.local_time::time<=local_now::time
    ) by_time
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

-- Broadcast only an invalidation. The receiver must re-read the scoped RPC for any data.
create function app.signal_coach_location(p_location uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_location is null or current_setting('app.coach_signalled_location',true)=p_location::text then return; end if;
  perform realtime.send('{}'::jsonb,'refresh','kawan-coach:'||p_location::text,true);
  perform set_config('app.coach_signalled_location',p_location::text,true);
exception when others then
  -- Realtime is best effort. A notification failure must never roll back a sale.
  raise warning 'Coach notification unavailable (SQLSTATE %)',sqlstate;
end $$;
revoke all on function app.signal_coach_location(uuid) from public,anon,authenticated;

create function app.signal_coach_change()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  old_location uuid;
  new_location uuid;
begin
  if tg_table_name='refund_resolutions' then
    if tg_op<>'INSERT' then select location_id into old_location from public.sales where id=old.sale_id; end if;
    if tg_op<>'DELETE' then select location_id into new_location from public.sales where id=new.sale_id; end if;
  else
    if tg_op<>'INSERT' then old_location:=old.location_id; end if;
    if tg_op<>'DELETE' then new_location:=new.location_id; end if;
  end if;
  perform app.signal_coach_location(old_location);
  if new_location is distinct from old_location then perform app.signal_coach_location(new_location); end if;
  return null;
end $$;
revoke all on function app.signal_coach_change() from public,anon,authenticated;

-- Plain Postgres installations use timed refreshes without a Realtime schema.
do $$
begin
  if to_regclass('realtime.messages') is null then return; end if;
  create policy "Coach members receive private location updates" on realtime.messages
    for select to authenticated using (
      extension='broadcast' and topic=(select realtime.topic()) and exists (
        select 1 from public.locations l where topic='kawan-coach:'||l.id::text
        and l.is_active and l.archived_at is null and app.is_location_member(l.id)
      )
    );
  create trigger coach_notify_sales after insert or update or delete on public.sales
    for each row execute function app.signal_coach_change();
  create trigger coach_notify_day_closes after insert or update or delete on public.daily_reconciliations
    for each row execute function app.signal_coach_change();
  create trigger coach_notify_refunds after insert or update or delete on public.refund_resolutions
    for each row execute function app.signal_coach_change();
  create trigger coach_notify_batches after insert or update or delete on public.production_batches
    for each row execute function app.signal_coach_change();
  create trigger coach_notify_stock after insert or update or delete on public.location_inventory
    for each row execute function app.signal_coach_change();
end $$;
