-- Match the recipe publisher's lock order before changing recipe versions.
lock table public.recipes in share row exclusive mode;

-- Preserve the original recipe and volume of every historical batch.
alter table public.recipe_versions
  drop constraint recipe_versions_batch_ml_check,
  add constraint recipe_versions_batch_ml_check check (batch_ml in (900, 1200)),
  alter column batch_ml set default 1200;

alter table public.production_batches
  drop constraint production_batches_initial_ml_check,
  drop constraint production_batches_remaining_ml_check,
  add constraint production_batches_initial_ml_check check (initial_ml in (900, 1200)),
  add constraint production_batches_remaining_ml_check check (remaining_ml between 0 and initial_ml),
  alter column initial_ml set default 1200,
  alter column remaining_ml set default 1200;

-- Publish a new version at the same ingredient ratios. The original versions
-- and their cost and usage history remain available to reports and POS.
do $$
declare
  v_recipe record;
  v_version integer;
  v_version_id uuid;
begin
  for v_recipe in
    select r.id, rv.id as old_version_id, rv.batch_ml, rv.serving_ml,
      rv.carry_days, rv.note
    from public.recipes r
    join public.recipe_versions rv on rv.recipe_id = r.id and rv.version = r.active_version
    where rv.batch_ml = 900
    order by r.id
    for update of r
  loop
    select max(version) + 1 into v_version
    from public.recipe_versions where recipe_id = v_recipe.id;

    insert into public.recipe_versions(recipe_id, version, batch_ml, serving_ml, carry_days, note)
    values(v_recipe.id, v_version, 1200, v_recipe.serving_ml, v_recipe.carry_days, v_recipe.note)
    returning id into v_version_id;

    insert into public.recipe_version_lines(recipe_version_id, item_id, quantity)
    select v_version_id, item_id, round(quantity * 1200 / v_recipe.batch_ml, 3)
    from public.recipe_version_lines where recipe_version_id = v_recipe.old_version_id;

    update public.recipes set active_version = v_version where id = v_recipe.id;
  end loop;
end $$;

create or replace function public.create_production_batch(
  p_location_id uuid,
  p_recipe_version_id uuid,
  p_produced_at timestamptz default now()
) returns uuid
language plpgsql security definer set search_path = public, auth as $$
declare
  v_batch uuid;
  v_recipe public.recipe_versions%rowtype;
  v_cost numeric(14,2) := 0;
  v_line record;
  v_line_count integer := 0;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized';
  end if;
  if p_produced_at is null or p_produced_at > now() + interval '5 minutes' then
    raise exception 'production time cannot be in the future';
  end if;

  select rv.* into v_recipe
  from public.recipe_versions rv
  join public.recipes r on r.id = rv.recipe_id
  where rv.id = p_recipe_version_id
    and rv.version = r.active_version
  for share of rv, r;
  if not found then
    raise exception 'only the active Master Recipe version can be produced';
  end if;

  -- Create first so every exact raw-material movement has a durable source.
  insert into public.production_batches(
    location_id, recipe_version_id, produced_at, use_by, initial_ml, remaining_ml, batch_cost, created_by
  ) values (
    p_location_id, p_recipe_version_id, p_produced_at,
    p_produced_at + make_interval(days => v_recipe.carry_days),
    v_recipe.batch_ml, v_recipe.batch_ml, 0, auth.uid()
  ) returning id into v_batch;

  for v_line in
    select l.item_id, l.quantity, i.standard_unit_cost
    from public.recipe_version_lines l
    join public.inventory_items i on i.id = l.item_id
    where l.recipe_version_id = p_recipe_version_id
    order by l.item_id
  loop
    v_line_count := v_line_count + 1;
    perform 1 from public.location_inventory
      where location_id = p_location_id and item_id = v_line.item_id
        and quantity >= v_line.quantity
      for update;
    if not found then
      raise exception 'insufficient inventory for recipe item %', v_line.item_id;
    end if;
    update public.location_inventory
      set quantity = quantity - v_line.quantity, updated_at = now()
      where location_id = p_location_id and item_id = v_line.item_id;
    insert into public.inventory_movements(
      location_id, item_id, quantity, movement_type, source_type, source_id, note, created_by
    ) values (
      p_location_id, v_line.item_id, -v_line.quantity, 'production_use',
      'production_batch', v_batch, format('%s ml production', v_recipe.batch_ml), auth.uid()
    );
    v_cost := v_cost + v_line.quantity * v_line.standard_unit_cost;
  end loop;
  if v_line_count = 0 then
    raise exception 'active recipe has no ingredient lines';
  end if;

  update public.production_batches set batch_cost = v_cost where id = v_batch;
  return v_batch;
