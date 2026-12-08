-- Back existing and future carts with the same ingredient catalogue.
alter table public.inventory_items
  add column if not exists operator_default_stock boolean not null default true;

do $$
declare
  v_ingredient record;
  v_item_id uuid;
begin
  for v_ingredient in
    select *
    from (values
      ('SUSU', 'Susu', 'ml', 'L',
        array['susu','susu uht','susu cair','susu full cream','uht milk','milk']),
      ('NUTELLA', 'Nutella', 'g', null,
        array['nutella','nutella spread','selai nutella','nutella ferrero','ferrero nutella']),
      ('SIRUP-GULA-AREN', 'Sirup Gula Aren', 'ml', 'L',
        array['sirup gula aren','gula aren cair','gula aren sirup','sirup aren','aren syrup','palm sugar syrup'])
    ) as ingredients(sku, name, unit, operator_unit, aliases)
  loop
    -- Reuse an existing catalogue record so its price, history, recipe links,
    -- and per-cart balances stay on the same ID.
    select item.id into v_item_id
    from public.inventory_items item
    where item.category = 'ingredient' and (
      upper(trim(item.sku)) = v_ingredient.sku
      or lower(regexp_replace(trim(item.name), '[[:space:]]+', ' ', 'g')) = any(v_ingredient.aliases)
    )
    order by (upper(trim(item.sku)) = v_ingredient.sku) desc, item.created_at, item.id
    limit 1;

    if v_item_id is null then
      insert into public.inventory_items (
        sku, name, unit, category, standard_unit_cost, operator_stock_tracked, operator_stock_unit,
        operator_default_stock
      ) values (
        v_ingredient.sku, v_ingredient.name, v_ingredient.unit, 'ingredient', 0, true, v_ingredient.operator_unit,
        true
      );
    else
      update public.inventory_items item
      set operator_default_stock = true, operator_stock_tracked = true,
        operator_stock_unit = case
          when lower(trim(item.unit)) = 'ml' and v_ingredient.operator_unit = 'L' then 'L'
          else item.operator_stock_unit
        end
      where item.id = v_item_id;
    end if;
  end loop;
end $$;

-- Only active, unarchived carts are provisioned. Tracked raw materials and
-- packaging are eligible by default. Preserve any existing stock balance.
create or replace function app.should_provision_operator_stock(p_item public.inventory_items)
returns boolean
language sql immutable set search_path = pg_catalog as $$
  select (p_item).operator_default_stock and (p_item).operator_stock_tracked
    and not (
      (p_item).category = 'ingredient' and
      (upper(trim((p_item).sku)) = 'WATER' or lower(trim((p_item).name)) in ('water', 'air'))
    )
$$;

revoke all on function app.should_provision_operator_stock(public.inventory_items) from public, anon, authenticated;

insert into public.location_inventory (location_id, item_id)
select location.id, item.id
from public.locations location
cross join public.inventory_items item
where location.is_active and location.archived_at is null and app.should_provision_operator_stock(item)
on conflict (location_id, item_id) do nothing;

-- Serialize catalog writes and cart provisioning so simultaneous item and
-- cart creation cannot both miss each other's still-uncommitted row.
create or replace function app.lock_operator_stock_catalog()
returns trigger
language plpgsql security definer set search_path = pg_catalog as $$
begin
  perform pg_advisory_xact_lock(hashtext('kawansela.operator_stock_catalog')::bigint);
  return null;
end $$;

revoke all on function app.lock_operator_stock_catalog() from public, anon, authenticated;

create or replace trigger lock_operator_stock_catalog
before insert or update of sku, name, category, operator_stock_tracked, operator_default_stock
on public.inventory_items
for each statement execute function app.lock_operator_stock_catalog();

create or replace function public.seed_operator_catalog_item()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if app.should_provision_operator_stock(new) then
    insert into public.location_inventory (location_id, item_id)
    select location.id, new.id
    from public.locations location
    where location.is_active and location.archived_at is null
    on conflict (location_id, item_id) do nothing;
  end if;
  return new;
end $$;

revoke all on function public.seed_operator_catalog_item() from public, anon, authenticated;

create or replace trigger seed_operator_catalog_item
after insert or update of sku, name, category, operator_stock_tracked, operator_default_stock
on public.inventory_items
for each row execute function public.seed_operator_catalog_item();

create or replace function public.seed_operator_location_inventory()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not new.is_active or new.archived_at is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.is_active and old.archived_at is null then
      return new;
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtext('kawansela.operator_stock_catalog')::bigint);
  insert into public.location_inventory (location_id, item_id)
  select new.id, item.id
  from public.inventory_items item
  where app.should_provision_operator_stock(item)
  on conflict (location_id, item_id) do nothing;
  return new;
end $$;

revoke all on function public.seed_operator_location_inventory() from public, anon, authenticated;

create or replace trigger seed_operator_location_inventory
after insert or update of is_active, archived_at on public.locations
for each row execute function public.seed_operator_location_inventory();
