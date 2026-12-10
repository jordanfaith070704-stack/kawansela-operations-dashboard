create or replace function app.operator_close_drinks(p_location_id uuid,p_start timestamptz,p_as_of timestamptz)
returns table(recipe_id uuid,name text,expected_cups integer)
language sql stable set search_path = pg_catalog as $$
  with batches as (
    select v.recipe_id, max(v.serving_ml) as serving_ml,
      coalesce(sum(b.remaining_ml) filter (where b.status = 'open' and b.use_by > p_as_of),0) as ready_ml,
      bool_or(b.produced_at >= p_start) as made_today
    from public.production_batches b join public.recipe_versions v on v.id = b.recipe_version_id
    where b.location_id = p_location_id and b.produced_at <= p_as_of
      and (b.produced_at >= p_start or (b.status = 'open' and b.remaining_ml > 0 and b.use_by > p_as_of))
    group by v.recipe_id
  ), sold as (
    select distinct s.product_recipe_id from public.sales s where s.location_id = p_location_id
      and s.occurred_at >= p_start and s.occurred_at <= p_as_of and s.product_recipe_id is not null
  )
  select r.id,r.name,coalesce(b.ready_ml / coalesce(v.serving_ml,b.serving_ml),0)::integer
  from public.recipes r left join batches b on b.recipe_id = r.id
  left join public.recipe_versions v on v.recipe_id = r.id and v.version = r.active_version
  left join sold s on s.product_recipe_id = r.id
  -- Count published menus even on quiet days. Retain old menus with stock or activity.
  where v.id is not null or b.ready_ml > 0 or b.made_today or s.product_recipe_id is not null;
$$;
