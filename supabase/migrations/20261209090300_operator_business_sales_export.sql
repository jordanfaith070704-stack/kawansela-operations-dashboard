-- UUID keyset pagination gives each menu line a stable cursor independent of
-- receipt grouping, payment corrections, and the client's local timezone.
create function public.get_operator_business_sales_page(
  p_location_id uuid, p_period_end date, p_after_id uuid default null
) returns table (
  id uuid, receipt text, day date, "time" text, menu text, cups integer,
  revenue numeric, cogs numeric, "refundCups" integer, payment text
) language plpgsql stable security invoker set search_path = pg_catalog as $$
declare
  zone text;
  today_local date;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  select l.timezone into zone from public.locations l
    where l.id = p_location_id and l.is_active and l.archived_at is null;
  if not found then raise exception 'inactive location' using errcode = '42501'; end if;
  today_local := (statement_timestamp() at time zone zone)::date;
  if p_period_end is null or p_period_end >= today_local or not isfinite(p_period_end) then
    raise exception 'choose a completed business date' using errcode = '22023';
  end if;

  return query
  with page as materialized (
    select s.* from public.sales s
    where s.location_id = p_location_id and (p_after_id is null or s.id > p_after_id)
      and s.occurred_at >= ((p_period_end - 6)::timestamp at time zone zone)
      and s.occurred_at < ((p_period_end + 1)::timestamp at time zone zone)
    order by s.id limit 500
  )
  select s.id,coalesce(s.operator_order_id::text,substring(s.external_id from '^(.+):line:'),s.external_id,s.id::text),
    (s.occurred_at at time zone zone)::date,to_char(s.occurred_at at time zone zone,'HH24:MI:SS'),
    coalesce(r.name,'Produk'),greatest(s.quantity - f.returned,0),
    s.total * greatest(s.quantity - f.returned,0) / s.quantity,
    case when s.cost_complete is true and s.cogs > 0 then greatest(0,s.cogs - f.restored_cost) end,
    f.returned,s.payment_method::text
  from page s left join public.recipes r on r.id = s.product_recipe_id
  cross join lateral (
    select coalesce(sum(rr.quantity),0)::integer as returned,
      coalesce(sum(rr.cogs) filter (where rr.inventory_effect = 'restored'),0) as restored_cost
    from public.refund_resolutions rr where rr.sale_id = s.id
  ) f
  order by s.id;
end $$;
revoke all on function public.get_operator_business_sales_page(uuid,date,uuid) from public,anon;
grant execute on function public.get_operator_business_sales_page(uuid,date,uuid) to authenticated;
