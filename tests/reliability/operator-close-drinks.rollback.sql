-- Run after all migrations. All fixture writes are rolled back.
begin;
do $$
declare
  actor uuid := gen_random_uuid(); loc uuid := gen_random_uuid(); other_loc uuid := gen_random_uuid();
  quiet uuid := gen_random_uuid();
  recipe uuid := gen_random_uuid(); spent uuid := gen_random_uuid(); rv uuid := gen_random_uuid();
  rv_spent uuid := gen_random_uuid(); batch uuid := gen_random_uuid(); token uuid := gen_random_uuid();
  zone text := 'Asia/Jayapura'; today date := (statement_timestamp() at time zone zone)::date;
  plan jsonb; counts jsonb; stored public.daily_reconciliations%rowtype; original public.daily_reconciliations%rowtype;
begin
  insert into auth.users(id,email) values(actor,actor||'@example.invalid');
  insert into public.locations(id,code,name,city,timezone) values(loc,loc::text,'Lokasi uji','Uji',zone),(other_loc,other_loc::text,'Lain','Lain',zone);
  insert into public.memberships(user_id,location_id,role) values(actor,loc,'operator');
  insert into public.recipes(id,name,selling_price) values(recipe,recipe::text,10000),(spent,spent::text,12000),(quiet,quiet::text,8000);
  insert into public.recipe_versions(id,recipe_id,version,batch_ml,serving_ml,note)
    values(rv,recipe,1,1200,150,'Uji'),(rv_spent,spent,1,1200,150,'Uji'),(gen_random_uuid(),quiet,1,1200,150,'Uji');
  insert into public.production_batches(id,location_id,recipe_version_id,produced_at,use_by,initial_ml,remaining_ml,batch_cost,status,created_by)
    values(batch,loc,rv,today::timestamp at time zone zone,now()+interval '1 day',1200,1050,10000,'open',actor),
      (gen_random_uuid(),loc,rv_spent,today::timestamp at time zone zone,now()+interval '1 day',1200,0,9000,'consumed',actor);
  insert into public.sales(location_id,product_recipe_id,quantity,total,payment_method,occurred_at)
    values(loc,recipe,1,10000,'qris_static',today::timestamp at time zone zone);
  perform set_config('request.jwt.claim.sub',actor::text,true);
  set local role authenticated;
  begin
    perform public.get_operator_close_plan(other_loc); raise exception 'Foreign read accepted';
  exception when insufficient_privilege then null; end;
  plan:=public.get_operator_close_plan(loc);
  if (plan->>'business_date')::date<>today or not exists (
    select 1 from jsonb_to_recordset(plan->'drinks') d(recipe_id uuid,expected_cups integer,actual_cups integer,portions_per_batch integer)
      where d.recipe_id=quiet and d.expected_cups=0 and d.actual_cups is null and d.portions_per_batch=8)
    or (plan->'payments'->>'qris')::numeric<>10000 then raise exception 'Bad close plan: %',plan; end if;
  if exists(select 1 from jsonb_to_recordset(plan->'drinks') d(recipe_id uuid,expected_cups integer)
    join public.get_operator_drink_stock(loc) s using(recipe_id) where s.ready_cups<>d.expected_cups)
    then raise exception 'Close differs from prepared stock'; end if;
  counts:=jsonb_build_array(jsonb_build_object('recipe_id',recipe,'expected_cups',7,'actual_cups',5),
    jsonb_build_object('recipe_id',spent,'expected_cups',0,'actual_cups',0),
    jsonb_build_object('recipe_id',quiet,'expected_cups',0,'actual_cups',3)) || coalesce((
      select jsonb_agg(jsonb_build_object('recipe_id',d.recipe_id,'expected_cups',d.expected_cups,'actual_cups',0))
      from jsonb_to_recordset(plan->'drinks') d(recipe_id uuid,expected_cups integer)
      where d.recipe_id not in (recipe,spent,quiet)), '[]'::jsonb);
  begin
    perform public.close_operator_drink_day(loc,today,null,10000,10000,0,0,null,counts,token);
    raise exception 'An explicit opening amount should be required';
  exception when others then if sqlerrm<>'invalid opening cash' then raise; end if; end;

  begin
    perform public.begin_operator_day(loc,today,10000);
    perform public.close_daily_reconciliation(loc,today,10000,10000,10000,0,0,null);
    raise exception 'Legacy close bypassed its count';
  exception when others then if sqlerrm not like 'stock opname wajib%' then raise; end if; end;
  begin
    perform public.close_operator_drink_day(loc,today,10000,10000,10000,0,0,null,counts - 2,token);
    raise exception 'Omitted menu accepted';
  exception when others then if sqlerrm<>'drink stock changed' then raise; end if; end;
  begin
    perform public.close_operator_drink_day(loc,today,10000,10000,10000,0,0,null,jsonb_set(counts,'{0,expected_cups}','8'),token);
    raise exception 'Stale count accepted';
  exception when others then if sqlerrm<>'drink stock changed' then raise; end if; end;
  begin
    perform public.close_operator_drink_day(loc,today,10000,10001,10000,0,0,null,counts,token);
    raise exception 'Unexplained cash difference accepted';
  exception when others then if sqlerrm<>'explain cash or QRIS difference' then raise; end if; end;
  if exists(select 1 from public.operator_days where location_id=loc) then raise exception 'Rejected close saved a partial opening'; end if;
  original:=public.close_operator_drink_day(loc,today,10000,10000,10000,0,0,null,counts,token);
  if original.cash_day_id is null or original.opening_cash <> 10000 then raise exception 'Opening missing from same-day close'; end if;
  stored:=public.close_operator_drink_day(loc,today,10000,10000,10000,0,0,null,(select jsonb_agg(value order by ordinality desc) from jsonb_array_elements(counts) with ordinality),token);
  if stored is distinct from original then raise exception 'Retry must return original close'; end if;
  begin
    perform public.close_operator_drink_day(loc,today,10000,10000,10000,0,0,null,jsonb_set(counts,'{0,actual_cups}','4'),token);
    raise exception 'Request id reused';
  exception when others then if sqlerrm<>'close request already used' then raise; end if; end;
  plan:=public.get_operator_close_plan(loc,today);
  if (plan->>'recorded')::boolean is not true or (plan->>'closed')::boolean is not true or not exists
    (select 1 from jsonb_to_recordset(plan->'drinks') d(recipe_id uuid,expected_cups integer,actual_cups integer,variance_cups integer)
      where d.recipe_id=recipe and d.expected_cups=7 and d.actual_cups=5 and d.variance_cups=-2)
    or not exists (select 1 from jsonb_to_recordset(plan->'drinks') d(recipe_id uuid,expected_cups integer,actual_cups integer,variance_cups integer)
      where d.recipe_id=quiet and d.expected_cups=0 and d.actual_cups=3 and d.variance_cups=3)
    then raise exception 'Drink evidence not preserved: %',plan; end if;
  if exists(select 1 from public.stock_counts where location_id=loc) or
    not exists(select 1 from public.production_batches where id=batch and remaining_ml=1050) then raise exception 'Close changed stock'; end if;
  begin
    perform 1 from app.operator_drink_closes; raise exception 'Raw private records accessible';
  exception when insufficient_privilege then null; end;
  reset role;
  insert into public.stock_counts(location_id,mode,created_by,counted_at) values(loc,'daily',actor,(today-1)::timestamp at time zone zone);
  perform public.close_daily_reconciliation(loc,today-1,0,0,0,0,0,null);
  plan:=public.get_operator_close_plan(loc,today-1);
  if (plan->>'closed')::boolean is not true or (plan->>'recorded')::boolean is not false or plan->'drinks'<>'[]'::jsonb
    then raise exception 'Historic legacy close must not synthesize a drink count: %',plan; end if;
end $$;
rollback;
