-- One snapshot for the active carts. Drink portions are rounded per recipe and
-- the available cup/lid pairs are shared by every menu on the same cart.
create function public.get_master_cart_overview()
returns table (
  location_id uuid, code text, name text, city text,
  sold_cups bigint, revenue numeric, drink_portions bigint, cups_available numeric, lids_available numeric,
  close_date date, cash_variance numeric, qris_variance numeric, close_invalidated boolean
)
language plpgsql stable security invoker set search_path = '' as $$
begin
  if (select auth.uid()) is null or not (select app.is_master()) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  return query
  select l.id, l.code, l.name, l.city,
    sales.cups, sales.revenue, drinks.portions, packaging.cups, packaging.lids,
    closing.business_date, closing.cash_variance, closing.qris_variance, closing.invalidated_at is not null
  from public.locations l
  cross join lateral (
    select coalesce(sum(s.quantity), 0)::bigint as cups, coalesce(sum(s.total), 0) as revenue
    from public.sales s
    where s.location_id = l.id and s.occurred_at <= now()
      and s.occurred_at >= (date_trunc('day', now() at time zone l.timezone) at time zone l.timezone)
  ) sales
  cross join lateral (
    select coalesce(sum(d.ready_cups), 0)::bigint as portions from public.get_operator_drink_stock(l.id) d
  ) drinks
  cross join lateral (
    select coalesce(floor(max(i.quantity) filter (where item.sku = 'CUP-12OZ')), 0) as cups,
           coalesce(floor(max(i.quantity) filter (where item.sku = 'LID-12OZ')), 0) as lids
    from public.location_inventory i join public.inventory_items item on item.id = i.item_id
    where i.location_id = l.id and item.sku in ('CUP-12OZ', 'LID-12OZ')
  ) packaging
  left join lateral (
    select c.business_date, c.cash_variance, c.qris_variance, c.invalidated_at
    from public.daily_reconciliations c
    where c.location_id = l.id and c.closed_at is not null
      and (c.invalidated_at is not null or c.cash_variance <> 0 or c.qris_variance <> 0)
    order by c.business_date desc limit 1
  ) closing on true
  where l.is_active and l.archived_at is null
  order by l.code;
end
$$;
revoke all on function public.get_master_cart_overview() from public, anon;
grant execute on function public.get_master_cart_overview() to authenticated;
