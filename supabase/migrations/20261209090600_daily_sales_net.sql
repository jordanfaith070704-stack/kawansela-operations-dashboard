-- Kasir and the operator home show the same net cups and revenue as the coach.
-- Checkout receipts and the separate cash reconciliation retain their original totals.
create or replace function public.get_operator_daily_sales(p_location_id uuid)
returns table(product_name text, cups bigint, revenue numeric, cash numeric, qris numeric)
language sql stable security invoker set search_path = pg_catalog as $$
  with lines as (
    select coalesce(r.name,'Produk lain') as menu, s.payment_method, net.cups,
      s.total * net.cups / s.quantity as revenue
    from public.locations l
    join public.sales s on s.location_id = l.id
    left join public.recipes r on r.id = s.product_recipe_id
    cross join lateral (
      select greatest(s.quantity - coalesce(sum(rr.quantity),0),0) as cups
      from public.refund_resolutions rr where rr.sale_id = s.id
    ) net
    where l.id = p_location_id and (select app.is_location_member(p_location_id))
      and s.occurred_at >= (date_trunc('day',statement_timestamp() at time zone l.timezone) at time zone l.timezone)
      and s.occurred_at <= statement_timestamp()
  )
  select menu,sum(lines.cups)::bigint,sum(lines.revenue),
    coalesce(sum(lines.revenue) filter (where payment_method = 'cash'),0),
    coalesce(sum(lines.revenue) filter (where payment_method in ('qris_static','qris_provider')),0)
  from lines group by menu order by sum(lines.cups) desc,menu;
$$;
revoke all on function public.get_operator_daily_sales(uuid) from public,anon;
grant execute on function public.get_operator_daily_sales(uuid) to authenticated;
