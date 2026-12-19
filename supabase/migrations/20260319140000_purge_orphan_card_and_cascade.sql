-- Delete collection_entries when a collection is removed.
alter table public.collection_entries
  drop constraint if exists collection_entries_collection_id_fkey;

alter table public.collection_entries
  add constraint collection_entries_collection_id_fkey
  foreign key (collection_id)
  references public.collections (id)
  on delete cascade;

-- Purge card + owned_copies when nothing references the card (SECURITY DEFINER bypasses restrictive card RLS).
create or replace function public.purge_orphan_card(p_card_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_image_path text;
begin
  if exists (
    select 1 from public.collection_entries where card_id = p_card_id
  ) then
    return null;
  end if;

  select c.image_path into v_image_path
  from public.cards c
  where c.id = p_card_id;

  if not found then
    return null;
  end if;

  delete from public.owned_copies where card_id = p_card_id;
  delete from public.cards where id = p_card_id;

  return v_image_path;
end;
$$;

revoke all on function public.purge_orphan_card(uuid) from public;
grant execute on function public.purge_orphan_card(uuid) to authenticated;