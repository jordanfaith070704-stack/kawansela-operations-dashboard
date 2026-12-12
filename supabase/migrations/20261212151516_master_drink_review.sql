-- Preserve the existing cash alert (which can be older than the last close).
-- Only the most recent finished day can generate a new drink alert.
create function public.get_master_cart_reviews()
returns table (
  location_id uuid, code text, name text, city text,
  sold_cups bigint, revenue numeric, drink_portions bigint, cups_available numeric, lids_available numeric,
  close_date date, cash_variance numeric, qris_variance numeric, close_invalidated boolean,
  drink_close_date date, drink_discrepancies integer
)
language plpgsql stable security definer set search_path = pg_catalog as $$
begin
  if auth.uid() is null or not app.is_master() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  return query
  select cart.*, saved.business_date,
    case when saved.business_date is not null then (
      select count(*)::integer
      from jsonb_array_elements(saved.drinks) as item(drink)
      where (item.drink->>'variance_cups')::integer <> 0
    ) end
  from public.get_master_cart_overview() cart
  left join lateral (
    select d.business_date
    from public.daily_reconciliations d
    where d.location_id = cart.location_id and d.closed_at is not null
    order by d.business_date desc limit 1
  ) latest on true
  left join app.operator_drink_closes saved
    on saved.location_id = cart.location_id and saved.business_date = latest.business_date
    and saved.response is not null
  order by cart.code;
end $$;

revoke all on function public.get_master_cart_reviews() from public, anon;
grant execute on function public.get_master_cart_reviews() to authenticated;
