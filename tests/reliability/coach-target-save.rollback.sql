-- The operator can save a target while prices are unknown, then complete HPP
-- through the ordinary recipe editor. No incomplete recipe is accepted there.
begin;
do $$
declare
  actor uuid:=gen_random_uuid(); loc uuid:=gen_random_uuid(); another uuid:=gen_random_uuid();
  plan_id uuid:=gen_random_uuid(); recipe uuid:=gen_random_uuid(); version_id uuid:=gen_random_uuid();
  target jsonb:='{"goal":"3000000","days":"26","expenses":"0","expenseItems":[],"targetBasis":"manual","targetMargin":"5000"}';
  result jsonb; saved jsonb; full_recipe jsonb; new_target jsonb; patch jsonb;
begin
  insert into auth.users(id,email) values(actor,actor||'@example.invalid');
  insert into public.locations(id,code,name,city) values(loc,loc::text,'A','A'),(another,another::text,'B','B');
  insert into public.memberships(user_id,location_id,role) values(actor,loc,'operator');
  insert into public.recipes(id,name,selling_price) values(recipe,recipe::text,8000);
  insert into public.recipe_versions(id,recipe_id,version,batch_ml,serving_ml,note) values(version_id,recipe,1,1200,150,'Uji');
  perform set_config('request.jwt.claim.sub',actor::text,true); set local role authenticated;
  begin
    perform public.save_kawan_coach_target(another,plan_id,0,target,recipe);
    raise exception 'foreign location accepted';
  exception when insufficient_privilege then null; end;

  result:=public.save_kawan_coach_target(loc,plan_id,0,target,recipe);
  saved:=result->'plan';
  if (result->>'revision')::int<>1 or saved->'lines'<>'[]'::jsonb or saved->>'recipeId'<>recipe::text
    or saved->>'name'<>recipe::text or (saved->>'price')::numeric<>8000 or saved->>'targetMargin'<>'5000' then
    raise exception 'incorrect target-only draft: %',result;
  end if;
  if public.save_kawan_coach_target(loc,plan_id,0,target,recipe) is distinct from result then raise exception 'retry changed draft'; end if;
  if public.get_kawan_coach(loc)->'saved'->0->'plan' is distinct from saved then raise exception 'target unavailable after reload'; end if;
  begin
    perform public.save_kawan_coach(loc,plan_id,1,saved); raise exception 'incomplete recipe accepted';
  exception when others then if sqlerrm<>'invalid simulation inputs' then raise; end if; end;

  for patch in select value from jsonb_array_elements('[
    {"targetMargin":"0"},{"targetMargin":"4.5"},{"targetMargin":"1000000000000"},{"targetBasis":"invalid"},
    {"days":"32"},{"goal":"0"},{"mixCounts":{"a":"-2"}},{"expenses":"5"},{"name":"override"},
    {"lines":[{"name":"cup","unit":"pcs","used":"1","pack":"1","price":"1"}]}
  ]'::jsonb) loop
    begin
      perform public.save_kawan_coach_target(loc,plan_id,1,target||patch,recipe);
      raise exception 'target validation failed open: %',patch;
    exception when others then if sqlerrm not in ('invalid target basis','invalid target margin','invalid target mix','invalid target settings') then raise; end if; end;
  end loop;
  begin
    perform public.save_kawan_coach_target(loc,plan_id,1,target-'targetMargin',recipe); raise exception 'missing manual margin accepted';
  exception when others then if sqlerrm<>'invalid target margin' then raise; end if; end;
  result:=public.save_kawan_coach_target(loc,plan_id,1,target||'{"goal":"4000000"}',recipe);
  if (result->>'revision')::int<>2 then raise exception 'target update did not increment revision'; end if;
  begin
    perform public.save_kawan_coach_target(loc,plan_id,1,target||'{"goal":"99999"}',recipe); raise exception 'stale target overwrote existing one';
  exception when others then if sqlerrm<>'simulation changed' then raise; end if; end;

  full_recipe:=result->'plan'||'{"name":"Nama resep tersimpan","price":"10000","lines":[{"name":"Cup","unit":"pcs","pack":"50","price":"20000","used":"1"}]}';
  if public.save_kawan_coach(loc,plan_id,2,full_recipe)<>3 then raise exception 'could not complete recipe'; end if;
  new_target:='{"goal":"4100000","days":"25","expenses":"50000","targetBasis":"mix","mixCounts":{"a":"2"}}';
  saved:=public.save_kawan_coach_target(loc,plan_id,3,new_target,recipe)->'plan';
  if saved->'lines' is distinct from full_recipe->'lines' or saved->>'price'<>'10000'
    or saved->>'name'<>'Nama resep tersimpan' or saved ? 'targetMargin' or saved ? 'expenseItems'
    or saved->'mixCounts' is distinct from new_target->'mixCounts' then raise exception 'target edit altered full recipe or retained stale inputs: %',saved; end if;

  result:=public.save_kawan_coach_target(loc,gen_random_uuid(),0,target);
  if result->'plan'->>'name'<>'Target lokasi' or result->'plan' ? 'recipeId'
    or result->'plan'->'lines'<>'[]'::jsonb then raise exception 'standalone manual draft failed'; end if;
end $$;
rollback;
