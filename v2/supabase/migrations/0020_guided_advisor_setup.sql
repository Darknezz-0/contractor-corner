-- Guided Advisor setup (Rob, Dec 29, 2026): business type/trades,
-- service area/ZIP for suggested-price context, internal material
-- markup (default 20%, office-only, never client-visible).
-- Suggested prices remain estimates — no live supplier pricing.
alter table public.advisor_business_preferences
  add column if not exists business_types text not null default '',
  add column if not exists service_area text not null default '',
  add column if not exists service_zip text not null default '',
  add column if not exists material_markup_percent integer not null default 20
    check (material_markup_percent >= 0 and material_markup_percent <= 200),
  add column if not exists guided_setup_completed_at timestamptz;
