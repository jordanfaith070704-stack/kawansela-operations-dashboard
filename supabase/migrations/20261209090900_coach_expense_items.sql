-- Legacy plans carry just the monthly total. New plans may also carry the
-- individual monthly costs used to reach it.
create function app.valid_coach_expense_items(p_plan jsonb)
returns boolean language plpgsql immutable strict set search_path = pg_catalog as $$
declare
  items jsonb;
  item jsonb;
  total numeric := 0;
  decimal_pattern constant text := '^[0-9]{1,12}([.][0-9]{1,9})?$';
begin
  if not (p_plan ? 'expenseItems') then return true; end if;
  items := p_plan->'expenseItems';
  if jsonb_typeof(items) is distinct from 'array'
    or jsonb_typeof(p_plan->'expenses') is distinct from 'string'
    or (p_plan->>'expenses') !~ decimal_pattern then
    return false;
  end if;
  if jsonb_array_length(items) = 0 then return p_plan->>'expenses' = '0'; end if;

  for item in select value from jsonb_array_elements(items) loop
    if jsonb_typeof(item) is distinct from 'object'
      or jsonb_typeof(item->'id') is distinct from 'string'
      or length(item->>'id') > 80 or (item->>'id') !~ '[^[:space:]]'
      or jsonb_typeof(item->'name') is distinct from 'string'
      or length(item->>'name') > 80 or (item->>'name') !~ '[^[:space:]]'
      or jsonb_typeof(item->'amount') is distinct from 'string'
      or (item->>'amount') !~ decimal_pattern then
      return false;
    end if;
    total := total + (item->>'amount')::numeric;
  end loop;
  return total = (p_plan->>'expenses')::numeric
    and (select count(*) = count(distinct ((line->>'id') collate "C"))
      from jsonb_array_elements(items) line);
end $$;
revoke all on function app.valid_coach_expense_items(jsonb) from public, anon, authenticated;

alter table app.coach_simulations add constraint coach_simulation_expense_items_valid
  check (app.valid_coach_expense_items(plan));
