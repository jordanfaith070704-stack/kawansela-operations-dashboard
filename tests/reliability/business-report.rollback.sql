-- Seven complete location-local days, comparable menu demand and conservative profit advice.
begin;
do $$
declare
  actor uuid := gen_random_uuid();
  location uuid := gen_random_uuid();
  other_location uuid := gen_random_uuid();
  ingredient uuid := gen_random_uuid();
  water uuid := gen_random_uuid();
  recipe uuid := gen_random_uuid();
  version_id uuid := gen_random_uuid();
  cup_id uuid;
  lid_id uuid;
  local_zone text := 'Asia/Jayapura';
  today date := (now() at time zone local_zone)::date;
  report jsonb;
  menu jsonb;
begin
  insert into auth.users(id,email) values(actor,actor||'@example.invalid');
  insert into public.locations(id,code,name,city,timezone) values
    (location,location::text,'Lokasi uji','Uji',local_zone),
    (other_location,other_location::text,'Lokasi lain','Uji','Asia/Jakarta');
  insert into public.memberships(user_id,location_id,role) values(actor,location,'operator');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  insert into public.inventory_items(id,sku,name,unit,category,standard_unit_cost)
    values(ingredient,ingredient::text,'Bahan uji','ml','ingredient',80);
  insert into public.inventory_items(id,sku,name,unit,category,standard_unit_cost,operator_stock_tracked)
    values(water,water::text,'Air uji','ml','ingredient',20,false);
  insert into public.inventory_items(sku,name,unit,category,standard_unit_cost) values
    ('CUP-12OZ','Cup','pcs','packaging',600),('LID-12OZ','Tutup','pcs','packaging',150)
    on conflict(sku) do nothing;
  select id into strict cup_id from public.inventory_items where sku='CUP-12OZ';
  select id into strict lid_id from public.inventory_items where sku='LID-12OZ';
  perform public.record_operator_stock_movement(location,gen_random_uuid(),'receive',cup_id,100,null,null,actor,60000);
  perform public.record_operator_stock_movement(location,gen_random_uuid(),'receive',lid_id,100,null,null,actor,15000);
  insert into public.recipes(id,name,selling_price) values(recipe,recipe::text,8000);
  insert into public.recipe_versions(id,recipe_id,version,batch_ml,serving_ml,note)
    values(version_id,recipe,1,1200,150,'Resep uji');
  insert into public.recipe_version_lines(recipe_version_id,item_id,quantity) values(version_id,ingredient,160),(version_id,water,1040);
  perform public.set_operator_menu_price(location,recipe,9500,8000);

  begin
    perform public.get_operator_business_report(other_location);
    raise exception 'Expected a foreign location to be rejected';
  exception when insufficient_privilege then null; end;
  report := public.get_operator_business_report(location);
  if (report->>'cups')::int is distinct from 0 or (report->>'canReviewProfit')::boolean is distinct from false
    or jsonb_array_length(report->'actions') is distinct from 0 then
    raise exception 'New location got demand or profit advice before its first sale: %', report;
  end if;

  insert into public.sales(location_id,product_recipe_id,quantity,total,cogs,cost_complete,payment_method,occurred_at)
  select location,recipe,q,q*8000,q*2200,true,'cash',(today-days_ago)::timestamp at time zone local_zone
    from (values (7,2),(5,3),(1,4),(0,99),(15,99)) as s(days_ago,q);
  insert into public.sales(location_id,product_recipe_id,quantity,total,cogs,cost_complete,payment_method,occurred_at)
    values(other_location,recipe,50,400000,110000,true,'cash',(today-1)::timestamp at time zone local_zone);
  report := public.get_operator_business_report(location);
  select value into strict menu from jsonb_array_elements(report->'menus') where value->>'id'=recipe::text;
  if (report->>'start')::date is distinct from today-7 or (report->>'end')::date is distinct from today-1
    or (report->>'cups')::int is distinct from 9 or (report->>'revenue')::numeric is distinct from 72000::numeric
    or (report->>'recordedCogs')::numeric is distinct from 19800::numeric
    or (report->>'grossProfit')::numeric is distinct from 52200::numeric
    or (menu->>'price')::numeric is distinct from 9500::numeric
    or (menu->>'hpp')::numeric is distinct from 2350::numeric or (menu->>'margin')::numeric is distinct from 7150::numeric
    or menu->>'trend' is distinct from 'unknown' or (report->>'canReviewProfit')::boolean is distinct from false then
    raise exception 'Bad period boundaries, HPP, location price, sparse trend or profit gate: %',report;
  end if;
  insert into public.sales(location_id,product_recipe_id,quantity,total,cogs,cost_complete,payment_method,occurred_at)
  select location,recipe,1,8000,2200,true,'qris_static',(today-days_ago)::timestamp at time zone local_zone
    from (values (14),(12),(8)) as s(days_ago);
  report := public.get_operator_business_report(location);
  select value into strict menu from jsonb_array_elements(report->'menus') where value->>'id'=recipe::text;
  if (report->>'previousStart')::date is distinct from today-14 or (report->>'previousEnd')::date is distinct from today-8
    or (report->>'previousDaysWithSales')::int is distinct from 3 or (menu->>'previousCups')::int is distinct from 3
    or (menu->>'cups')::int is distinct from 9 or menu->>'trend' is distinct from 'up' then
    raise exception 'Comparable weeks should detect 3 to 9 cups: %',report;
  end if;

  if not exists (select from jsonb_array_elements(report->'actions') a where a->>'kind'='restock' and a->>'name'='Bahan uji') then
    raise exception 'Missing ingredient for a sold-out menu should trigger restock: %',report;
  end if;
  perform public.record_operator_stock_movement(location,gen_random_uuid(),'receive',ingredient,2000,null,null,actor,160000);
  perform public.create_production_batch(location,version_id);
  insert into public.stock_counts(location_id,mode,created_by,counted_at)
    select location,'daily',actor,(today-days_ago)::timestamp at time zone local_zone from (values (1),(5),(7)) as s(days_ago);
  insert into public.daily_reconciliations(location_id,business_date,closed_at,closed_by,actual_cash,actual_qris,
    expected_cash,expected_qris,cash_variance,qris_variance,sales_total)
    select location,today-days_ago,(today-days_ago+time '21:00') at time zone local_zone,actor,
      revenue,0,revenue,0,0,0,revenue from (values (7,16000),(5,24000),(1,32000)) as s(days_ago,revenue);
  report := public.get_operator_business_report(location);
  if (report->>'canReviewProfit')::boolean is distinct from true then
    raise exception 'Fully reconciled sales and adequate stock should allow reviewing profit: %',report;
  end if;
  insert into public.operator_days(location_id,business_date,opening_cash,opened_by) values(location,today-1,0,actor);
  insert into public.operator_cash_movements(location_id,business_date,kind,amount,reason,request_id,created_by)
    values(location,today-1,'expense',60000,'Belanja dapur',gen_random_uuid(),actor);
  report := public.get_operator_business_report(location);
  if (report->>'canReviewProfit')::boolean is distinct from false or (report->>'grossProfit')::numeric is distinct from 52200::numeric then
    raise exception 'Unclassified cash spending must gate withdrawals without reducing reported gross profit: %',report;
  end if;

  update public.sales set cost_complete=null where location_id=location and quantity=4;
  report := public.get_operator_business_report(location);
  if (report->>'completeCosts')::boolean is distinct from false or report->'grossProfit' is distinct from 'null'::jsonb
    or (report->>'canReviewProfit')::boolean is distinct from false then
    raise exception 'Incomplete historical HPP was presented as distributable profit: %',report;
  end if;
  update public.sales set quantity=42,total=42*8000,cogs=42*2200,cost_complete=true
    where location_id=location and occurred_at >= (today-7)::timestamp at time zone local_zone
      and occurred_at < today::timestamp at time zone local_zone;
  report := public.get_operator_business_report(location);
  if not exists (select from jsonb_array_elements(report->'actions') a where a->>'kind'='produce' and a->>'name'=recipe::text) then
    raise exception 'Demand of 18 cups/day with 8 ready should prompt a sustainable new batch: %', report;
  end if;
  update public.sales set quantity=10,total=80000,cogs=22000
    where location_id=location and occurred_at >= (today-14)::timestamp at time zone local_zone
      and occurred_at < (today-7)::timestamp at time zone local_zone;
  update public.sales set quantity=1,total=8000,cogs=2200
    where location_id=location and occurred_at >= (today-7)::timestamp at time zone local_zone
      and occurred_at < today::timestamp at time zone local_zone;
  report := public.get_operator_business_report(location);
  if not exists (select from jsonb_array_elements(report->'actions') a where a->>'kind'='reduce' and a->>'name'=recipe::text) then
    raise exception 'Demand fell from 30 to 3 with a batch ready. Expected a reduce recommendation: %', report;
  end if;
end $$;
rollback;
