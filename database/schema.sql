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

-- =============================================================================
-- Membership plans, fees, approval workflow, and lifecycle history
-- =============================================================================

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. Review metadata on membership applications (preserves existing columns/policies).
alter table public.membership_applications
  add column if not exists reviewed_by uuid references public.profiles (id) on delete set null,
  add column if not exists reviewed_at timestamptz,
  add column if not exists review_notes text check (review_notes is null or char_length(review_notes) <= 1000),
  add column if not exists updated_at timestamptz not null default now();

drop trigger if exists trg_membership_applications_updated_at on public.membership_applications;
create trigger trg_membership_applications_updated_at
  before update on public.membership_applications
  for each row execute procedure public.set_updated_at();

-- 2. Membership plans and fee schedules.
create table if not exists public.membership_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (code ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  name text not null check (char_length(name) between 1 and 80),
  description text check (description is null or char_length(description) <= 500),
  duration_days integer not null check (duration_days between 1 and 3650),
  fee_amount numeric(10, 2) not null check (fee_amount >= 0),
  currency text not null default 'ETB' check (currency ~ '^[A-Z]{3}$'),
  grace_period_days integer not null default 7 check (grace_period_days between 0 and 90),
  is_active boolean not null default true,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_membership_plans_updated_at on public.membership_plans;
create trigger trg_membership_plans_updated_at
  before update on public.membership_plans
  for each row execute procedure public.set_updated_at();

insert into public.membership_plans (code, name, description, duration_days, fee_amount, currency, grace_period_days, is_active)
values
  ('monthly', 'Monthly Membership', 'Full gym access for 30 days.', 30, 1500.00, 'ETB', 7, true),
  ('quarterly', 'Quarterly Membership', 'Full gym access for 90 days with discounted rate.', 90, 4000.00, 'ETB', 7, true),
  ('annual', 'Annual Membership', 'Full gym access for 365 days with best value rate.', 365, 14000.00, 'ETB', 14, true)
on conflict (code) do nothing;

-- 3. Active and historical member memberships (created upon application approval).
create table if not exists public.memberships (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.profiles (id) on delete cascade,
  application_id uuid unique references public.membership_applications (id) on delete set null,
  plan_id uuid not null references public.membership_plans (id) on delete restrict,
  status text not null default 'active'
    check (status in ('active', 'expired', 'suspended', 'exited')),
  fee_amount numeric(10, 2) not null check (fee_amount >= 0),
  currency text not null default 'ETB' check (currency ~ '^[A-Z]{3}$'),
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  renewal_due_date date not null check (renewal_due_date >= start_date),
  grace_until date not null check (grace_until >= end_date),
  last_renewed_at timestamptz,
  suspended_at timestamptz,
  suspension_reason text check (suspension_reason is null or char_length(suspension_reason) <= 500),
  exited_at timestamptz,
  exit_reason text check (exit_reason is null or char_length(exit_reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists memberships_member_status_idx
  on public.memberships (member_id, status);

create index if not exists memberships_renewal_due_active_idx
  on public.memberships (renewal_due_date)
  where status = 'active';

drop trigger if exists trg_memberships_updated_at on public.memberships;
create trigger trg_memberships_updated_at
  before update on public.memberships
  for each row execute procedure public.set_updated_at();

-- 4. Append-only audit log for approval and lifecycle transitions.
create table if not exists public.membership_status_history (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('application', 'membership')),
  application_id uuid references public.membership_applications (id) on delete cascade,
  membership_id uuid references public.memberships (id) on delete cascade,
  previous_status text,
  new_status text not null,
  action text not null
    check (action in ('approve', 'reject', 'request_changes', 'renew', 'suspend', 'reactivate', 'exit')),
  reason text check (reason is null or char_length(reason) <= 1000),
  acted_by uuid not null references public.profiles (id) on delete restrict,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (
    (entity_type = 'application' and application_id is not null)
    or (entity_type = 'membership' and membership_id is not null)
  )
);

create index if not exists membership_status_history_app_created_idx
  on public.membership_status_history (application_id, created_at desc)
  where application_id is not null;

create index if not exists membership_status_history_membership_created_idx
  on public.membership_status_history (membership_id, created_at desc)
  where membership_id is not null;

-- 5. Row Level Security for plans, memberships, and status history.
alter table public.membership_plans enable row level security;
alter table public.memberships enable row level security;
alter table public.membership_status_history enable row level security;

drop policy if exists "Anyone can read active plans" on public.membership_plans;
create policy "Anyone can read active plans"
  on public.membership_plans for select to anon, authenticated
  using (is_active = true);

drop policy if exists "Staff can read all plans" on public.membership_plans;
create policy "Staff can read all plans"
  on public.membership_plans for select to authenticated
  using (public.current_user_role() in ('staff', 'admin'));

drop policy if exists "Staff can create membership plans" on public.membership_plans;
create policy "Staff can create membership plans"
  on public.membership_plans for insert to authenticated
  with check (public.current_user_role() in ('staff', 'admin'));

drop policy if exists "Staff can update membership plans" on public.membership_plans;
create policy "Staff can update membership plans"
  on public.membership_plans for update to authenticated
  using (public.current_user_role() in ('staff', 'admin'))
  with check (public.current_user_role() in ('staff', 'admin'));

drop policy if exists "Members and staff can read memberships" on public.memberships;
create policy "Members and staff can read memberships"
  on public.memberships for select to authenticated
  using (
    member_id = (select auth.uid())
    or public.current_user_role() in ('staff', 'admin')
  );

drop policy if exists "Staff can create memberships" on public.memberships;
create policy "Staff can create memberships"
  on public.memberships for insert to authenticated
  with check (public.current_user_role() in ('staff', 'admin'));

drop policy if exists "Staff can update memberships" on public.memberships;
create policy "Staff can update memberships"
  on public.memberships for update to authenticated
  using (public.current_user_role() in ('staff', 'admin'))
  with check (public.current_user_role() in ('staff', 'admin'));

drop policy if exists "Members and staff can read status history" on public.membership_status_history;
create policy "Members and staff can read status history"
  on public.membership_status_history for select to authenticated
  using (
    public.current_user_role() in ('staff', 'admin')
    or exists (
      select 1
      from public.membership_applications app
      where app.id = membership_status_history.application_id
        and app.member_id = (select auth.uid())
    )
    or exists (
      select 1
      from public.memberships m
      where m.id = membership_status_history.membership_id
        and m.member_id = (select auth.uid())
    )
  );

drop policy if exists "Staff can record status history" on public.membership_status_history;
create policy "Staff can record status history"
  on public.membership_status_history for insert to authenticated
  with check (
    public.current_user_role() in ('staff', 'admin')
    and acted_by = (select auth.uid())
  );

grant select on public.membership_plans to anon, authenticated;
grant insert, update on public.membership_plans to authenticated;
grant select, insert, update on public.memberships to authenticated;
grant select, insert on public.membership_status_history to authenticated;

-- =============================================================================
-- Sandbox payment adapter records and digital member cards
-- =============================================================================

-- 1. Sandbox/mock payment records (never store real card numbers or move real money).
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  membership_id uuid not null references public.memberships (id) on delete cascade,
  member_id uuid not null references public.profiles (id) on delete cascade,
  amount numeric(10, 2) not null check (amount >= 0),
  currency text not null default 'ETB' check (currency ~ '^[A-Z]{3}$'),
  provider text not null default 'mock'
    check (provider in ('mock', 'chapa_sandbox', 'telebirr_sandbox', 'stripe_test')),
  payment_method text not null default 'card'
    check (payment_method in ('card', 'mobile_money', 'bank_transfer', 'cash')),
  status text not null
    check (status in ('pending', 'completed', 'failed', 'refunded')),
  transaction_ref text not null unique,
  idempotency_key text unique check (idempotency_key is null or char_length(idempotency_key) between 1 and 120),
  provider_response jsonb not null default '{}'::jsonb,
  failure_reason text check (failure_reason is null or char_length(failure_reason) <= 500),
  paid_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists payments_member_created_idx
  on public.payments (member_id, created_at desc);

create index if not exists payments_membership_status_idx
  on public.payments (membership_id, status);

drop trigger if exists trg_payments_updated_at on public.payments;
create trigger trg_payments_updated_at
  before update on public.payments
  for each row execute procedure public.set_updated_at();

-- 2. Issued digital member ID cards with QR verification tokens.
create table if not exists public.member_cards (
  id uuid primary key default gen_random_uuid(),
  membership_id uuid not null unique references public.memberships (id) on delete cascade,
  member_id uuid not null unique references public.profiles (id) on delete cascade,
  card_number text not null unique,
  qr_token text not null unique,
  status text not null default 'active'
    check (status in ('active', 'suspended', 'revoked')),
  issued_at timestamptz not null default now(),
  expires_on date not null,
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_member_cards_updated_at on public.member_cards;
create trigger trg_member_cards_updated_at
  before update on public.member_cards
  for each row execute procedure public.set_updated_at();

-- 3. Row Level Security for payments and digital member cards.
alter table public.payments enable row level security;
alter table public.member_cards enable row level security;

drop policy if exists "Members and staff can read payments" on public.payments;
create policy "Members and staff can read payments"
  on public.payments for select to authenticated
  using (
    member_id = (select auth.uid())
    or public.current_user_role() in ('staff', 'admin')
  );

drop policy if exists "Members and staff can record sandbox payments" on public.payments;
create policy "Members and staff can record sandbox payments"
  on public.payments for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and (
      public.current_user_role() in ('staff', 'admin')
      or (
        member_id = (select auth.uid())
        and exists (
          select 1
          from public.memberships m
          where m.id = payments.membership_id
            and m.member_id = (select auth.uid())
        )
      )
    )
  );

drop policy if exists "Staff can update payments" on public.payments;
create policy "Staff can update payments"
  on public.payments for update to authenticated
  using (public.current_user_role() in ('staff', 'admin'))
  with check (public.current_user_role() in ('staff', 'admin'));

drop policy if exists "Members and staff can read member cards" on public.member_cards;
create policy "Members and staff can read member cards"
  on public.member_cards for select to authenticated
  using (
    member_id = (select auth.uid())
    or public.current_user_role() in ('staff', 'admin')
  );

drop policy if exists "Members and staff can issue cards for active memberships" on public.member_cards;
create policy "Members and staff can issue cards for active memberships"
  on public.member_cards for insert to authenticated
  with check (
    (
      public.current_user_role() in ('staff', 'admin')
      and exists (
        select 1
        from public.memberships m
        where m.id = member_cards.membership_id
          and m.member_id = member_cards.member_id
          and m.status = 'active'
      )
    )
    or (
      member_id = (select auth.uid())
      and exists (
        select 1
        from public.memberships m
        where m.id = member_cards.membership_id
          and m.member_id = (select auth.uid())
          and m.status = 'active'
      )
    )
  );

drop policy if exists "Staff can update member cards" on public.member_cards;
create policy "Staff can update member cards"
  on public.member_cards for update to authenticated
  using (public.current_user_role() in ('staff', 'admin'))
  with check (public.current_user_role() in ('staff', 'admin'));

grant select, insert, update on public.payments to authenticated;
grant select, insert, update on public.member_cards to authenticated;

-- =============================================================================
-- Notification records (in-app, email/SMS sandbox logs, renewal reminders)
-- =============================================================================

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  event_type text not null check (char_length(event_type) between 1 and 80),
  channel text not null default 'in_app'
    check (channel in ('in_app', 'email', 'sms')),
  title text not null check (char_length(title) between 1 and 150),
  message text not null check (char_length(message) between 1 and 2000),
  status text not null default 'sent'
    check (status in ('queued', 'sent', 'failed', 'read')),
  metadata jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  sent_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists notifications_recipient_created_idx
  on public.notifications (recipient_id, created_at desc);

create index if not exists notifications_event_created_idx
  on public.notifications (event_type, created_at desc);

alter table public.notifications enable row level security;

drop policy if exists "Recipients and staff can read notifications" on public.notifications;
create policy "Recipients and staff can read notifications"
  on public.notifications for select to authenticated
  using (
    recipient_id = (select auth.uid())
    or public.current_user_role() in ('staff', 'admin')
  );

drop policy if exists "Staff can create notifications" on public.notifications;
create policy "Staff can create notifications"
  on public.notifications for insert to authenticated
  with check (public.current_user_role() in ('staff', 'admin'));

drop policy if exists "Recipients can mark own notifications read and staff can update" on public.notifications;
create policy "Recipients can mark own notifications read and staff can update"
  on public.notifications for update to authenticated
  using (
    recipient_id = (select auth.uid())
    or public.current_user_role() in ('staff', 'admin')
  )
  with check (
    recipient_id = (select auth.uid())
    or public.current_user_role() in ('staff', 'admin')
  );

grant select, insert, update on public.notifications to authenticated;
