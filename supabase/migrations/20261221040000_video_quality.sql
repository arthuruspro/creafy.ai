-- Ultra Realism tiers. Apply this manually. It is not applied to production by the pull request.
-- public.videos.type stays unconstrained text, so native_ugc needs no CHECK change.

alter table public.videos
  add column if not exists quality text;

comment on column public.videos.quality is 'standard or ultra. Null is treated as standard.';
