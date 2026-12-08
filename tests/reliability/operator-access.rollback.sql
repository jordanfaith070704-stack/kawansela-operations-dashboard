begin;

insert into auth.users(id) values
 ('00000000-0000-4000-8123-000000000001'),
 ('00000000-0000-4000-8123-000000000002'),
 ('00000000-0000-4000-8123-000000000003');

insert into public.locations(id, code, name, city) values
 ('00000000-0000-4000-8123-000000000005','TEST-ACCESS','Test Gerobak','Singkawang');

insert into public.memberships(user_id,location_id,role) values
 ('00000000-0000-4000-8123-000000000001',null,'master'),
 ('00000000-0000-4000-8123-000000000002','00000000-0000-4000-8123-000000000005','operator'),
 ('00000000-0000-4000-8123-000000000003','00000000-0000-4000-8123-000000000005','location_manager');

insert into public.sales(id,location_id, quantity,total,payment_method,occurred_at)
values ('00000000-0000-4000-8123-000000000020','00000000-0000-4000-8123-000000000005',1,8000,'cash',now());

do $$
declare
  staff uuid := '00000000-0000-4000-8123-000000000002';
  boss uuid := '00000000-0000-4000-8123-000000000001';
  manager uuid := '00000000-0000-4000-8123-000000000003';
  cart uuid := '00000000-0000-4000-8123-000000000005';
  snapshot jsonb;
begin
  select to_jsonb(s) into snapshot from public.sales s where s.location_id=cart;
  if has_function_privilege('anon', 'public.set_operator_access(uuid,uuid,integer,boolean)', 'execute') then
    raise exception 'anonymous mutation exposed';
  end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', staff::text, true);
  if not exists(select 1 from public.sales where location_id=cart) then raise exception 'active operator lost read access'; end if;
  begin
    perform public.set_operator_access(staff,cart,0,true);
    raise exception 'operator changed access';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', boss::text, true);
  if public.set_operator_access(staff,cart,0,true) <> 1 then raise exception 'pause did not version change'; end if;
  if public.set_operator_access(staff,cart,1,true) <> 1 then raise exception 'no-op created another change'; end if;

  perform set_config('request.jwt.claim.sub', staff::text, true);
  if app.is_location_member(cart) or app.has_active_membership() or
    exists(select 1 from public.sales where location_id=cart) or exists(select 1 from public.locations where id=cart) or
    exists(select 1 from public.inventory_items) then raise exception 'disabled operator retained access'; end if;
  if not exists(select 1 from public.memberships where user_id=staff and access_suspended) then
    raise exception 'disabled operator cannot read account status';
  end if;
  begin
    perform public.get_operator_count_plan(cart);
    raise exception 'disabled staff entered stock workflow';
  exception when raise_exception then
    if sqlerrm <> 'not authorized' then raise; end if;
  end;

  perform set_config('request.jwt.claim.sub', manager::text, true);
  if not exists(select 1 from public.sales where location_id=cart) then raise exception 'staff on same cart lost access'; end if;

  perform set_config('request.jwt.claim.sub', boss::text, true);
  begin
    perform public.set_operator_access(staff,cart,0,false);
    raise exception 'previous revision restored access';
  exception when raise_exception then
    if sqlerrm <> 'account access changed' then raise; end if;
  end;
  update public.locations set is_active=false where id=cart;
  begin
    perform public.set_operator_access(staff,cart,1,false);
    raise exception 'inactive gerobak granted';
  exception when raise_exception then
    if sqlerrm <> 'location unavailable' then raise; end if;
  end;
  update public.locations set is_active=true where id=cart;
  if public.set_operator_access(staff,cart,1,false) <> 2 then raise exception 'could not restore access'; end if;

  if (select count(*) from public.audit_logs where location_id=cart and entity_id=staff and actor_id=boss
    and action in ('operator_access_suspended','operator_access_restored')) <> 2 then raise exception 'missing or extra activity'; end if;

  perform set_config('request.jwt.claim.sub', staff::text, true);
  if (select to_jsonb(s) from public.sales s where s.location_id=cart) is distinct from snapshot then
    raise exception 'history different after restoring access';
  end if;
  reset role;
end $$;

rollback;
