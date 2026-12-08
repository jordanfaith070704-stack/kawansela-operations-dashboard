-- Keep one committed receipt for each operator stock action. The cart lock also
-- serializes retries racing the original request before either sees its result.
create table app.operator_stock_movement_requests (
  location_id uuid not null references public.locations(id),
  request_id uuid not null,
  actor_id uuid not null references auth.users(id),
  kind text not null,
  subject_id uuid not null,
  quantity numeric(14,3) not null,
  reference text,
  note text,
  movement_id uuid not null,
  primary key (location_id, request_id)
);
alter table app.operator_stock_movement_requests enable row level security;
revoke all on app.operator_stock_movement_requests from public, anon, authenticated;

create function public.record_operator_stock_movement(
  p_location_id uuid, p_request_id uuid, p_kind text, p_subject_id uuid,
  p_quantity numeric, p_reference text default null, p_note text default null,
  p_expected_actor_id uuid default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_reference text := nullif(btrim(p_reference), '');
  v_note text := nullif(btrim(p_note), '');
  v_previous app.operator_stock_movement_requests%rowtype;
  v_active boolean;
  v_unit text;
  v_result uuid;
begin
  if v_actor is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized';
  end if;
  if p_expected_actor_id is not null and p_expected_actor_id is distinct from v_actor then
    raise exception 'stock account changed' using errcode = '42501';
  end if;
  if p_request_id is null or p_kind is null or p_kind not in ('receive','waste','batch_waste')
    or p_subject_id is null or p_quantity is null or p_quantity <= 0
    or p_quantity > 99999999999.999 or p_quantity <> round(p_quantity, 3)
    or length(v_reference) > 180 or length(v_note) > 1050
    or (p_kind <> 'receive' and (v_reference is not null or v_note is null)) then
    raise exception 'invalid stock movement';
  end if;

  select l.is_active and l.archived_at is null into v_active
  from public.locations l where l.id = p_location_id for no key update;
  if not found then raise exception 'location is not active'; end if;

  select * into v_previous from app.operator_stock_movement_requests
  where location_id = p_location_id and request_id = p_request_id;
  if found then
    if (v_previous.actor_id, v_previous.kind, v_previous.subject_id, v_previous.quantity,
        v_previous.reference, v_previous.note)
      is distinct from (v_actor, p_kind, p_subject_id, p_quantity, v_reference, v_note) then
      raise exception 'stock movement request already used';
    end if;
    return v_previous.movement_id;
  end if;
  if not v_active then raise exception 'location is not active'; end if;

  if p_kind = 'batch_waste' then
    if p_quantity <> trunc(p_quantity) or p_quantity > 2147483647 then
      raise exception 'invalid prepared volume';
    end if;
    v_result := public.record_batch_waste(p_location_id, p_subject_id, p_quantity::integer, now(), v_note);
  else
    select lower(trim(i.unit)) into v_unit from public.inventory_items i
    where i.id = p_subject_id and i.operator_stock_tracked and i.category in ('ingredient','packaging');
    if not found then raise exception 'stock item not found'; end if;
    if v_unit in ('pcs','pc','buah','unit','lembar','cup','lid','botol') and p_quantity <> trunc(p_quantity) then
      raise exception 'stock quantity must be a whole number';
    end if;
    if p_kind = 'receive' then
      v_result := public.receive_inventory(p_location_id, p_subject_id, p_quantity, now(), v_reference, v_note);
    else
      v_result := public.record_inventory_waste(p_location_id, p_subject_id, p_quantity, now(), v_note);
    end if;
  end if;

  insert into app.operator_stock_movement_requests
    (location_id, request_id, actor_id, kind, subject_id, quantity, reference, note, movement_id)
  values (p_location_id, p_request_id, v_actor, p_kind, p_subject_id, p_quantity, v_reference, v_note, v_result);
  return v_result;
end $$;

revoke all on function public.record_operator_stock_movement(uuid,uuid,text,uuid,numeric,text,text,uuid) from public, anon;
grant execute on function public.record_operator_stock_movement(uuid,uuid,text,uuid,numeric,text,text,uuid) to authenticated;
