-- Product-publishing role and image provenance for Lama Market.
-- Publishers edit product content and publication only; stock remains restricted.
alter table public.staff_members
  drop constraint if exists staff_members_staff_role_check;

alter table public.staff_members
  add constraint staff_members_staff_role_check
  check (staff_role in ('manager','cashier','inventory','fulfillment','product_publisher'));

alter table public.product_images
  add column if not exists source_attribution text,
  add column if not exists source_title text,
  add column if not exists source_creator text,
  add column if not exists source_url text,
  add column if not exists license_label text,
  add column if not exists license_url text;
