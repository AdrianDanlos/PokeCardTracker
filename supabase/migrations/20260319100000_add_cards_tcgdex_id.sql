-- TCGdex card id for market pricing lookups (locale-specific; see app docs).
alter table public.cards
  add column if not exists tcgdex_id text;

comment on column public.cards.tcgdex_id is
  'TCGdex card id (e.g. SV2a-201). Japanese collections use ja locale ids; English catalog rows match external_id.';