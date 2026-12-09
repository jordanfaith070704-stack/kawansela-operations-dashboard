-- Invoice totals are Rupiah per delivery. Quantities are stored in base units.
begin;
do $$
declare
  actor uuid := gen_random_uuid();
  location uuid := gen_random_uuid();
  other_location uuid := gen_random_uuid();
  ingredient uuid := gen_random_uuid();
  recipe uuid := gen_random_uuid();
  version_id uuid := gen_random_uuid();
  request_id uuid := gen_random_uuid();
  unpriced_request uuid := gen_random_uuid();
  movement uuid;
  batch uuid;
  cup uuid;
  lid uuid;
  sale_id uuid;
begin
  insert into auth.users(id,email) values(actor,actor||'@example.invalid');
  insert into public.locations(id,code,name,city) values
    (location,location::text,'Lokasi uji','Uji'),(other_location,other_location::text,'Lokasi lain','Uji');
  insert into public.memberships(user_id,location_id,role) values(actor,location,'operator');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  insert into public.inventory_items(id,sku,name,unit,category,standard_unit_cost)
    values(ingredient,ingredient::text,'Bahan uji','ml','ingredient',10);
  insert into public.inventory_items(sku,name,unit,category,standard_unit_cost) values
    ('CUP-12OZ','Cup','pcs','packaging',100),('LID-12OZ','Tutup','pcs','packaging',50)
    on conflict(sku) do nothing;
  select id into strict cup from public.inventory_items where sku='CUP-12OZ';
  select id into strict lid from public.inventory_items where sku='LID-12OZ';
  insert into public.recipes(id,name,selling_price) values(recipe,recipe::text,8000);
  insert into public.recipe_versions(id,recipe_id,version,batch_ml,serving_ml,note)
    values(version_id,recipe,1,1200,150,'Resep uji');
  insert into public.recipe_version_lines(recipe_version_id,item_id,quantity) values(version_id,ingredient,160);

  if app.effective_item_cost(location,ingredient,10) is distinct from 10::numeric then
    raise exception 'New locations must fall back to the catalog price';
  end if;
  movement := public.record_operator_stock_movement(location,request_id,'receive',ingredient,1000,null,null,actor,30000);
  if movement is distinct from public.record_operator_stock_movement(location,request_id,'receive',ingredient,1000,null,null,actor,30000)
    or (select quantity from public.location_inventory where location_id=location and item_id=ingredient) is distinct from 1000::numeric
    or (select count(*) from public.inventory_movements where location_id=location and item_id=ingredient) <> 1
    or app.effective_item_cost(location,ingredient,10) is distinct from 30::numeric then
    raise exception 'Received 1 litre at Rp30,000 twice or did not convert to Rp30/ml';
  end if;
  begin
    perform public.record_operator_stock_movement(location,request_id,'receive',ingredient,1000,null,null,actor,50000);
    raise exception 'Expected conflict for changed invoice total';
  exception when others then if sqlerrm <> 'stock movement request already used' then raise; end if; end;
  begin
    perform public.record_operator_stock_movement(location,request_id,'receive',ingredient,1000,null,null,actor);
    raise exception 'Expected conflict for a priced receipt replayed without its total';
  exception when others then if sqlerrm <> 'stock movement request already used' then raise; end if; end;
  perform public.record_operator_stock_movement(location,unpriced_request,'receive',ingredient,200,null,null,actor);
  begin
    perform public.record_operator_stock_movement(location,unpriced_request,'receive',ingredient,200,null,null,actor,10000);
    raise exception 'A replay cannot retroactively price an unpriced delivery';
  exception when others then if sqlerrm <> 'stock movement request already used' then raise; end if; end;
  if app.effective_item_cost(location,ingredient,10) is distinct from 30::numeric
    or app.effective_item_cost(other_location,ingredient,10) is not null then
    raise exception 'Unpriced receipt replaced the last price, or price crossed location boundary';
  end if;
  perform public.record_operator_stock_movement(location,gen_random_uuid(),'receive',cup,100,null,null,actor,100000);
  perform public.record_operator_stock_movement(location,gen_random_uuid(),'receive',lid,100,null,null,actor,20000);
  batch := public.create_production_batch(location,version_id);
  if (select batch_cost from public.production_batches where id=batch) is distinct from 4800::numeric then
    raise exception 'Batch should capture 160 ml at Rp30/ml';
  end if;
  perform public.record_operator_stock_movement(location,gen_random_uuid(),'receive',ingredient,1000,null,null,actor,40000);
  sale_id := (public.record_operator_sale(location,recipe,1,'cash',gen_random_uuid(),8000)->>'sale_id')::uuid;
  if (select cogs from public.sales where id=sale_id) is distinct from 1800::numeric
    or (select cost_complete from public.sales where id=sale_id) is distinct from true
    or (select batch_cost from public.production_batches where id=batch) is distinct from 4800::numeric
    or app.effective_item_cost(location,ingredient,10) is distinct from 40::numeric then
    raise exception 'Sale must use FIFO batch cost plus current cup and lid costs and preserve earlier batch HPP';
  end if;
end $$;
rollback;
