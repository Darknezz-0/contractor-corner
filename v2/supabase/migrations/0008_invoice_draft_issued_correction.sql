-- Invoices created before the Phase 0 fix were born status='draft' with an
-- issued_date stamped and logged as issued. An issued invoice is never a
-- draft: correct legacy rows so label, issued date, and owed totals agree.
-- Applied live 2026-12-16 (1 row: INV-1001).
update public.invoices
set status = 'sent'
where status = 'draft' and issued_date is not null;
