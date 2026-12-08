-- Every payment change is attributable to a person and to the exact receipt.
-- Checkout request/response snapshots stay immutable for delayed retries.
create table public.receipt_payment_corrections (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id),
  receipt_id uuid not null,
  sale_id uuid not null references public.sales(id),
  business_date date not null,
  previous_method public.payment_method not null check (previous_method in ('cash','qris_static')),
  payment_method public.payment_method not null check (payment_method in ('cash','qris_static') and payment_method <> previous_method),
  total numeric not null check (total >= 0),
  reason text not null check (length(btrim(reason)) between 1 and 500),
  actor_id uuid not null references auth.users(id),
  actor_name text not null,
  corrected_at timestamptz not null default clock_timestamp(),
  after_close boolean not null,
  request_id uuid not null,
  previous_correction_id uuid references public.receipt_payment_corrections(id),
  revision integer not null check (revision > 0),
  unique (location_id, receipt_id, revision),
  unique (location_id, request_id)
);
create index receipt_payment_corrections_recent_idx on public.receipt_payment_corrections(corrected_at desc);
alter table public.receipt_payment_corrections enable row level security;
revoke all on public.receipt_payment_corrections from public, anon, authenticated;
grant select on public.receipt_payment_corrections to authenticated;
create policy "read payment corrections for assigned cart" on public.receipt_payment_corrections
  for select to authenticated using ((select app.is_location_member(location_id)));

-- Resolve a selected line using the native checkout ledger, never by an
-- editable receipt label or by a list of lines supplied by the client.
create function app.native_receipt_payment(p_location_id uuid,p_sale_id uuid)
returns table(receipt_id uuid, sale_ids uuid[], method public.payment_method, total numeric, occurred_at timestamptz)
language sql stable set search_path = '' as $$
  with target as (
    select s.id,s.operator_order_id from public.sales s
    join public.operator_sale_requests sr on sr.location_id=s.location_id and sr.sale_id=s.id
    where s.id=p_sale_id and s.location_id=p_location_id
  )
  select coalesce(t.operator_order_id,t.id), array_agg(s.id order by s.id),
    min(s.payment_method::text)::public.payment_method,sum(s.total),min(s.occurred_at)
  from target t
  join public.sales s on s.location_id=p_location_id and (
    (t.operator_order_id is null and s.id=t.id) or s.operator_order_id=t.operator_order_id
  )
  group by t.id,t.operator_order_id
  having bool_and(s.source='manual' and s.payment_method in ('cash','qris_static'))
    and count(distinct s.payment_method)=1 and count(distinct s.occurred_at)=1
$$;
revoke all on function app.native_receipt_payment(uuid,uuid) from public, anon, authenticated;

create function app.receipt_correction_summary(c public.receipt_payment_corrections)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',c.id,'receipt_id',c.receipt_id,'previous_method',c.previous_method,
    'payment_method',c.payment_method,'reason',c.reason,'actor_name',c.actor_name,
    'corrected_at',c.corrected_at,'after_close',c.after_close)
$$;
revoke all on function app.receipt_correction_summary(public.receipt_payment_corrections) from public, anon, authenticated;

