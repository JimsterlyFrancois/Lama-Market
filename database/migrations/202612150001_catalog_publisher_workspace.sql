-- Dedicated publishing role and persistent product drafts.
alter table public.staff_members
  drop constraint if exists staff_members_staff_role_check;

alter table public.staff_members
  add constraint staff_members_staff_role_check
  check (staff_role in ('manager','cashier','inventory','fulfillment','catalog_editor'));

alter table public.product_images
  add column if not exists source_url text,
  add column if not exists creator_name text,
  add column if not exists license text,
  add column if not exists license_url text;

create table if not exists public.product_drafts (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references neon_auth."user"(id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists product_drafts_owner_updated_idx
  on public.product_drafts(created_by, updated_at desc);
