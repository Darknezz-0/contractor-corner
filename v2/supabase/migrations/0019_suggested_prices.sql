-- Suggested price ranges (Rob, Dec 29, 2026): Advisor may suggest a
-- flagged range when no stated/price-book/history price exists.
-- Office approves/edits before any customer sees a price.
alter table public.line_items
  add column if not exists suggested_low_cents integer,
  add column if not exists suggested_high_cents integer,
  add column if not exists price_confidence text
    check (price_confidence in ('high','medium','low')),
  add column if not exists price_basis text;