end $$;

create or replace function public.publish_recipe_version(
  p_recipe_id uuid,
  p_name text,
  p_selling_price numeric,
  p_carry_days integer,
  p_note text,
  p_lines jsonb
) returns uuid
language plpgsql security definer set search_path = public, auth as $$
declare
  v_recipe_id uuid;
  v_version integer;
  v_version_id uuid;
  v_line jsonb;
begin
  if auth.uid() is null or not app.is_master() then raise exception 'not authorized'; end if;
  if trim(p_name)='' or p_selling_price<0 or p_carry_days<0 or p_carry_days>7 then raise exception 'invalid recipe'; end if;
  if jsonb_typeof(coalesce(p_lines,'[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_lines,'[]'::jsonb))=0 then
    raise exception 'recipe requires ingredients';
  end if;
  if exists(
    select 1 from jsonb_array_elements(p_lines) line
    group by line->>'item_id' having count(*) > 1
  ) then raise exception 'recipe contains duplicate ingredients'; end if;

  if p_recipe_id is null then
    insert into public.recipes(name,selling_price,active_version)
      values(trim(p_name),p_selling_price,1) returning id into v_recipe_id;
    v_version:=1;
  else
    select id into v_recipe_id from public.recipes where id=p_recipe_id for update;
    if not found then raise exception 'recipe not found'; end if;
    select coalesce(max(version),0)+1 into v_version from public.recipe_versions where recipe_id=v_recipe_id;
    update public.recipes set name=trim(p_name),selling_price=p_selling_price,active_version=v_version where id=v_recipe_id;
  end if;
  insert into public.recipe_versions(recipe_id,version,batch_ml,serving_ml,carry_days,note,published_by)
    values(v_recipe_id,v_version,1200,150,p_carry_days,trim(p_note),auth.uid()) returning id into v_version_id;
  for v_line in select * from jsonb_array_elements(p_lines) loop
    if not exists(select 1 from public.inventory_items where id=(v_line->>'item_id')::uuid) then
      raise exception 'recipe item not found';
    end if;
    insert into public.recipe_version_lines(recipe_version_id,item_id,quantity)
      values(v_version_id,(v_line->>'item_id')::uuid,(v_line->>'quantity')::numeric);
  end loop;
  insert into public.audit_logs(actor_id,action,entity_type,entity_id,after_data)
    values(auth.uid(),'PUBLISH','recipe_version',v_version_id,jsonb_build_object('recipe_id',v_recipe_id,'version',v_version));
  return v_recipe_id;
end $$;
revoke all on function public.publish_recipe_version(uuid,text,numeric,integer,text,jsonb) from public, anon;
grant execute on function public.publish_recipe_version(uuid,text,numeric,integer,text,jsonb) to authenticated;

-- Keep the four-argument RPC available for already-open sessions. New
-- sessions send a request ID so a retry cannot duplicate inventory changes.
create table public.production_requests (
  location_id uuid not null references public.locations(id),
  request_id uuid not null,
  actor_id uuid not null references auth.users(id),
  recipe_version_id uuid not null references public.recipe_versions(id),
  produced_at timestamptz,
  batch_count integer not null check (batch_count between 1 and 50),
  primary key (location_id, request_id)
);
alter table public.production_requests enable row level security;
revoke all on public.production_requests from public, anon, authenticated;

create function public.create_production_batches(
  p_location_id uuid, p_recipe_version_id uuid, p_produced_at timestamptz,
  p_batch_count integer, p_request_id uuid
) returns integer
language plpgsql security definer set search_path = public, auth as $$
declare
  v_request public.production_requests%rowtype;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized';
  end if;

  insert into public.production_requests
    (location_id, request_id, actor_id, recipe_version_id, produced_at, batch_count)
  values
    (p_location_id, p_request_id, auth.uid(), p_recipe_version_id, p_produced_at, p_batch_count)
  on conflict (location_id, request_id) do nothing;

  if found then
    return public.create_production_batches(p_location_id, p_recipe_version_id, coalesce(p_produced_at, now()), p_batch_count);
  end if;

  select * into strict v_request from public.production_requests
  where location_id = p_location_id and request_id = p_request_id;
  if (v_request.actor_id, v_request.recipe_version_id, v_request.produced_at, v_request.batch_count)
      is distinct from (auth.uid(), p_recipe_version_id, p_produced_at, p_batch_count) then
    raise exception 'production request already used';
  end if;
  return v_request.batch_count;
end $$;

revoke all on function public.create_production_batches(uuid,uuid,timestamptz,integer,uuid) from public, anon;
grant execute on function public.create_production_batches(uuid,uuid,timestamptz,integer,uuid) to authenticated;

create function public.discard_remaining_batch(
  p_location_id uuid, p_batch_id uuid, p_reason text
) returns boolean
language plpgsql security definer set search_path = public, auth as $$
declare
  v_batch public.production_batches%rowtype;
begin
  if auth.uid() is null or not app.is_location_member(p_location_id) then
    raise exception 'not authorized';
  end if;
  if p_reason is null or p_reason not in ('expired', 'spill', 'damaged', 'remake') then
    raise exception 'invalid discard reason';
  end if;

  select * into v_batch from public.production_batches
  where id = p_batch_id and location_id = p_location_id for update;
  if not found then
    raise exception 'batch not found';
  end if;
  if v_batch.status not in ('open', 'expired') or v_batch.remaining_ml <= 0 then
    return false;
  end if;
  if p_reason = 'expired' and v_batch.status <> 'expired' and v_batch.use_by > now() then
    raise exception 'batch has not expired';
  end if;

  perform public.record_batch_waste(p_location_id, p_batch_id, v_batch.remaining_ml, now(), p_reason);
  return true;
end $$;

revoke all on function public.discard_remaining_batch(uuid,uuid,text) from public, anon;
grant execute on function public.discard_remaining_batch(uuid,uuid,text) to authenticated;

create function public.get_operator_drink_stock(p_location_id uuid)
returns table (
  recipe_id uuid, name text, recipe_version_id uuid, recipe_version integer,
  batch_count integer, partial_batch_count integer,
  ready_cups integer, remaining_ml bigint, expired_batch_count integer, future_batch_count integer
)
language sql stable security invoker set search_path = public, auth as $$
  with batches as (
    select rv.recipe_id, b.remaining_ml, b.initial_ml,
      b.status = 'open' and b.produced_at <= now() and b.use_by > now() as ready,
      b.status = 'expired' or b.use_by <= now() as expired,
      b.status = 'open' and b.produced_at > now() and b.use_by > now() as future
    from public.production_batches b
    join public.recipe_versions rv on rv.id = b.recipe_version_id
    where b.location_id = p_location_id
      and b.remaining_ml > 0
      and b.status in ('open', 'expired')
  )
  select r.id, r.name, rv.id, rv.version, count(*) filter (where b.ready)::integer,
    count(*) filter (where b.ready and b.remaining_ml < b.initial_ml)::integer,
    (coalesce(sum(b.remaining_ml) filter (where b.ready), 0) / rv.serving_ml)::integer,
    coalesce(sum(b.remaining_ml) filter (where b.ready), 0),
    count(*) filter (where b.expired)::integer,
    count(*) filter (where b.future)::integer
  from public.recipes r
  join public.recipe_versions rv on rv.recipe_id = r.id and rv.version = r.active_version
  left join batches b on b.recipe_id = r.id
  where (select app.is_location_member(p_location_id))
  group by r.id, r.name, rv.id, rv.version, rv.serving_ml
  order by r.name;
$$;

revoke all on function public.get_operator_drink_stock(uuid) from public, anon;
grant execute on function public.get_operator_drink_stock(uuid) to authenticated;

-- Use the location's business day and the same gross sales basis as the
-- existing operator sales rollup, with product names for the home screen.
create function public.get_operator_daily_sales(p_location_id uuid)
returns table (product_name text, cups bigint, revenue numeric, cash numeric, qris numeric)
language sql stable security invoker set search_path = public, auth as $$
  select coalesce(r.name, 'Produk lain'), sum(s.quantity),
    sum(s.total),
    coalesce(sum(s.total) filter (where s.payment_method = 'cash'), 0),
    coalesce(sum(s.total) filter (where s.payment_method in ('qris_static', 'qris_provider')), 0)
  from public.locations l
  join public.sales s on s.location_id = l.id
  left join public.recipes r on r.id = s.product_recipe_id
  where l.id = p_location_id
    and (select app.is_location_member(p_location_id))
    and s.occurred_at >= (date_trunc('day', now() at time zone l.timezone) at time zone l.timezone)
    and s.occurred_at <= now()
  group by 1
  order by sum(s.quantity) desc, 1;
$$;

revoke all on function public.get_operator_daily_sales(uuid) from public, anon;
grant execute on function public.get_operator_daily_sales(uuid) to authenticated;
