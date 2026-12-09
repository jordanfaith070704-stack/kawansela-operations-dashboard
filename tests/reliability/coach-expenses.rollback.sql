-- Exercise a legacy scalar, a category breakdown and two editors of one saved plan.
begin;
do $$
declare
  actor_a uuid := gen_random_uuid();
  actor_b uuid := gen_random_uuid();
  loc uuid := gen_random_uuid();
  other_loc uuid := gen_random_uuid();
  simulation uuid := gen_random_uuid();
  legacy jsonb := '{"name":"Kopi uji","price":"10000","goal":"2000000","days":"25","expenses":"950000","lines":[{"name":"Susu","unit":"L","pack":"1","price":"20000","used":"100"}]}';
  detail jsonb := '[{"id":"rent","name":"Sewa","amount":"500000"},{"id":"transport","name":"Transportasi","amount":"400000"},{"id":"custom-tray","name":"Cuci baki","amount":"50000"}]';
  detailed jsonb;
  cleared jsonb;
  malformed jsonb;
  rejected boolean;
  stored jsonb;
begin
  insert into auth.users(id) values(actor_a),(actor_b);
  insert into public.locations(id,code,name,city) values
    (loc,loc::text,'Dapur uji','Uji'),(other_loc,other_loc::text,'Lokasi lain','Uji');
  insert into public.memberships(user_id,location_id,role) values(actor_a,loc,'operator'),(actor_b,loc,'operator');
  perform set_config('request.jwt.claim.sub',actor_a::text,true);
  set local role authenticated;
  if public.save_kawan_coach(loc,simulation,0,legacy) is distinct from 1 then raise exception 'Legacy insert failed'; end if;
  if public.get_kawan_coach(loc)->'saved'->0->'plan' is distinct from legacy then
    raise exception 'Saving an older scalar-only plan changed the old expense value or data shape';
  end if;
  detailed := legacy || jsonb_build_object('expenseItems',detail);
  cleared := legacy || '{"expenses":"0","expenseItems":[]}';
  if public.save_kawan_coach(loc,simulation,1,detailed) is distinct from 2
    or public.save_kawan_coach(loc,simulation,1,detailed) is distinct from 2 then raise exception 'Replay changed the revision'; end if;
  if public.get_kawan_coach(loc)->'saved'->0->'plan' is distinct from detailed then
    raise exception 'Saving or retrying the detailed expenses changed the breakdown or revision';
  end if;
  for malformed in select value from jsonb_array_elements(jsonb_build_array(
    detailed || '{"expenses":"950001"}',
    detailed || '{"expenseItems":{}}',
    detailed || '{"expenseItems":null}',
    detailed || '{"expenseItems":["bad row"]}',
    jsonb_set(detailed,'{expenseItems,0,amount}','"5e5"'),
    jsonb_set(detailed,'{expenseItems,0,amount}','500000'),
    jsonb_set(detailed,'{expenseItems,0,amount}','"-500000"'),
    jsonb_set(detailed,'{expenseItems,0,name}','"  "'),
    jsonb_set(detailed,'{expenseItems,2,id}',to_jsonb(detail->0->>'id')),
    detailed || '{"expenses":"950000","expenseItems":[]}'
  )) loop
    rejected := false;
    begin
      perform public.save_kawan_coach(loc,simulation,2,malformed);
    exception when check_violation then rejected := true; end;
    if not rejected then raise exception 'Accepted invalid expense breakdown: %',malformed->'expenseItems'; end if;
  end loop;
  stored := public.get_kawan_coach(loc)->'saved'->0;
  if stored->'plan' is distinct from detailed or (stored->>'revision')::int is distinct from 2 then
    raise exception 'Rejected edits changed the saved expenses';
  end if;
  perform set_config('request.jwt.claim.sub',actor_b::text,true);
  if public.save_kawan_coach(loc,simulation,2,cleared) is distinct from 3
    or public.save_kawan_coach(loc,simulation,2,cleared) is distinct from 3 then
    raise exception 'Removing all expenses or replaying the edit failed';
  end if;
  perform set_config('request.jwt.claim.sub',actor_a::text,true);
  begin
    perform public.save_kawan_coach(loc,simulation,2,detailed);
    raise exception 'Stale operator edit overwrote the newer empty list';
  exception when raise_exception then if sqlerrm<>'simulation changed' then raise; end if; end;
  if public.get_kawan_coach(loc)->'saved'->0->'plan' is distinct from cleared then
    raise exception 'Zero-expense plan did not round-trip';
  end if;
  begin
    perform public.save_kawan_coach(other_loc,simulation,0,detailed);
    raise exception 'Unrelated operator saved expenses in another location';
  exception when insufficient_privilege then null; end;
  -- Small decimal amounts are added exactly instead of using binary floats.
  detailed := legacy || '{"expenses":"0.30","expenseItems":[{"id":"one","name":"Biaya A","amount":"0.1"},{"id":"two","name":"Biaya B","amount":"0.20"}]}';
  if public.save_kawan_coach(loc,simulation,3,detailed) is distinct from 4 then
    raise exception 'Exact positive decimal sum failed';
  end if;
  reset role;
end $$;
rollback;
