-- Exercise the operator RPC as authenticated, shortly after a local midnight.
begin;
do $$
declare
  actor uuid := gen_random_uuid();
  site uuid := gen_random_uuid();
  other_site uuid := gen_random_uuid();
  recipe_a uuid := gen_random_uuid();
  recipe_b uuid := gen_random_uuid();
  version_a uuid := gen_random_uuid();
  today_sale uuid := gen_random_uuid();
  yesterday_sale uuid := gen_random_uuid();
  as_of timestamptz := statement_timestamp();
  zone text;
  local_now timestamp;
  midnight timestamptz;
  snapshot jsonb;
  drink jsonb;
begin
  -- Pick a real time zone whose local date just rolled over, regardless of the
  -- hour the suite runs. Yesterday's final sale is always inside the last hour.
  select name into strict zone from pg_timezone_names
    where extract(hour from as_of at time zone name)=0 order by name limit 1;
  local_now := as_of at time zone zone;
  midnight := local_now::date::timestamp at time zone zone;
  insert into auth.users(id,email) values(actor,actor||'@example.invalid');
  insert into public.locations(id,code,name,city,timezone) values
    (site,site::text,'Dapur uji','Uji',zone),(other_site,other_site::text,'Dapur lain','Uji',zone);
  insert into public.memberships(user_id,location_id,role) values(actor,site,'operator');
  insert into public.recipes(id,name,selling_price) values
    (recipe_a,'A '||recipe_a,10000),(recipe_b,'B '||recipe_b,8000);
  insert into public.recipe_versions(id,recipe_id,version,note) values
    (version_a,recipe_a,1,'Uji'),(gen_random_uuid(),recipe_b,1,'Uji');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  set local role authenticated;
  snapshot := public.get_kawan_coach_live(site);
  if (snapshot->>'sold')::int is distinct from 0 or snapshot->'leaders' is distinct from '[]'::jsonb
    or (snapshot->>'baselineDays')::int is distinct from 0 or snapshot->'baselineCups' is distinct from 'null'::jsonb then
    raise exception 'Empty location must have no invented leaders or baseline: %',snapshot;
  end if;
  begin
    perform public.get_kawan_coach_live(other_site);
    raise exception 'Operator could read another location';
  exception when insufficient_privilege then null; end;
  reset role;

  insert into public.inventory_items(sku,name,unit,category,standard_unit_cost) values
    ('CUP-12OZ','Cup','pcs','packaging',100),('LID-12OZ','Tutup','pcs','packaging',50)
    on conflict(sku) do nothing;
  insert into public.location_inventory(location_id,item_id,quantity)
    select site,id,case when sku='CUP-12OZ' then 4 else 3 end
    from public.inventory_items where sku in ('CUP-12OZ','LID-12OZ')
    on conflict(location_id,item_id) do update set quantity=excluded.quantity;
  insert into public.production_batches(location_id,recipe_version_id,initial_ml,remaining_ml,produced_at,use_by,batch_cost,created_by)
    values(site,version_a,1200,600, as_of-interval '1 hour',as_of+interval '2 hours',3000,actor),
          (site,version_a,1200,1200,as_of-interval '1 hour',as_of+interval '2 hours',3000,actor),
          (site,version_a,1200,1200,as_of-interval '2 days',as_of-interval '1 day',3000,actor),
          (site,version_a,1200,1200,as_of+interval '2 hours',as_of+interval '1 day',3000,actor),
          (other_site,version_a,1200,1200,as_of-interval '1 hour',as_of+interval '2 hours',3000,actor);
  insert into public.sales(id,location_id,product_recipe_id,quantity,total,payment_method,occurred_at)
    values(today_sale,site,recipe_a,5,50000.01,'qris_static',midnight),
          (gen_random_uuid(),site,recipe_b,3,24000,'cash',as_of),
          (gen_random_uuid(),site,recipe_b,50,400000,'cash',as_of+interval '2 hours'),
          (gen_random_uuid(),other_site,recipe_b,50,400000,'cash',midnight),
          (gen_random_uuid(),site,recipe_a,2,20000,'cash',midnight-interval '1 microsecond'),
          (yesterday_sale,site,recipe_a,7,70000,'cash',(local_now-interval '1 day') at time zone zone),
          (gen_random_uuid(),site,recipe_a,42,420000,'cash',(local_now-interval '1 day'+interval '1 hour') at time zone zone),
          (gen_random_uuid(),site,recipe_a,3,30000,'cash',(local_now-interval '2 days') at time zone zone),
          (gen_random_uuid(),site,recipe_a,99,990000,'cash',(local_now-interval '8 days') at time zone zone);
  perform public.resolve_sale_refund(today_sale,2,'prepared_discarded_waste','Uji retur terjual');
  perform public.resolve_sale_refund(yesterday_sale,1,'prepared_discarded_waste','Uji retur sebelumnya');
  set local role authenticated;
  snapshot := public.get_kawan_coach_live(site);
  if (snapshot->>'baselineDays')::int is distinct from 2 or snapshot->'baselineCups' is distinct from 'null'::jsonb then
    raise exception 'A short history must not manufacture a same-hour baseline: %',snapshot;
  end if;
  reset role;

  -- A reconciled zero-sales day counts as an operating day; an invalidated close does not.
  insert into public.stock_counts(location_id,mode,created_by,counted_at)
    select site,'daily',actor,(local_now::date-days_ago+time '18:00') at time zone zone from (values (3),(4)) d(days_ago);
  insert into public.daily_reconciliations(location_id,business_date,closed_at,closed_by,invalidated_at)
    values(site,local_now::date-3,as_of,actor,null),(site,local_now::date-4,as_of,actor,as_of);
  set local role authenticated;
  snapshot := public.get_kawan_coach_live(site);
  if (snapshot->>'date')::date is distinct from local_now::date or snapshot->>'timezone' is distinct from zone
    or (snapshot->>'sold')::int is distinct from 6 or round((snapshot->>'revenue')::numeric,2) is distinct from 54000.01::numeric
    or (snapshot->>'recent')::int is distinct from 8
    or (snapshot->>'baselineDays')::int is distinct from 3 or (snapshot->>'baselineCups')::numeric is distinct from 3::numeric then
    raise exception 'Wrong local day, refunded sales, trailing hour or same-time baseline: %',snapshot;
  end if;
  if (select (sum(cups),sum(revenue),sum(cash),round(sum(qris),2)) is distinct from
    (6::numeric,(snapshot->>'revenue')::numeric,24000::numeric,30000.01::numeric)
    from public.get_operator_daily_sales(site)) then
    raise exception 'Kasir and the coach disagree after a fractional line refund';
  end if;
  if snapshot->'leaders' is distinct from jsonb_build_array(
      jsonb_build_object('name','A '||recipe_a,'sold',3),jsonb_build_object('name','B '||recipe_b,'sold',3))
    or (snapshot->>'cups')::int is distinct from 4 or (snapshot->>'lids')::int is distinct from 3 then
    raise exception 'Tied leaders or available packaging are wrong: %',snapshot;
  end if;
  select value into strict drink from jsonb_array_elements(snapshot->'drinks') where value->>'id'=recipe_a::text;
  if (drink->>'prepared')::int is distinct from 12 or (drink->>'batches')::int is distinct from 2
    or (drink->>'sold')::int is distinct from 3 or (drink->>'recent')::int is distinct from 5 then
    raise exception 'Live menu should count valid prepared portions and refunds across midnight: %',drink;
  end if;
  reset role;

  -- An opened day with no sales/close contributes zero. Overlapping sales,
  -- opening and close evidence still contributes just one operating date.
  insert into public.operator_days(location_id,business_date,opening_cash,opened_by,opened_at) values
    (site,local_now::date-7,0,actor,as_of-interval '7 days'),
    (site,local_now::date-1,0,actor,as_of-interval '1 day'),
    (site,local_now::date-3,0,actor,as_of-interval '3 days'),
    (site,local_now::date-8,0,actor,as_of-interval '8 days'),
    (site,local_now::date,0,actor,as_of),
    (other_site,local_now::date-5,0,actor,as_of-interval '5 days');
  set local role authenticated;
  snapshot := public.get_kawan_coach_live(site);
  if (snapshot->>'baselineDays')::int is distinct from 4
    or (snapshot->>'baselineCups')::numeric is distinct from 2.3::numeric then
    raise exception 'Opening-only day missing or duplicate/out-of-window site counted: %',snapshot;
  end if;
  reset role;
end $$;
rollback;
