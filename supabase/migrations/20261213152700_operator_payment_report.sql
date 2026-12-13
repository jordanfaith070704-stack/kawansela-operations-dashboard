-- Keep the operator's payment breakdown, menu totals and chart on one snapshot.
-- Receipt history is paged in the UI and must never be used to infer these totals.
create function public.get_operator_sales_report(p_location_id uuid, p_period text)
returns jsonb language plpgsql stable security invoker set search_path = pg_catalog as $$
declare
  zone_name text;
  local_now timestamp;
  start_at timestamptz;
  report jsonb;
begin
  if auth.uid() is null or p_location_id is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if p_period is null or p_period not in ('day','week','month') then
    raise exception 'invalid period' using errcode = '22023';
  end if;
  select l.timezone into zone_name from public.locations l
    where l.id=p_location_id and (l.is_active or app.is_master()) and l.archived_at is null;
  if zone_name is null then raise exception 'inactive location' using errcode = '42501'; end if;
  local_now := now() at time zone zone_name;
  start_at := (case p_period
    when 'day' then date_trunc('day',local_now)
    when 'week' then date_trunc('day',local_now)-interval '6 days'
    else date_trunc('month',local_now) end) at time zone zone_name;

  with lines as materialized (
    select
      case when p_period='day'
        then to_char(date_trunc('hour',s.occurred_at at time zone zone_name),'YYYY-MM-DD"T"HH24:MI:SS')
        else to_char(s.occurred_at at time zone zone_name,'YYYY-MM-DD') end as bucket,
      case when s.payment_method='cash' then 'cash'
        when s.payment_method in ('qris_static','qris_provider') then 'qris' else 'other' end as method,
      coalesce('order:'||s.operator_order_id::text,substring(s.external_id from '^(.+:receipt:.+):line:.+$'),
        'sale:'||s.id::text) as receipt,
      s.total, s.cogs, s.quantity, net.cups, s.total * net.cups / s.quantity as amount
    from public.sales s
    cross join lateral (
      select greatest(s.quantity - coalesce(sum(rr.quantity),0),0) as cups
        from public.refund_resolutions rr where rr.sale_id=s.id
    ) net
    where s.location_id=p_location_id and s.occurred_at>=start_at and s.occurred_at<=now()
  ), payments as (
    select method, sum(amount) as amount, sum(total) as gross,
      count(distinct receipt) filter (where cups>0) as receipts
    from lines group by method
  ), buckets as (
    -- Keep original transaction values for the existing gross chart and cost report.
    select bucket, sum(total) as revenue, sum(cogs) as cogs, sum(quantity) as cups,
      coalesce(sum(total) filter(where method='cash'),0) as cash,
      coalesce(sum(total) filter(where method='qris'),0) as qris
    from lines group by bucket
  )
  select jsonb_build_object(
    'location',p_location_id, 'period',p_period,
    'products',coalesce((select jsonb_agg(r order by r.cups desc,r.revenue desc,r.product_name)
      from public.get_sales_product_recap(p_location_id,p_period) r),'[]'::jsonb),
    'payments',coalesce((select jsonb_agg(p order by method) from payments p),'[]'::jsonb),
    'buckets',coalesce((select jsonb_agg(b order by bucket) from buckets b),'[]'::jsonb)
  ) into report;
  return report;
end $$;

revoke all on function public.get_operator_sales_report(uuid,text) from public,anon;
grant execute on function public.get_operator_sales_report(uuid,text) to authenticated;
