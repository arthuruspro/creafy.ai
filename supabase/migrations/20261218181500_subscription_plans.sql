-- Subscription plans: billing interval, monthly credit anchor, and current plan prices.
-- Apply this manually. It is not applied to production by the pull request.

alter table public.profiles
  add column if not exists billing_interval text not null default 'month';

alter table public.profiles
  add column if not exists credits_period_start timestamptz;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'profiles_billing_interval_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_billing_interval_check
      check (billing_interval in ('month', 'year'));
  end if;
end $$;

-- Existing subscribers are monthly. The anchor lets annual plans reset credits
-- each month without touching a monthly subscriber mid-cycle.
update public.profiles
set credits_period_start = coalesce(billing_cycle_start, plan_started_at, now())
where credits_period_start is null;

create index if not exists profiles_annual_credit_reset_idx
  on public.profiles (credits_period_start)
  where billing_interval = 'year' and subscription_status = 'active';

alter table public.plans
  add column if not exists annual_price_cents integer;

alter table public.plans
  add column if not exists credits_per_month integer;

alter table public.plans
  add column if not exists annual_credits_per_month integer;

alter table public.plans
  add column if not exists annual_videos_per_month integer;

-- price_cents and videos_per_month stay the monthly figures.
-- Scale annual includes 9,000 credits and the same 160 video cap.
update public.plans
set
  price_cents = 2900,
  videos_per_month = 20,
  annual_price_cents = 23880,
  credits_per_month = 1000,
  annual_credits_per_month = 1000,
  annual_videos_per_month = 20
where id = 'pro';

update public.plans
set
  price_cents = 7900,
  videos_per_month = 60,
  annual_price_cents = 71880,
  credits_per_month = 3000,
  annual_credits_per_month = 3000,
  annual_videos_per_month = 60
where id = 'growth';

update public.plans
set
  price_cents = 19900,
  videos_per_month = 160,
  annual_price_cents = 178800,
  credits_per_month = 8000,
  annual_credits_per_month = 9000,
  annual_videos_per_month = 160
where id = 'scale';
