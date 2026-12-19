alter table public.cards
  add column if not exists cardmarket_eur numeric,
  add column if not exists tcgplayer_usd numeric,
  add column if not exists prices_fetched_at timestamptz;

comment on column public.cards.cardmarket_eur is
  'Cardmarket low (EUR) from TCGdex when available.';
comment on column public.cards.tcgplayer_usd is
  'TCGplayer USD: cheapest listing when available, else market from product details.';
comment on column public.cards.prices_fetched_at is
  'When prices were last fetched. Null means not yet attempted. Refetch clears or overwrites.';