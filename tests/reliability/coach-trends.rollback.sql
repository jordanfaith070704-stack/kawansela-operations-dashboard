-- Mix local midnights, tied menus, real refunds, a day without sales and a partial today.
begin;
do $$
declare
  actor uuid := gen_random_uuid();
  site uuid := gen_random_uuid();
  other_site uuid := gen_random_uuid();
  coffee uuid := gen_random_uuid();
  cocoa uuid := gen_random_uuid();
  today_return uuid := gen_random_uuid();
  full_return uuid := gen_random_uuid();
  zone text := 'Asia/Jayapura';
  as_of timestamptz := statement_timestamp();
  today date := (as_of at time zone zone)::date;
  midnight timestamptz := today::timestamp at time zone zone;
  trends jsonb;
  day_row jsonb;
  hour_row jsonb;
begin
  insert into auth.users(id,email) values(actor,actor||'@example.invalid');
  insert into public.locations(id,code,name,city,timezone) values
    (site,site::text,'Lokasi A','Uji',zone),(other_site,other_site::text,'Lokasi B','Uji',zone);
  insert into public.memberships(user_id,location_id,role) values(actor,site,'operator');
  insert into public.recipes(id,name,selling_price) values
    (coffee,'Kopi uji '||coffee,8000),(cocoa,'Cokelat uji '||cocoa,12000);
  perform set_config('request.jwt.claim.sub',actor::text,true);
  set local role authenticated;
  begin
    perform public.get_kawan_coach_trends(other_site);
    raise exception 'Trend exposed another location';
  exception when insufficient_privilege then null; end;
  trends := public.get_kawan_coach_trends(site);
  if exists(select from jsonb_array_elements(trends->'days') x where (x->>'open')::boolean or (x->>'cups')::numeric<>0)
    or exists(select from jsonb_array_elements(trends->'hours') h where (h->>'today')::numeric<>0
      or (h->>'current')::numeric<>0 or (h->>'previous')::numeric<>0) then
    raise exception 'Empty location showed trading activity: %',trends;
  end if;
  reset role;
  insert into public.operator_days(location_id,business_date,opening_cash,opened_by,opened_at)
    values(site,today-6,0,actor,(today-6+time '08:00') at time zone zone);
  insert into public.stock_counts(location_id,mode,created_by,counted_at)
    values(site,'daily',actor,(today-4+time '18:00') at time zone zone);
  insert into public.daily_reconciliations(location_id,business_date,closed_at,closed_by)
    values(site,today-4,as_of,actor);
  insert into public.sales(id,location_id,product_recipe_id,quantity,total,payment_method,occurred_at) values
    (today_return,site,coffee,4,32000,'cash',midnight),
    (gen_random_uuid(),site,cocoa,2,24000,'cash',midnight),
    (gen_random_uuid(),site,coffee,2,16000,'cash',(today-7)::timestamp at time zone zone),
    (gen_random_uuid(),site,cocoa,2,24000,'cash',(today-7)::timestamp at time zone zone),
    (gen_random_uuid(),site,coffee,5,40000,'cash',midnight-interval '1 microsecond'),
    (full_return,site,cocoa,3,36000,'cash',(today-3+time '12:04') at time zone zone),
    (gen_random_uuid(),site,coffee,3,24000,'cash',(today-14)::timestamp at time zone zone),
    (gen_random_uuid(),site,null,1,6000,'cash',(today-8+time '23:59:59') at time zone zone),
    (gen_random_uuid(),site,cocoa,99,1188000,'cash',((today-14)::timestamp at time zone zone)-interval '1 microsecond'),
    (gen_random_uuid(),other_site,coffee,99,792000,'cash',midnight),
    (gen_random_uuid(),site,coffee,99,792000,'cash',as_of+interval '1 second');
  perform public.resolve_sale_refund(today_return,2,'prepared_discarded_waste','Uji retur sebagian');
  perform public.resolve_sale_refund(full_return,3,'prepared_discarded_waste','Uji retur semua');
  insert into public.refund_resolutions(sale_id,outcome,quantity,inventory_effect,cogs,resolved_by,resolved_at)
    values(today_return,'other',1,'none',0,actor,as_of+interval '2 hours');
  set local role authenticated;
  trends := public.get_kawan_coach_trends(site);
  if (trends->>'today')::date is distinct from today or trends->>'timezone' is distinct from zone
    or (trends->>'start')::date is distinct from today-7 or (trends->>'end')::date is distinct from today-1
    or (trends->>'previousStart')::date is distinct from today-14 or (trends->>'previousEnd')::date is distinct from today-8
    or (select array_agg((d->>'date')::date) from jsonb_array_elements(trends->'days') d)
       is distinct from array(select today-n from generate_series(14,0,-1) n)
    or (select array_agg((h->>'hour')::int) from jsonb_array_elements(trends->'hours') h)
       is distinct from array(select generate_series(0,23)) then
    raise exception 'Incorrect completed date windows, day or hour buckets: %',trends;
  end if;
  select d into strict day_row from jsonb_array_elements(trends->'days') d where (d->>'date')::date=today;
  if (day_row->>'cups')::int is distinct from 4 or (day_row->>'open')::boolean is distinct from true
    or (select count(*) from jsonb_array_elements(day_row->'menus') m where m->>'id' in (coffee::text,cocoa::text)
      and (m->>'cups')::int=2 and nullif(m->>'name','') is not null) <> 2 then
    raise exception 'The two menus should stay tied at 2 net glasses after a partial refund: %',day_row;
  end if;
  if (select count(*) from jsonb_array_elements(trends->'days') d where (d->>'date')::date in (today-3,today-4,today-6)
        and (d->>'open')::boolean and (d->>'cups')::int=0) <> 3 or
    (select (d->>'open')::boolean from jsonb_array_elements(trends->'days') d where (d->>'date')::date=today-5) is distinct from false then
    raise exception 'An opened, closed or fully refunded trading day was confused with an unobserved day: %',trends;
  end if;
  select d into strict day_row from jsonb_array_elements(trends->'days') d where (d->>'date')::date=today-8;
  if not exists(select from jsonb_array_elements(day_row->'menus') m where m->'id'='null'::jsonb and (m->>'cups')::int=1) then
    raise exception 'Historical sale with no menu mapping disappeared: %',day_row;
  end if;
  select h into strict hour_row from jsonb_array_elements(trends->'hours') h where (h->>'hour')::int=0;
  if (hour_row->>'today')::int is distinct from 4 or (hour_row->>'current')::int is distinct from 4
    or (hour_row->>'previous')::int is distinct from 3 then
    raise exception 'Wrong local-midnight sales for today and previous periods: %',hour_row;
  end if;
  select h into strict hour_row from jsonb_array_elements(trends->'hours') h where (h->>'hour')::int=23;
  if (hour_row->>'today')::int is distinct from 0 or (hour_row->>'current')::int is distinct from 5
    or (hour_row->>'previous')::int is distinct from 1 or
    (select (sum((h->>'today')::int),sum((h->>'current')::int),sum((h->>'previous')::int))
     from jsonb_array_elements(trends->'hours') h) is distinct from row(4::bigint,9::bigint,4::bigint) then
    raise exception 'Hourly series should reconcile with net sales, with no overlap or future sales: %',trends;
  end if;
  reset role;
end $$;
rollback;
