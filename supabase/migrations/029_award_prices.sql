-- 029: The price book: what flights and hotels typically cost in points.
-- Safe to re-run: IF NOT EXISTS / DROP IF EXISTS guards throughout.
--
--   * award_prices      — one row per flight or hotel, newest check only, with
--                         the page and the words the price was read from.
--                         Hand-checked public prices live in
--                         src/lib/award-prices/seed.ts; the newer check wins.
--   * award_price_runs  — one row per check of one place, by the monthly job
--                         (scripts/refresh-prices.ts) or the "Check prices
--                         again" button, so a stopped job can't fail silently.

create table if not exists award_prices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  price_key text not null,             -- priceKey() in src/lib/award-prices/book.ts

  kind text not null check (kind in ('flight','hotel')),
  place text not null,                 -- "BLR>SIN" or "SIN" (places.ts)
  style text not null check (style in ('economy','luxury')),
  program text not null,               -- src/lib/transfer-partners/programs.ts key
  title text not null,
  detail text not null default '',
  stops smallint check (stops is null or stops between 0 and 4),
  points integer not null check (points > 0),
  cash numeric(12,2) check (cash is null or cash >= 0),
  currency text check (currency is null or currency ~ '^[A-Z]{3}$'),
  moves boolean not null default false,

  source_url text not null,
  source_title text not null default '',
  evidence text not null default '',
  checked_on date not null,
  previous_points integer,
  -- A new price more than three times off the old one waits here until a
  -- second check agrees.
  pending_points integer,
  updated_at timestamptz not null default now(),
  unique (user_id, price_key)
);

create index if not exists award_prices_place_idx on award_prices (user_id, kind, place);

alter table award_prices enable row level security;
drop policy if exists "own award prices" on award_prices;
create policy "own award prices" on award_prices
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table if not exists award_price_runs (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('flight','hotel')),
  place text not null,
  trigger text not null check (trigger in ('monthly','button')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean not null default false,
  found integer not null default 0,
  summary text not null default '',
  cost_usd numeric(8,4) not null default 0
);

create index if not exists award_price_runs_started_idx on award_price_runs (user_id, started_at desc);

alter table award_price_runs enable row level security;
drop policy if exists "own award price runs" on award_price_runs;
create policy "own award price runs" on award_price_runs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
