-- A lost HTTP response must still produce just one movement and one balance change.
begin;
do $$
declare
  actor uuid := gen_random_uuid();
  cart uuid := gen_random_uuid();
  cup uuid := gen_random_uuid();
  first_request uuid := gen_random_uuid();
  waste_request uuid := gen_random_uuid();
  first_receipt uuid;
  second_receipt uuid;
  waste_receipt uuid;
begin
  insert into auth.users(id,email) values (actor,actor||'@example.invalid');
  insert into public.locations(id,code,name,city) values (cart,cart::text,'Gerobak uji','Uji');
  insert into public.memberships(user_id,location_id,role) values(actor,cart,'operator');
  insert into public.inventory_items(id,sku,name,unit,category,standard_unit_cost)
    values(cup,cup::text,'Cup uji','pcs','packaging',100);
  perform set_config('request.jwt.claim.sub',actor::text,true);

  first_receipt := public.record_operator_stock_movement(cart,first_request,'receive',cup,10,'INV01',null,actor);
  if first_receipt is distinct from public.record_operator_stock_movement(cart,first_request,'receive',cup,10,'INV01',null,actor)
    or (select quantity from public.location_inventory where location_id=cart and item_id=cup) is distinct from 10::numeric
    or (select count(*) from public.inventory_movements where location_id=cart and item_id=cup) <> 1 then
    raise exception 'Receipt replay changed stock or created a second movement';
  end if;
  begin
    perform public.record_operator_stock_movement(cart,first_request,'receive',cup,11,'INV01',null,actor);
    raise exception 'Expected a rejection for a changed quantity';
  exception when others then
    if sqlerrm <> 'stock movement request already used' then raise; end if;
  end;

  second_receipt := public.record_operator_stock_movement(cart,gen_random_uuid(),'receive',cup,10,'INV01',null,actor);
  if second_receipt = first_receipt or
    (select quantity from public.location_inventory where location_id=cart and item_id=cup) is distinct from 20::numeric then
    raise exception 'A new delivery with the same quantity must be recorded separately';
  end if;

  waste_receipt := public.record_operator_stock_movement(cart,waste_request,'waste',cup,20,null,'rusak',actor);
  if waste_receipt is distinct from public.record_operator_stock_movement(cart,waste_request,'waste',cup,20,null,'rusak',actor)
    or (select quantity from public.location_inventory where location_id=cart and item_id=cup) is distinct from 0::numeric
    or (select count(*) from public.inventory_movements where location_id=cart and item_id=cup) <> 3 then
    raise exception 'Waste replay after depletion must return the original movement';
  end if;
end $$;
rollback;
