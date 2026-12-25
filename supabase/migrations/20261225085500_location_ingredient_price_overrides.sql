create table app.location_costs(
 location_id uuid references public.locations(id) on delete cascade,
 item_id uuid references public.inventory_items(id),
 price numeric not null check(price>0 and price<=100000000),
 updated_by uuid not null, updated_at timestamptz not null default now(),
 primary key(location_id,item_id));
alter table app.location_costs enable row level security;
revoke all on app.location_costs from public,anon,authenticated;
create or replace function app.effective_item_cost(p_location_id uuid,p_item_id uuid,p_standard_unit_cost numeric) returns numeric language sql stable security definer set search_path='' as $$
 select coalesce((select price from app.location_costs where location_id=p_location_id and item_id=p_item_id),
 (select r.purchase_total/r.quantity from app.operator_stock_movement_requests r
 where r.location_id=p_location_id and r.subject_id=p_item_id and r.purchase_total is not null
 order by r.priced_at desc,r.request_id desc limit 1),p_standard_unit_cost)
 where (select auth.uid()) is not null and app.is_location_member(p_location_id)
$$;
create function public.local_costs(p_location_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or app.is_location_member(p_location_id) is not true or not exists(select from public.locations where id=p_location_id and is_active and archived_at is null) then raise exception 'not authorized'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'unit',i.unit,'standard',i.standard_unit_cost,'manual',c.price::text,'price',coalesce(c.price,b.price,i.standard_unit_cost),'purchase',b.price) order by i.name),'[]'::jsonb)
 from public.inventory_items i left join app.location_costs c on c.location_id=p_location_id and c.item_id=i.id
 left join lateral (select r.purchase_total/r.quantity price from app.operator_stock_movement_requests r where r.location_id=p_location_id and r.subject_id=i.id and r.purchase_total is not null order by r.priced_at desc,r.request_id desc limit 1)b on true
 where i.operator_stock_tracked);
end $$;
create function public.set_local_cost(p_location_id uuid,p_item uuid,p_total numeric,p_size numeric,p_expected numeric) returns void language plpgsql security definer set search_path='' as $$
declare factor int;
begin
 if auth.uid() is null or app.is_location_member(p_location_id) is not true then raise exception 'not authorized'; end if;
 perform 1 from public.locations where id=p_location_id and is_active and archived_at is null for no key update;
 if not found then raise exception 'inactive'; end if;
 select case when name='Premix Krimer' and unit='g' then 2 else 1 end into factor from public.inventory_items where id=p_item and operator_stock_tracked;
 if not found then raise exception 'invalid ingredient'; end if;
 if (select price from app.location_costs where location_id=p_location_id and item_id=p_item) is distinct from p_expected then raise exception 'stale'; end if;
 if p_total is null and p_size is null then
 delete from app.location_costs where location_id=p_location_id and item_id=p_item;
 elsif p_total between 1 and 100000000 and p_size between 1 and 1000000 and trunc(p_total)=p_total and trunc(p_size)=p_size then
 insert into app.location_costs values(p_location_id,p_item,p_total/(p_size*factor),auth.uid(),now())
 on conflict(location_id,item_id) do update set price=excluded.price,updated_by=excluded.updated_by,updated_at=now();
 else raise exception 'invalid price'; end if;
end $$;
revoke all on function public.local_costs(uuid),public.set_local_cost(uuid,uuid,numeric,numeric,numeric) from public,anon;
grant execute on function public.local_costs(uuid),public.set_local_cost(uuid,uuid,numeric,numeric,numeric) to authenticated;