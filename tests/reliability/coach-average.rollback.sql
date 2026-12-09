-- Feed the HPP simulator a mix of drinks sold at different prices and costs,
-- with distinct trading dates and actual refundable vs wasted inventory.
begin;
do $$
declare
  operator_id uuid := gen_random_uuid();
  site uuid := gen_random_uuid();
  other_site uuid := gen_random_uuid();
  coffee uuid := gen_random_uuid();
  chocolate uuid := gen_random_uuid();
  restored_sale uuid := gen_random_uuid();
  discarded_sale uuid := gen_random_uuid();
  unmatched_sale uuid := gen_random_uuid();
  zone text := 'Asia/Jayapura';
  today date := (statement_timestamp() at time zone zone)::date;
  avg_report jsonb;
  coffee_cups integer;
  chocolate_cups integer;
  other_cups integer;
begin
  insert into auth.users(id,email) values(operator_id,operator_id||'@example.invalid');
  insert into public.locations(id,code,name,city,timezone) values
    (site,site::text,'Dapur uji','Uji',zone),(other_site,other_site::text,'Dapur lain','Uji',zone);
  insert into public.memberships(user_id,location_id,role) values(operator_id,site,'operator');
  insert into public.recipes(id,name,selling_price) values
    (coffee,'Americano '||coffee,8000),(chocolate,'Cokelat '||chocolate,14000);
  perform set_config('request.jwt.claim.sub',operator_id::text,true);
  set local role authenticated;
  begin
    perform public.get_kawan_coach_average(other_site);
    raise exception 'An operator could read another location';
  exception when insufficient_privilege then null; end;
  avg_report := public.get_kawan_coach_average(site);
  if (avg_report->>'days')::int is distinct from 0 or (avg_report->>'cups')::int is distinct from 0
    or (avg_report->>'revenue')::numeric is distinct from 0::numeric then
    raise exception 'Unexpected trading history for a new location: %',avg_report;
  end if;
  reset role;

  -- Two explicit opening records, one of which will also contain a sale.
  insert into public.operator_days(location_id,business_date,opening_cash,opened_by,opened_at)
    select site,today-days_ago,0,operator_id,(today-days_ago+time '08:00') at time zone zone from (values(5),(7)) d(days_ago);
  set local role authenticated;
  avg_report := public.get_kawan_coach_average(site);
  if (avg_report->>'days')::int is distinct from 2 or (avg_report->>'cogs')::numeric is distinct from 0::numeric then
    raise exception 'Opened zero-sales days count in the average with no HPP: %',avg_report;
  end if;
  reset role;
  insert into public.stock_counts(location_id,mode,created_by,counted_at)
    select site,'daily',operator_id,(today-days_ago+time '17:00') at time zone zone from (values(3),(4)) d(days_ago);
  insert into public.daily_reconciliations(location_id,business_date,closed_at,closed_by,invalidated_at) values
    (site,today-3,(today-3+time '19:00') at time zone zone,operator_id,null),
    (site,today-4,(today-4+time '19:00') at time zone zone,operator_id,now());
  insert into public.sales(id,location_id,product_recipe_id,quantity,total,cogs,cost_complete,payment_method,occurred_at)
  values
    (restored_sale,site,coffee,4,32000,10000,true,'cash',(today-7)::timestamp at time zone zone),
    (discarded_sale,site,chocolate,3,42000,15000,true,'qris_static',(today-2+time '23:59:59') at time zone zone),
    (unmatched_sale,site,null,1,6000,1500,true,'cash',(today-2+time '09:00') at time zone zone),
    (gen_random_uuid(),site,coffee,2,16000,5000,true,'cash',today::timestamp at time zone zone),
    (gen_random_uuid(),site,coffee,2,16000,5000,true,'cash',((today-7)::timestamp at time zone zone)-interval '1 microsecond'),
    (gen_random_uuid(),other_site,coffee,2,16000,5000,true,'cash',(today-1)::timestamp at time zone zone);
  insert into public.refund_resolutions(sale_id,outcome,quantity,inventory_effect,cogs,resolved_by)
    values(restored_sale,'not_prepared_restore',1,'restored',2500,operator_id);
  perform public.resolve_sale_refund(discarded_sale,1,'prepared_discarded_waste','Uji HPP');

  set local role authenticated;
  avg_report := public.get_kawan_coach_average(site);
  select (value->>'cups')::int into strict coffee_cups from jsonb_array_elements(avg_report->'menus')
    where value->>'id'=coffee::text;
  select (value->>'cups')::int into strict chocolate_cups from jsonb_array_elements(avg_report->'menus')
    where value->>'id'=chocolate::text;
  select (value->>'cups')::int into strict other_cups from jsonb_array_elements(avg_report->'menus')
    where value->'id'='null'::jsonb;
  if (avg_report->>'start')::date is distinct from today-7 or (avg_report->>'end')::date is distinct from today-1
    or (avg_report->>'days')::int is distinct from 4 or (avg_report->>'cups')::int is distinct from 6
    or (avg_report->>'revenue')::numeric is distinct from 58000::numeric or (avg_report->>'cogs')::numeric is distinct from 24000::numeric
    or coffee_cups is distinct from 3 or chocolate_cups is distinct from 2 or other_cups is distinct from 1 then
    raise exception 'Expected four distinct trading days; 3 coffee, 2 chocolate, 1 historical menu; restored and discarded costs differ: %',avg_report;
  end if;
  reset role;

  update public.sales set cost_complete=null where id=unmatched_sale;
  set local role authenticated;
  avg_report := public.get_kawan_coach_average(site);
  if avg_report->'cogs' is distinct from 'null'::jsonb or (avg_report->>'revenue')::numeric is distinct from 58000::numeric
    or (avg_report->>'cups')::int is distinct from 6 then
    raise exception 'Missing historical HPP should suppress only cost-based results: %',avg_report;
  end if;
  reset role;
  insert into public.refund_resolutions(sale_id,outcome,quantity,inventory_effect,cogs,resolved_by)
    values(unmatched_sale,'not_prepared_restore',1,'restored',1500,operator_id);
  set local role authenticated;
  avg_report := public.get_kawan_coach_average(site);
  if (avg_report->>'cogs')::numeric is distinct from 22500::numeric or (avg_report->>'cups')::int is distinct from 5
    or (avg_report->>'revenue')::numeric is distinct from 52000::numeric then
    raise exception 'An entirely restored sale should leave neither revenue nor consumed cost: %',avg_report;
  end if;
  reset role;
end $$;
rollback;
