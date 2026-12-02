-- GPS is stored only for deliveries currently in transit.
-- Access is mediated exclusively by authenticated server functions.
create table if not exists public.delivery_live_locations (
  delivery_id uuid primary key references public.deliveries(id) on delete cascade,
  courier_id uuid not null references public.courier_profiles(user_id) on delete cascade,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  accuracy_m double precision check (accuracy_m is null or accuracy_m >= 0),
  heading_deg double precision check (heading_deg is null or heading_deg between 0 and 360),
  speed_mps double precision check (speed_mps is null or speed_mps >= 0),
  recorded_at timestamptz not null default now()
);
create index if not exists delivery_live_locations_courier_recorded_idx
  on public.delivery_live_locations(courier_id, recorded_at desc);
