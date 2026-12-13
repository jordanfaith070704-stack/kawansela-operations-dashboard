-- Synthetic rows stay inside this transaction.
begin;
do $test$
declare
  site uuid := gen_random_uuid();
  second_site uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  partial_sale uuid := gen_random_uuid();
  full_sale uuid := gen_random_uuid();
  cutoff timestamptz := date_trunc('day',now() at time zone 'Asia/Makassar') at time zone 'Asia/Makassar';
  report jsonb;
  cash jsonb;
  qris jsonb;
begin
  insert into auth.users(id,email) values(actor,actor||'@example.invalid');
  insert into public.locations(id,code,name,city,timezone) values
    (site,site::text,'Uji pembayaran','Uji','Asia/Makassar'),(second_site,second_site::text,'Uji lain','Uji','Asia/Jakarta');
  insert into public.memberships(user_id,location_id,role) values(actor,site,'operator');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  set local role authenticated;
  report := public.get_operator_sales_report(site,'day');
  if report->'payments' is distinct from '[]'::jsonb then raise exception 'Unexpected nonempty location'; end if;
  begin
    perform public.get_operator_sales_report(second_site,'day');
    raise exception 'Location access leaked';
  exception when insufficient_privilege then null; end;
  begin
    perform public.get_operator_sales_report(null,'day');
    raise exception 'Global access leaked';
  exception when insufficient_privilege then null; end;
  reset role;

  insert into public.sales(id,location_id,external_id,quantity,total,payment_method,occurred_at) values
    (gen_random_uuid(),site,'kasir:receipt:a:line:1',1,8000,'cash',cutoff),
    (gen_random_uuid(),site,'kasir:receipt:a:line:2',1,12000,'cash',cutoff),
    (partial_sale,site,null,3,30000,'qris_static',now()),
    (gen_random_uuid(),site,null,1,15000,'qris_provider',now()),
    (full_sale,site,null,1,7000,'cash',now()),
    (gen_random_uuid(),site,null,1,6000,'other',now()),
    (gen_random_uuid(),site,null,1,9000,'cash',cutoff-interval '1 second'),
    (gen_random_uuid(),site,null,1,9000,'cash',now()+interval '1 hour'),
    (gen_random_uuid(),second_site,null,1,50000,'cash',now());
  insert into public.refund_resolutions(sale_id,outcome,quantity,reason,resolved_by) values
    (partial_sale,'prepared_discarded_waste',1,'Uji',actor),(full_sale,'prepared_discarded_waste',1,'Uji',actor);
  set local role authenticated;
  report := public.get_operator_sales_report(site,'day');
  select value into strict cash from jsonb_array_elements(report->'payments') where value->>'method'='cash';
  select value into strict qris from jsonb_array_elements(report->'payments') where value->>'method'='qris';
  if (cash->>'receipts')::int<>1 or (cash->>'amount')::numeric<>20000 or (cash->>'gross')::numeric<>27000
    or (qris->>'receipts')::int<>2 or (qris->>'amount')::numeric<>35000
    or (select round(sum((value->>'revenue')::numeric),2) from jsonb_array_elements(report->'products'))<>61000
    or (select sum((value->>'revenue')::numeric) from jsonb_array_elements(report->'buckets'))<>78000
    or (select sum(revenue) from public.get_operator_daily_sales(site))<>61000 then
    raise exception 'Receipt counting, refunds or date boundary mismatch: %', report;
  end if;
  reset role;
  update public.sales set payment_method='qris_static' where location_id=site and external_id like 'kasir:receipt:a:%';
  insert into public.sales(location_id,quantity,total,payment_method,occurred_at)
    select site,1,1000,'cash',now() from generate_series(1,105);
  set local role authenticated;
  report := public.get_operator_sales_report(site,'week');
  if (select (value->>'amount')::numeric from jsonb_array_elements(report->'payments') where value->>'method'='cash')<>114000
    or (select (value->>'receipts')::int from jsonb_array_elements(report->'payments') where value->>'method'='qris')<>3
    or (select sum((value->>'amount')::numeric) from jsonb_array_elements(report->'payments'))<>175000 then
    raise exception 'Payment correction or week total incorrect: %',report;
  end if;
  report := public.get_operator_sales_report(site,'month');
  if (select sum((value->>'amount')::numeric) from jsonb_array_elements(report->'payments'))<>(case when
    extract(day from cutoff at time zone 'Asia/Makassar')=1 then 166000 else 175000 end) then
    raise exception 'Month total incorrect';
  end if;
  reset role;
end $test$;
rollback;
