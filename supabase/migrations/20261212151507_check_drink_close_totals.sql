-- Compare the amounts shown to the operator with the exact same locked
-- reconciliation used for the write. Keep the original RPC for older clients.
create function public.close_operator_drink_day_checked(
  p_location_id uuid, p_business_date date, p_opening_cash numeric,
  p_actual_cash numeric, p_actual_qris numeric, p_other_cash_in numeric,
  p_cash_refund numeric, p_note text, p_drink_counts jsonb, p_request_id uuid,
  p_expected_cash numeric, p_expected_qris numeric
) returns public.daily_reconciliations
language plpgsql security invoker set search_path = pg_catalog as $$
declare
  saved public.daily_reconciliations%rowtype;
begin
  if p_expected_cash is null or p_expected_qris is null then
    raise exception 'cash totals changed';
  end if;

  begin
    saved := public.close_operator_drink_day(
      p_location_id, p_business_date, p_opening_cash, p_actual_cash, p_actual_qris,
      p_other_cash_in, p_cash_refund, p_note, p_drink_counts, p_request_id
    );
  exception when raise_exception then
    -- If the preview matched, the operator had no reason to enter a note.
    -- A difference that first appeared on the server needs a fresh preview.
    if sqlerrm = 'explain cash or QRIS difference'
      and p_actual_cash = round(p_expected_cash, 2)
      and p_actual_qris = round(p_expected_qris, 2) then
      raise exception 'cash totals changed';
    end if;
    raise;
  end;

  -- An exception rolls back the opening float, counts, closure and request ID.
  -- An exact retry receives the original response even after a later correction.
  if saved.expected_cash is distinct from round(p_expected_cash, 2)
    or saved.expected_qris is distinct from round(p_expected_qris, 2) then
    raise exception 'cash totals changed';
  end if;
  return saved;
end $$;

revoke all on function public.close_operator_drink_day_checked(
  uuid,date,numeric,numeric,numeric,numeric,numeric,text,jsonb,uuid,numeric,numeric
) from public, anon;
grant execute on function public.close_operator_drink_day_checked(
  uuid,date,numeric,numeric,numeric,numeric,numeric,text,jsonb,uuid,numeric,numeric
) to authenticated;
