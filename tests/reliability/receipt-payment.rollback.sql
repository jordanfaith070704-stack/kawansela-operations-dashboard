-- Disposable regression for historical single-item and mixed native receipts.
begin;
do $$
declare
  v_operator uuid := gen_random_uuid();
  v_master uuid := gen_random_uuid();
  v_cart uuid := gen_random_uuid();
  v_now timestamptz := clock_timestamp() - interval '2 days';
  v_date date := (v_now at time zone 'Asia/Makassar')::date;
  v_order uuid := gen_random_uuid();
  v_first uuid := gen_random_uuid();
  v_second uuid := gen_random_uuid();
  v_single uuid := gen_random_uuid();
  v_imported uuid := gen_random_uuid();
  v_id uuid;
  v_request uuid := gen_random_uuid();
  v_new_request uuid := gen_random_uuid();
  v_fix jsonb;
  v_next jsonb;
  v_result jsonb;
  v_close public.daily_reconciliations%rowtype;
begin
  insert into auth.users(id,email) values
    (v_operator,v_operator||'@example.invalid'),(v_master,v_master||'@example.invalid');
  insert into public.locations(id,code,name,city,timezone) values (v_cart,v_cart::text,'Test','Test','Asia/Makassar');
  insert into public.memberships(user_id,role,location_id,display_name) values
    (v_operator,'operator',v_cart,'Operator Uji'), (v_master,'master',null,'Master Uji');
  perform set_config('request.jwt.claim.sub',v_operator::text,true);
  insert into public.operator_order_requests(id,location_id,actor_id,request_id,items,payment_method,receipt)
    values (v_order,v_cart,v_operator,gen_random_uuid(),'[]','cash','{"payment_method":"cash"}');
  insert into public.sales(id,location_id,operator_order_id,quantity,total,cogs,payment_method,occurred_at)
    values (v_first,v_cart,v_order,2,16000,6000,'cash',v_now),(v_second,v_cart,v_order,1,10000,4000,'cash',v_now),
      (v_single,v_cart,null,1,8000,3000,'qris_static',v_now),(v_imported,v_cart,null,1,9000,5000,'cash',v_now);
  foreach v_id in array array[v_first,v_second,v_single] loop
    insert into public.operator_sale_requests(location_id,actor_id,request_id,sale_id,receipt)
      values(v_cart,v_operator,gen_random_uuid(),v_id,'{}');
  end loop;

  v_fix := public.correct_receipt_payment(v_cart,v_second,'cash','qris_static','  Keliru menekan tunai  ',v_request,null);
  v_result := public.correct_receipt_payment(v_cart,v_first,'cash','qris_static','Keliru menekan tunai',v_request,null);
  if v_result<>v_fix or v_fix->>'actor_name'<>'Operator Uji'
    or (select count(*) from public.receipt_payment_corrections where location_id=v_cart)<>1
    or exists(select 1 from public.sales where operator_order_id=v_order and payment_method<>'qris_static')
    or (select sum(quantity)<>3 or sum(total)<>26000 or sum(cogs)<>10000 from public.sales where operator_order_id=v_order) then
    raise exception 'Mixed receipt totals, history, actor or replay incorrect';
  end if;
  begin
    perform public.correct_receipt_payment(v_cart,v_first,'cash','qris_static','Edited reason',v_request,null);
    raise exception 'Expected request id conflict';
  exception when others then if sqlerrm<>'correction request already used' then raise; end if; end;
  begin
    perform public.get_receipt_payment_details(v_cart,v_imported);
    raise exception 'Expected ineligible sale';
  exception when others then if sqlerrm<>'receipt not eligible' then raise; end if; end;
  v_result := public.correct_receipt_payment(v_cart,v_single,'qris_static','cash','Single item receipt',gen_random_uuid(),null);
  if v_result->>'receipt_id'<>v_single::text then raise exception 'Legacy single receipt should be keyed by sale'; end if;

  insert into public.stock_counts(location_id,mode,created_by,counted_at) values(v_cart,'full',v_operator,v_now);
  insert into public.daily_reconciliations(location_id,business_date,closed_at,closed_by,
    opening_cash,other_cash_in,cash_refund,actual_cash,actual_qris,expected_cash,expected_qris)
    values(v_cart,v_date,v_now,v_operator,100000,900,400,142000,500,117500,26000);
  begin
    perform public.correct_receipt_payment(v_cart,v_first,'qris_static','cash','After close',v_new_request,(v_fix->>'id')::uuid);
    raise exception 'Expected closed day restriction';
  exception when others then if sqlerrm<>'closed day requires master' then raise; end if; end;
  if public.correct_receipt_payment(v_cart,v_first,'cash','qris_static','Keliru menekan tunai',v_request,null)<>v_fix then
    raise exception 'Original request should recover even after closing';
  end if;
  perform set_config('request.jwt.claim.sub',v_master::text,true);
  v_next := public.correct_receipt_payment(v_cart,v_first,'qris_static','cash','After close',v_new_request,(v_fix->>'id')::uuid);
  v_result := public.get_receipt_payment_details(v_cart,v_second);
  select * into v_close from public.daily_reconciliations where location_id=v_cart and business_date=v_date;
  if v_result->>'payment_method'<>'cash' or v_result->>'latest_correction_id'<>v_next->>'id'
    or jsonb_array_length(v_result->'history')<>2 or v_next->>'after_close'<>'true'
    or (v_close.expected_cash,v_close.expected_qris,v_close.actual_cash,v_close.actual_qris,v_close.cash_variance,v_close.qris_variance)
      is distinct from (143500::numeric,0::numeric,142000::numeric,500::numeric,-1500::numeric,500::numeric)
    or v_close.closed_at<>v_now or v_close.closed_by<>v_operator then
    raise exception 'Master correction or reconciliation incorrect';
  end if;
  begin
    perform public.correct_receipt_payment(v_cart,v_first,'cash','qris_static','Old screen',gen_random_uuid(),null);
    raise exception 'Expected stale receipt after ABA';
  exception when others then if sqlerrm<>'receipt changed' then raise; end if; end;
end $$;
rollback;
