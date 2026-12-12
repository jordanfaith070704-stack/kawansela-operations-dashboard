begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  staff uuid := gen_random_uuid();
  loc uuid := gen_random_uuid();
  second_loc uuid := gen_random_uuid();
  inactive uuid := gen_random_uuid();
  legacy uuid := gen_random_uuid();
  today date := (now() at time zone 'Asia/Jakarta')::date;
begin
  insert into auth.users(id) values (owner_id),(staff);
  insert into public.locations(id,code,name,city,is_active) values
    (loc,loc::text,'Lokasi uji','Uji',true),
    (second_loc,second_loc::text,'Lokasi dua','Uji',true),
    (inactive,inactive::text,'Lokasi nonaktif','Uji',false),
    (legacy,legacy::text,'Lokasi lama','Uji',true);
  insert into public.memberships(user_id,location_id,role) values (owner_id,null,'master'),(staff,loc,'operator');
  insert into public.stock_counts(location_id,mode,created_by,counted_at)
    select test_location,'daily',owner_id,day_date::timestamp at time zone 'Asia/Jakarta'
    from unnest(array[loc,second_loc,legacy]) as locs(test_location)
    cross join unnest(array[today,today-1]) as dates(day_date);
  insert into public.daily_reconciliations(location_id,business_date,closed_at,cash_variance,qris_variance) values
    (loc,today,now(),0,0),(loc,today-1,now(),1000,0),
    (second_loc,today,now(),0,0),(second_loc,today-1,now(),0,0),
    (legacy,today,now(),0,0),(legacy,today-1,now(),0,0);
  insert into app.operator_drink_closes(location_id,business_date,request_id,actor_id,request,drinks,response) values
    (loc,today,gen_random_uuid(),staff,'{}','[{"variance_cups":3},{"variance_cups":-3},{"variance_cups":0}]','{}'),
    (second_loc,today-1,gen_random_uuid(),owner_id,'{}','[{"variance_cups":1}]','{}'),
    (second_loc,today,gen_random_uuid(),owner_id,'{}','[{"variance_cups":0}]','{}'),
    (legacy,today-1,gen_random_uuid(),owner_id,'{}','[{"variance_cups":-3}]','{}');
  if has_function_privilege('anon','public.get_master_cart_reviews()','execute') then
    raise exception 'Anonymous overview exposed';
  end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',staff::text,true);
  begin
    perform public.get_master_cart_reviews();
    raise exception 'Operator read master overview';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  if not exists (select 1 from public.get_master_cart_reviews()
      where location_id=loc and drink_close_date=today and drink_discrepancies=2
      and close_date=today-1 and cash_variance=1000) then
    raise exception 'Offsetting drink differences or earlier cash alert lost';
  end if;
  if not exists (select 1 from public.get_master_cart_reviews()
      where location_id=second_loc and drink_close_date=today and drink_discrepancies=0)
    or not exists (select 1 from public.get_master_cart_reviews()
      where location_id=legacy and drink_close_date is null and drink_discrepancies is null)
    or exists (select 1 from public.get_master_cart_reviews() where location_id=inactive) then
    raise exception 'Old snapshot, missing count or inactive location misreported';
  end if;
end $$;
rollback;
