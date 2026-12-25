-- Security verification (Dec 17, 2026): field members could SELECT
-- money tables directly via the API even though the app strips money
-- server-side. Tighten reads to office-only. Field keeps INSERT on
-- line_items (voice drafts) and no price-book access.
drop policy if exists invoices_select_member on public.invoices;
create policy invoices_select_office on public.invoices
  for select using (workspace_id = private.current_workspace_id() and private."current_role"() = 'office');
drop policy if exists payments_select_member on public.payments;
create policy payments_select_office on public.payments
  for select using (workspace_id = private.current_workspace_id() and private."current_role"() = 'office');
drop policy if exists ledger_entries_select_member on public.ledger_entries;
create policy ledger_entries_select_office on public.ledger_entries
  for select using (workspace_id = private.current_workspace_id() and private."current_role"() = 'office');
drop policy if exists line_items_select_member on public.line_items;
create policy line_items_select_office on public.line_items
  for select using (workspace_id = private.current_workspace_id() and private."current_role"() = 'office');
drop policy if exists line_items_update_member on public.line_items;
create policy line_items_update_office on public.line_items
  for update using (workspace_id = private.current_workspace_id() and private."current_role"() = 'office')
  with check (workspace_id = private.current_workspace_id() and private."current_role"() = 'office');
drop policy if exists price_book_items_select_member on public.price_book_items;
create policy price_book_items_select_office on public.price_book_items
  for select using (workspace_id = private.current_workspace_id() and private."current_role"() = 'office');
