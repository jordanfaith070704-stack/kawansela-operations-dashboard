-- Native PostgreSQL regression for the operational day, physical-count scope,
-- stale writes, retry, and cash closing. All fixtures roll back.
begin;
do $$
declare
  operator_id uuid := gen_random_uuid(); cart uuid := gen_random_uuid(); other_cart uuid := gen_random_uuid();
  ingredient uuid := gen_random_uuid(); unused uuid := gen_random_uuid(); cup uuid; lid uuid;
  request_id uuid := gen_random_uuid(); count_id uuid; local_day date; plan jsonb; lines jsonb; all_lines jsonb; line jsonb;
begin
  insert into auth.users(id,email,aud,role,created_at,updated_at)
    values(operator_id,'count-' || operator_id || '@example.invalid','authenticated','authenticated',now(),now());
  insert into public.locations(id,code,name,city,timezone) values
    (cart,'COUNT-' || cart,'Count fixture','Jayapura','Asia/Jayapura'),(other_cart,'COUNT-' || other_cart,'Other fixture','Test','Asia/Jakarta');
  insert into public.inventory_items(id,sku,name,unit,category,standard_unit_cost) values
    (ingredient,'COUNT-' || ingredient,'Moved ingredient','ml','ingredient',1),(unused,'COUNT-' || unused,'Unused ingredient','g','ingredient',1);
  insert into public.inventory_items(sku,name,unit,category,standard_unit_cost) values('CUP-12OZ','Cup','pcs','packaging',1),('LID-12OZ','Tutup','pcs','packaging',1) on conflict(sku) do nothing;
  select id into strict cup from public.inventory_items where sku='CUP-12OZ';
  select id into strict lid from public.inventory_items where sku='LID-12OZ';
  insert into public.memberships(user_id,location_id,role) values(operator_id,cart,'operator');
  perform set_config('request.jwt.claim.sub',operator_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',operator_id,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.role','authenticated',true);
  local_day := (clock_timestamp() at time zone 'Asia/Jayapura')::date;
  perform public.begin_operator_day(cart, local_day, 0);
  -- Yesterday's movement occurred on this cart but must not appear on today's list.
  perform public.receive_inventory(cart,unused,10,(local_day::timestamp at time zone 'Asia/Jayapura') - interval '1 second');
  perform public.receive_inventory(cart,ingredient,100);
  plan := public.get_operator_count_plan(cart);
  if plan->>'business_date' <> local_day::text or (plan->>'count_current')::boolean then raise exception 'unexpected day state'; end if;
  if (select array_agg(i->>'id' order by i->>'id') from jsonb_array_elements(plan->'items') i where (i->>'daily')::boolean)
     is distinct from (select array_agg(id::text order by id::text) from unnest(array[cup,lid,ingredient]) id) then raise exception 'unexpected daily scope'; end if;
  select jsonb_agg(jsonb_build_object('item_id',i->'id','physical_quantity',i->'systemQuantity',
    'expected_quantity',i->'systemQuantity','expected_updated_at',i->'updatedAt') order by i->>'id'),
    jsonb_agg(jsonb_build_object('item_id',i->'id','physical_quantity',i->'systemQuantity',
    'expected_quantity',i->'systemQuantity','expected_updated_at',i->'updatedAt') order by i->>'id') filter(where (i->>'daily')::boolean)
    into all_lines,lines from jsonb_array_elements(plan->'items') i;
  begin perform public.get_operator_count_plan(other_cart); raise exception 'expected access denial';
  exception when others then if sqlerrm <> 'not authorized' then raise; end if; end;
  begin perform public.record_operator_stock_count(cart,local_day,'full',lines,request_id); raise exception 'expected full-list requirement';
  exception when others then if sqlerrm <> 'stock changed during count' then raise; end if; end;
  begin perform public.record_operator_stock_count(cart,local_day,'daily',lines - 0,request_id); raise exception 'expected missing-item rejection';
  exception when others then if sqlerrm <> 'stock changed during count' then raise; end if; end;
  count_id := public.record_operator_stock_count(cart,local_day,'daily',lines,request_id);
  if count_id <> public.record_operator_stock_count(cart,local_day,'daily',lines,request_id) then raise exception 'count duplicated'; end if;
  if not (public.get_operator_count_plan(cart)->>'count_current')::boolean then raise exception 'saved count not current'; end if;
  perform public.receive_inventory(cart,unused,1);
  if (public.get_operator_count_plan(cart)->>'count_current')::boolean then raise exception 'new item did not invalidate daily count'; end if;
  begin perform public.close_daily_reconciliation(cart,local_day,0,0,0); raise exception 'expected stale-close rejection';
  exception when others then if sqlerrm <> 'stock changed after count' then raise; end if; end;
  begin perform public.record_operator_stock_count(cart,local_day,'full',all_lines,gen_random_uuid()); raise exception 'expected conflict on stale quantity';
  exception when others then if sqlerrm <> 'stock changed during count' then raise; end if; end;
  plan := public.get_operator_count_plan(cart);
  select jsonb_agg(jsonb_build_object('item_id',i->'id','physical_quantity',i->'systemQuantity',
    'expected_quantity',i->'systemQuantity','expected_updated_at',i->'updatedAt') order by i->>'id')
    into all_lines from jsonb_array_elements(plan->'items') i;
  perform public.record_operator_stock_count(cart,local_day,'full',all_lines,gen_random_uuid());
  if not (public.get_operator_count_plan(cart)->>'count_current')::boolean then raise exception 'full count failed to cover shift'; end if;
  perform public.close_daily_reconciliation(cart,local_day,0,0,0);
  begin perform public.record_operator_stock_count(cart,local_day,'full',all_lines,gen_random_uuid()); raise exception 'expected closed-day rejection';
  exception when others then if sqlerrm <> 'stock count day closed' then raise; end if; end;
end $$;
rollback;
