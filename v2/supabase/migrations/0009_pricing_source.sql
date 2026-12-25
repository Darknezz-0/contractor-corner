-- Pricing source choice (Rob, Dec 16, 2026): Advisor-drafted lines
-- price from the company's active price book ("book", default) or not
-- at all ("none" — office prices everything). Live store pricing is a
-- parked future toggle and needs no column yet.
alter table public.advisor_business_preferences
  add column if not exists pricing_source text not null default 'book'
  check (pricing_source in ('book', 'none'));
