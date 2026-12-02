-- NEGUS AI: latest Exness EURUSD tick cache.
-- The Exness worker upserts one row per instrument; only server-side service-role
-- credentials may read or write this table. Do not expose the service key to the browser.
create table if not exists public.market_ticks (
  instrument text primary key,
  bid double precision not null,
  ask double precision not null,
  mid double precision not null,
  timestamp timestamptz not null,
  updated_at timestamptz not null default now(),
  constraint market_ticks_valid_quote check (bid > 0 and ask >= bid and mid > 0)
);

alter table public.market_ticks enable row level security;
revoke all on table public.market_ticks from anon, authenticated;
grant all on table public.market_ticks to service_role;
