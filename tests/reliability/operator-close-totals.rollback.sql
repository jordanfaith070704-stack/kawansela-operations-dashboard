-- Run after all migrations. A stale preview must never commit a different
-- variance, even if the operator included a valid explanation for the old one.
begin;
do $$
declare
  actor uuid := gen_random_uuid();
  loc uuid := gen_random_uuid();
  other_loc uuid := gen_random_uuid();
  recipe uuid := gen_random_uuid();
  token uuid := gen_random_uuid();
  zone text := 'Asia/Jakarta';
  today date := (statement_timestamp() at time zone zone)::date;
  counts jsonb;
  saved public.daily_reconciliations%rowtype;
  replay public.daily_reconciliations%rowtype;
begin
  if has_function_privilege('anon',
    'public.close_operator_drink_day_checked(uuid,date,numeric,numeric,numeric,numeric,numeric,text,jsonb,uuid,numeric,numeric)',
    'execute') then raise exception 'Anonymous close permission'; end if;
  insert into auth.users(id,email) values(actor,actor||'@example.invalid');
  insert into public.locations(id,code,name,city,timezone)
    values(loc,loc::text,'Lokasi uji','Uji',zone),(other_loc,other_loc::text,'Lain','Lain',zone);
  insert into public.memberships(user_id,location_id,role) values(actor,loc,'operator');
  insert into public.recipes(id,name,selling_price) values(recipe,recipe::text,10000);
  insert into public.recipe_versions(recipe_id,version,batch_ml,serving_ml,note)
    values(recipe,1,1200,150,'Uji');
  insert into public.sales(location_id,product_recipe_id,quantity,total,payment_method,occurred_at)
    values(loc,recipe,1,10000,'qris_static',today::timestamp at time zone zone);
  perform set_config('request.jwt.claim.sub',actor::text,true);
  set local role authenticated;
  select jsonb_agg(jsonb_build_object('recipe_id',d.recipe_id,
    'expected_cups',d.expected_cups,'actual_cups',case when d.recipe_id=recipe then 3 else 0 end))
    into counts from jsonb_to_recordset(public.get_operator_close_plan(loc)->'drinks')
      d(recipe_id uuid,expected_cups integer);

  begin
    perform public.close_operator_drink_day_checked(other_loc,today,10000,10000,10000,0,0,null,counts,token,10000,10000);
    raise exception 'Foreign location accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.close_operator_drink_day_checked(loc,today,10000,10000,10000,0,0,null,counts,token,10000,null);
    raise exception 'Missing preview accepted';
  exception when others then if sqlerrm <> 'cash totals changed' then raise; end if; end;
  begin
    perform public.close_operator_drink_day_checked(loc,today,10000,10000,9000,0,0,'Selisih QRIS',counts,token,10000,8000);
    raise exception 'Stale QRIS preview accepted';
  exception when others then if sqlerrm <> 'cash totals changed' then raise; end if; end;
  if exists(select 1 from public.operator_days where location_id=loc) then
    raise exception 'Rejected close left an opening float';
  end if;

  perform public.begin_operator_day(loc,today,10000);
  -- Another device records an expense between opening the form and saving it.
  perform public.record_cash_movement(loc,today,'expense',2000,'Belanja',gen_random_uuid());
  begin
    perform public.close_operator_drink_day_checked(loc,today,10000,11000,10000,0,0,'Lebih 1000',counts,token,10000,10000);
    raise exception 'Stale cash preview accepted';
  exception when others then if sqlerrm <> 'cash totals changed' then raise; end if; end;
  begin
    perform public.close_operator_drink_day_checked(loc,today,10000,10000,10000,0,0,null,counts,token,10000,10000);
    raise exception 'Previously balanced close accepted';
  exception when others then if sqlerrm <> 'cash totals changed' then raise; end if; end;
  begin
    perform public.close_operator_drink_day_checked(loc,today,10000,11000,10000,0,0,null,counts,token,8000,10000);
    raise exception 'Missing note accepted';
  exception when others then if sqlerrm <> 'explain cash or QRIS difference' then raise; end if; end;
  if (public.get_operator_close_plan(loc)->>'recorded')::boolean or
    exists(select 1 from public.daily_reconciliations where location_id=loc) then
    raise exception 'Rejected close left partial records';
  end if;

  saved := public.close_operator_drink_day_checked(loc,today,10000,11000,10000,0,0,'Lebih 3000',counts,token,8000,10000);
  replay := public.close_operator_drink_day_checked(loc,today,10000,11000,10000,0,0,'Lebih 3000',counts,token,8000,10000);
  if replay is distinct from saved or saved.cash_variance is distinct from 3000
    or saved.qris_variance is distinct from 0
    or (select count(*) from public.daily_reconciliations where location_id=loc) <> 1 then
    raise exception 'Checked close or retry changed the result';
  end if;
  begin
    perform public.close_operator_drink_day_checked(loc,today,10000,11000,10000,0,0,'Lebih 3000',counts,token,7000,10000);
    raise exception 'Retry with different preview accepted';
  exception when others then if sqlerrm <> 'cash totals changed' then raise; end if; end;
end $$;
rollback;
