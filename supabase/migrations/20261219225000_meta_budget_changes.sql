-- Audit log for Grow campaign and ad set budget edits.
-- Apply this manually. It is not applied to production by the pull request.

create table if not exists public.meta_budget_changes (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  ad_account_id text not null,
  object_type text not null,
  object_id text not null,
  object_name text,
  budget_kind text not null,
  previous_cents integer,
  new_cents integer not null,
  currency text,
  confirmed boolean not null default false
);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'meta_budget_changes_object_type_check'
      and conrelid = 'public.meta_budget_changes'::regclass
  ) then
    alter table public.meta_budget_changes
      add constraint meta_budget_changes_object_type_check
      check (object_type in ('campaign', 'adset'));
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'meta_budget_changes_budget_kind_check'
      and conrelid = 'public.meta_budget_changes'::regclass
  ) then
    alter table public.meta_budget_changes
      add constraint meta_budget_changes_budget_kind_check
      check (budget_kind in ('daily_budget', 'lifetime_budget'));
  end if;
end $$;

create index if not exists meta_budget_changes_created_at_idx
  on public.meta_budget_changes (created_at desc);

create index if not exists meta_budget_changes_object_idx
  on public.meta_budget_changes (object_type, object_id, created_at desc);

alter table public.meta_budget_changes enable row level security;
