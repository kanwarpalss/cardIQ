-- 031: Dining on District, Swiggy Dineout and EazyDiner (2 Jan 2027).
--
-- Part A brings this folder in line with the live database. The May 2026
-- dining migrations (011 drop_dining_sessions, 012 dining_offer_type,
-- 013 dining_scale, 014 dining_dedupe_queue) were applied from the old
-- `master` branch and never reached main, whose own 011–014 are about orders.
-- Everything in Part A is idempotent, so on the live database it changes nothing.
--
-- Part B: Zomato no longer runs dining out; District does (KP, 2 Jan 2027).
-- The rows stored as 'zomato' were always District pages.
--
-- Part C: what scripts/dining-refresh.ts needs, and read-only access for the app.
-- Only the Mac mini's job writes these tables, with the service-role key.

-- ── Part A ──────────────────────────────────────────────────────────
drop table if exists dining_sessions;

alter table dining_offers
  add column if not exists booking_type text check (booking_type in ('prebook', 'walkin', 'either'));

create extension if not exists postgis;
create extension if not exists pg_trgm;

alter table dining_restaurants add column if not exists geog geography(point, 4326);

create or replace function dining_restaurants_set_geog() returns trigger as $$
begin
  if new.lat is not null and new.lng is not null then
    new.geog := st_setsrid(st_makepoint(new.lng::float, new.lat::float), 4326)::geography;
  else
    new.geog := null;
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists dining_restaurants_geog_sync on dining_restaurants;
create trigger dining_restaurants_geog_sync
  before insert or update of lat, lng on dining_restaurants
  for each row execute function dining_restaurants_set_geog();

create index if not exists dining_restaurants_geog_gix on dining_restaurants using gist (geog);
create index if not exists dining_restaurants_name_trgm_idx on dining_restaurants using gin (canonical_name gin_trgm_ops);

alter table dining_listings add column if not exists discovered_at timestamptz default now();
create index if not exists dining_listings_discovered_idx on dining_listings (discovered_at desc);

create table if not exists dining_dedupe_queue (
  id uuid primary key default gen_random_uuid(),
  platform_a text not null,
  external_id_a text not null,
  name_a text,
  platform_b text not null,
  external_id_b text not null,
  name_b text,
  canonical_id uuid references dining_restaurants(id) on delete cascade,
  reason text,
  status text not null default 'pending' check (status in ('pending', 'resolved', 'auto_merged')),
  created_at timestamptz default now(),
  resolved_at timestamptz,
  unique (platform_a, external_id_a, platform_b, external_id_b)
);

-- ── Part B ──────────────────────────────────────────────────────────
alter table dining_listings drop constraint if exists dining_listings_platform_check;
update dining_listings set platform = 'district' where platform = 'zomato';
alter table dining_listings
  add constraint dining_listings_platform_check check (platform in ('district', 'swiggy', 'eazydiner'));

update dining_dedupe_queue set platform_a = 'district' where platform_a = 'zomato';
update dining_dedupe_queue set platform_b = 'district' where platform_b = 'zomato';
update dining_manual_links set platform_a = 'district' where platform_a = 'zomato';
update dining_manual_links set platform_b = 'district' where platform_b = 'zomato';

-- ── Part C ──────────────────────────────────────────────────────────
-- listed_at:  last time the platform's own list (sitemap or listing page) named it.
-- checked_at: last time its page was read by the refresh job (null = not since this rebuild).
-- check_status: ok (read), gone (the platform says it no longer exists), failed (could not read).
alter table dining_listings add column if not exists listed_at timestamptz;
alter table dining_listings add column if not exists checked_at timestamptz;
alter table dining_listings add column if not exists check_status text;
alter table dining_listings drop constraint if exists dining_listings_check_status_check;
alter table dining_listings
  add constraint dining_listings_check_status_check check (check_status in ('ok', 'gone', 'failed'));
alter table dining_listings add column if not exists best_discount_pct integer;
create index if not exists dining_listings_due_idx on dining_listings (platform, checked_at nulls first);

-- Removing a restaurant row must never take its listings with it.
alter table dining_listings drop constraint if exists dining_listings_restaurant_id_fkey;
alter table dining_listings
  add constraint dining_listings_restaurant_id_fkey
  foreign key (restaurant_id) references dining_restaurants(id) on delete set null;

-- Kept by the refresh job from the restaurant's current listings, so the
-- Dining screen can filter and sort 60,000 rows without joining.
alter table dining_restaurants add column if not exists platforms text[] not null default '{}';
alter table dining_restaurants add column if not exists best_discount_pct integer;
alter table dining_restaurants add column if not exists best_offer text;
alter table dining_restaurants add column if not exists rating numeric(3, 1);
alter table dining_restaurants add column if not exists checked_at timestamptz;
create index if not exists dining_restaurants_best_idx
  on dining_restaurants (best_discount_pct desc nulls last) where cardinality(platforms) > 0;
create index if not exists dining_restaurants_platforms_gix on dining_restaurants using gin (platforms);

alter table dining_runs drop constraint if exists dining_runs_kind_check;
alter table dining_runs
  add constraint dining_runs_kind_check check (kind in ('discovery', 'hot', 'warm', 'cold', 'adhoc', 'refresh'));

-- Signed-in users read; nobody but the service role writes.
do $$
declare t text;
begin
  foreach t in array array['dining_restaurants', 'dining_listings', 'dining_offers', 'dining_runs',
                           'dining_scrape_pages', 'dining_dedupe_queue']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "signed-in users read" on %I', t);
    execute format('create policy "signed-in users read" on %I for select to authenticated using (true)', t);
  end loop;
end $$;
