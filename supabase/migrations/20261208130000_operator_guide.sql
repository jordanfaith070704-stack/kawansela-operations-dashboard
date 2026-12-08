-- Keep the preference on the account so moving or reassigning a cart does not reset it.
create table public.operator_guide_status (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pending boolean not null default true
);

alter table public.operator_guide_status enable row level security;
revoke all on public.operator_guide_status from public, anon, authenticated;
grant select, update (pending) on public.operator_guide_status to authenticated;

create policy "Operators manage their own guide"
on public.operator_guide_status for all to authenticated
using (
  user_id = (select auth.uid()) and exists (
    select 1 from public.memberships m
    join public.locations l on l.id = m.location_id
    where m.user_id = (select auth.uid()) and m.role in ('operator', 'location_manager')
      and not m.access_suspended and l.is_active and l.archived_at is null
  )
)
with check (user_id = (select auth.uid()) and not pending);

create function app.enroll_operator_guide()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.operator_guide_status (user_id) values (new.user_id)
  on conflict (user_id) do nothing;
  return new;
end
$$;

revoke all on function app.enroll_operator_guide() from public, anon, authenticated, service_role;

create trigger enroll_operator_guide
after insert or update of role, user_id on public.memberships
for each row when (new.role in ('operator', 'location_manager'))
execute function app.enroll_operator_guide();

-- Existing operators can replay the guide in Settings. Show it automatically to
-- operators who have yet to sign in or are still using their temporary password.
insert into public.operator_guide_status (user_id, pending)
select u.id, u.last_sign_in_at is null or coalesce(u.raw_user_meta_data->>'must_change_password', 'false') = 'true'
from auth.users u
where exists (
  select 1 from public.memberships m
  where m.user_id = u.id and m.role in ('operator', 'location_manager')
)
on conflict (user_id) do nothing;