create function public.get_receipt_payment_details(p_location_id uuid,p_sale_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_target record;
  v_active boolean;
  v_timezone text;
  v_closed boolean;
  v_history jsonb;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then raise exception 'not authorized'; end if;
  select * into v_target from app.native_receipt_payment(p_location_id,p_sale_id);
  if not found then raise exception 'receipt not eligible'; end if;

  select l.is_active and l.archived_at is null,l.timezone into v_active,v_timezone
  from public.locations l where l.id=p_location_id;
  select exists(select 1 from public.daily_reconciliations dr where dr.location_id=p_location_id
    and dr.business_date=(v_target.occurred_at at time zone v_timezone)::date and dr.closed_at is not null)
    into v_closed;
  select coalesce(jsonb_agg(app.receipt_correction_summary(c) order by c.revision desc),'[]'::jsonb)
  into v_history from public.receipt_payment_corrections c
  where c.location_id=p_location_id and c.receipt_id=v_target.receipt_id;
  return jsonb_build_object('receipt_id',v_target.receipt_id,'payment_method',v_target.method,
    'is_closed',v_closed,'can_correct',v_active and (not v_closed or app.is_master()),
    'latest_correction_id',v_history->0->'id','history',v_history);
end $$;
revoke all on function public.get_receipt_payment_details(uuid,uuid) from public, anon;
grant execute on function public.get_receipt_payment_details(uuid,uuid) to authenticated;

create function public.correct_receipt_payment(
  p_location_id uuid, p_sale_id uuid, p_expected_method text, p_payment_method text,
  p_reason text, p_request_id uuid, p_expected_correction_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_active boolean;
  v_timezone text;
  v_business_date date;
  v_target record;
  v_correction public.receipt_payment_corrections%rowtype;
  v_previous_id uuid;
  v_previous_revision integer;
  v_reason text := regexp_replace(p_reason, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  v_actor_name text;
  v_closed boolean;
  v_close public.daily_reconciliations%rowtype;
  v_expected_cash numeric;
  v_expected_qris numeric;
begin
  if v_actor is null or not app.is_location_member(p_location_id) then raise exception 'not authorized'; end if;
  if p_sale_id is null or p_request_id is null or p_expected_method is null or p_payment_method is null
    or p_expected_method not in ('cash','qris_static') or p_payment_method not in ('cash','qris_static')
    or p_expected_method=p_payment_method or v_reason is null or length(v_reason) not between 1 and 500 then
    raise exception 'invalid payment correction';
  end if;

  -- Close, cashier writes, and corrections serialize by cart. A closed day
  -- retains its original actual money, closing notes, date and operator.
  select l.is_active and l.archived_at is null,l.timezone into v_active,v_timezone
  from public.locations l where l.id=p_location_id for no key update;
  if not found then raise exception 'location is not active'; end if;
  select case when nullif(btrim(m.display_name),'') is not null then m.display_name
    when m.role='master' then 'Master' else 'Operator' end into v_actor_name
  from public.memberships m where m.user_id=v_actor and (m.location_id=p_location_id or m.role='master')
  for share;
  if not found then raise exception 'not authorized'; end if;

  select * into v_target from app.native_receipt_payment(p_location_id,p_sale_id);
  if not found then raise exception 'receipt not eligible'; end if;
  select * into v_correction from public.receipt_payment_corrections
  where location_id=p_location_id and request_id=p_request_id;
  if found then
    if v_correction.actor_id<>v_actor or v_correction.receipt_id<>v_target.receipt_id
      or v_correction.previous_method::text<>p_expected_method or v_correction.payment_method::text<>p_payment_method
      or v_correction.previous_correction_id is distinct from p_expected_correction_id or v_correction.reason<>v_reason then
      raise exception 'correction request already used';
    end if;
    return app.receipt_correction_summary(v_correction);
  end if;
  if not v_active then raise exception 'location is not active'; end if;

  v_business_date := (v_target.occurred_at at time zone v_timezone)::date;
  select * into v_close from public.daily_reconciliations d where d.location_id=p_location_id
    and d.business_date=v_business_date and d.closed_at is not null for update;
  v_closed := found;
  if v_closed and not app.is_master() then raise exception 'closed day requires master'; end if;

  select id,revision into v_previous_id,v_previous_revision from public.receipt_payment_corrections
  where location_id=p_location_id and receipt_id=v_target.receipt_id order by revision desc limit 1;
  if v_previous_id is distinct from p_expected_correction_id or v_target.method::text<>p_expected_method then
    raise exception 'receipt changed';
  end if;

  update public.sales set payment_method=p_payment_method::public.payment_method
  where location_id=p_location_id and id=any(v_target.sale_ids);

  if v_closed then
    select coalesce(sum(s.total) filter (where s.payment_method='cash'),0)
      +v_close.opening_cash+v_close.cash_income_total-v_close.cash_expense_total+v_close.other_cash_in-v_close.cash_refund,
      coalesce(sum(s.total) filter (where s.payment_method in ('qris_static','qris_provider')),0)
    into v_expected_cash,v_expected_qris from public.sales s where s.location_id=p_location_id
      and s.occurred_at >= (v_business_date::timestamp at time zone v_timezone)
      and s.occurred_at < ((v_business_date+1)::timestamp at time zone v_timezone);
    update public.daily_reconciliations set expected_cash=v_expected_cash,expected_qris=v_expected_qris,
      cash_variance=actual_cash-v_expected_cash,qris_variance=actual_qris-v_expected_qris
    where location_id=p_location_id and business_date=v_business_date;
    -- The existing reconciliation audit trigger stores the before/after
    -- statement, including actuals. Preserve any separate late-sale flag.
  end if;

  insert into public.receipt_payment_corrections(location_id,receipt_id,sale_id,business_date,
    previous_method,payment_method,total,reason,actor_id,actor_name,after_close,request_id,previous_correction_id,revision)
  values (p_location_id,v_target.receipt_id,p_sale_id,v_business_date,
    v_target.method,p_payment_method::public.payment_method,v_target.total,v_reason,v_actor,v_actor_name,
    v_closed,p_request_id,v_previous_id,coalesce(v_previous_revision,0)+1)
  returning * into v_correction;
  insert into public.audit_logs(location_id,actor_id,action,entity_type,entity_id,after_data)
  values(p_location_id,v_actor,'CORRECT_PAYMENT','receipt_payment_corrections',v_correction.id,
    app.receipt_correction_summary(v_correction));
  return app.receipt_correction_summary(v_correction);
end $$;

revoke all on function public.correct_receipt_payment(uuid,uuid,text,text,text,uuid,uuid) from public, anon;
grant execute on function public.correct_receipt_payment(uuid,uuid,text,text,text,uuid,uuid) to authenticated;
