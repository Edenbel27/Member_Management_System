-- Gym member account and initial application schema.
-- Run this in the Supabase SQL Editor for a new project.
-- Use synthetic data only. Never add API keys or real member data here.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (char_length(full_name) between 1 and 100),
  phone text check (phone is null or char_length(phone) <= 30),
  role text not null default 'member'
    check (role in ('member', 'staff', 'admin')),
  created_at timestamptz not null default now()
);

create table if not exists public.membership_applications (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.profiles (id) on delete cascade,
  requested_plan text not null
    check (requested_plan in ('monthly', 'quarterly', 'annual')),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'changes_requested')),
  created_at timestamptz not null default now()
);

create index if not exists membership_applications_member_created_idx
  on public.membership_applications (member_id, created_at desc);

create unique index if not exists membership_applications_one_pending_per_member_idx
  on public.membership_applications (member_id)
  where status = 'pending';

create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid()
$$;

revoke all on function public.current_user_role() from public, anon;
grant execute on function public.current_user_role() to authenticated;

create or replace function public.create_member_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  member_name text;
  member_phone text;
begin
  member_name := nullif(trim(new.raw_user_meta_data ->> 'full_name'), '');
  member_phone := nullif(trim(new.raw_user_meta_data ->> 'phone'), '');

  if member_name is null then
    raise exception 'Full name is required to create a gym member account';
  end if;

  -- The role is deliberately fixed here; signup metadata cannot grant staff access.
  insert into public.profiles (id, full_name, phone, role)
  values (new.id, member_name, member_phone, 'member');

  return new;
end;
$$;

revoke all on function public.create_member_profile() from public, anon, authenticated;

drop trigger if exists on_auth_user_created_member_profile on auth.users;
create trigger on_auth_user_created_member_profile
  after insert on auth.users
  for each row execute procedure public.create_member_profile();

alter table public.profiles enable row level security;
alter table public.membership_applications enable row level security;

drop policy if exists "Members and staff can read profiles" on public.profiles;
create policy "Members and staff can read profiles"
  on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or public.current_user_role() in ('staff', 'admin')
  );

drop policy if exists "Members and staff can read applications" on public.membership_applications;
create policy "Members and staff can read applications"
  on public.membership_applications for select to authenticated
  using (
    member_id = (select auth.uid())
    or public.current_user_role() in ('staff', 'admin')
  );

drop policy if exists "Members can submit their own application" on public.membership_applications;
create policy "Members can submit their own application"
  on public.membership_applications for insert to authenticated
  with check (
    member_id = (select auth.uid())
    and public.current_user_role() = 'member'
  );

drop policy if exists "Staff can review applications" on public.membership_applications;
create policy "Staff can review applications"
  on public.membership_applications for update to authenticated
  using (public.current_user_role() in ('staff', 'admin'))
  with check (public.current_user_role() in ('staff', 'admin'));

grant select on public.profiles to authenticated;
grant select, insert, update on public.membership_applications to authenticated;

-- Promote a trusted staff account manually in Supabase SQL Editor after signup:
-- update public.profiles set role = 'staff' where id = '<auth.users UUID>';
-- Never expose a role-changing endpoint to normal users.


grant select, insert, update on public.payments to authenticated;
grant select, insert, update on public.member_cards to authenticated;
