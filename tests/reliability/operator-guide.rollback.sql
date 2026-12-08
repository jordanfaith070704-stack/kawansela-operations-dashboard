begin;

do $$
declare
  operator_id uuid := gen_random_uuid();
  manager_id uuid := gen_random_uuid();
  master_id uuid := gen_random_uuid();
  cart uuid := gen_random_uuid();
  saved boolean;
begin
  insert into auth.users(id) values (operator_id), (manager_id), (master_id);
  insert into public.locations(id, code, name, city) values (cart, 'TEST-GUIDE', 'Gerobak Uji', 'Singkawang');
  insert into public.memberships(user_id, location_id, role) values
    (operator_id, cart, 'operator'), (manager_id, cart, 'location_manager'), (master_id, null, 'master');

  if (select count(*) from public.operator_guide_status where user_id in (operator_id, manager_id) and pending) <> 2
    or exists (select 1 from public.operator_guide_status where user_id = master_id) then
    raise exception 'incorrect initial enrollment';
  end if;
  if has_table_privilege('anon', 'public.operator_guide_status', 'select')
    or has_table_privilege('authenticated', 'public.operator_guide_status', 'insert, delete')
    or has_column_privilege('authenticated', 'public.operator_guide_status', 'user_id', 'update') then
    raise exception 'unexpected guide privileges';
  end if;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', operator_id::text, true);
  if (select count(*) from public.operator_guide_status) <> 1 then raise exception 'guide owner isolation'; end if;
  update public.operator_guide_status set pending = false where user_id = manager_id;
  if found then raise exception 'updated another account'; end if;
  update public.operator_guide_status set pending = false where user_id = operator_id returning pending into saved;
  if saved is distinct from false then raise exception 'guide completion did not persist'; end if;
  update public.operator_guide_status set pending = false where user_id = operator_id returning pending into saved;
  if saved is distinct from false then raise exception 'guide completion retry failed'; end if;
  begin
    update public.operator_guide_status set pending = true where user_id = operator_id;
    raise exception 'operator could reopen automatic onboarding';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', master_id::text, true);
  if exists (select 1 from public.operator_guide_status) then raise exception 'master enrolled or read an operator guide'; end if;
  update public.memberships set access_suspended = true where user_id = manager_id;
  perform set_config('request.jwt.claim.sub', manager_id::text, true);
  update public.operator_guide_status set pending = false where user_id = manager_id;
  if found then raise exception 'suspended operator could finish guide'; end if;
  reset role;

  delete from public.memberships where user_id = operator_id;
  insert into public.memberships(user_id, location_id, role) values (operator_id, cart, 'location_manager');
  if (select pending from public.operator_guide_status where user_id = operator_id) is distinct from false then
    raise exception 'reassignment reset the guide';
  end if;
  update public.locations set is_active = false where id = cart;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', operator_id::text, true);
  if exists (select 1 from public.operator_guide_status) then raise exception 'inactive cart saw the guide'; end if;
  reset role;
end $$;

rollback;
