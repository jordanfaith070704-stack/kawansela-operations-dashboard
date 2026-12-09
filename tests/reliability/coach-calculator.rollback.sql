begin;
do $$
declare
  actor uuid:=gen_random_uuid(); loc uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); sim uuid:=gen_random_uuid();
  draft jsonb:='{"name":"Kopi susu","price":"12000","goal":"3247387","days":"26","expenses":"500000","lines":[{"name":"Susu","unit":"L","pack":"1","price":"20000","used":"100"}]}';
begin
  insert into auth.users(id) values(actor);
  insert into public.locations(id,code,name,city) values(loc,loc::text,'Lokasi A','Singkawang'),(other,other::text,'Lokasi B','Pontianak');
  insert into public.memberships(user_id,location_id,role) values(actor,loc,'operator');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  set local role authenticated;
  if public.save_kawan_coach(loc,sim,0,draft)<>1 or public.save_kawan_coach(loc,sim,0,draft)<>1
    then raise exception 'retry changed revision'; end if;
  if public.get_kawan_coach(loc)->'saved'->0->'plan' is distinct from draft then raise exception 'saved plan missing'; end if;
  if public.save_kawan_coach(loc,sim,1,draft||'{"price":"15000"}')<>2 then raise exception 'edit lost'; end if;
  begin
    perform public.save_kawan_coach(loc,sim,1,draft||'{"price":"17000"}');
    raise exception 'accepted stale version';
  exception when others then if sqlerrm<>'simulation changed' then raise; end if; end;
  begin
    perform public.get_kawan_coach(other); raise exception 'foreign location read';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_kawan_coach(other,sim,0,draft); raise exception 'foreign location write';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_kawan_coach(loc,sim,2,jsonb_set(draft,'{lines,0,pack}','"0"'));
    raise exception 'zero purchase pack accepted';
  exception when others then if sqlerrm<>'invalid quantity' then raise; end if; end;
  reset role;
end $$;
rollback;
