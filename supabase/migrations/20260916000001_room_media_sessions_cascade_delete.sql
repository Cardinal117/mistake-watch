alter table public.room_media_sessions
  drop constraint if exists room_media_sessions_media_asset_id_fkey;

alter table public.room_media_sessions
  add constraint room_media_sessions_media_asset_id_fkey
  foreign key (media_asset_id)
  references public.media_assets(id)
  on delete cascade;
