-- Quick Estimate (Rob, Dec 28, 2026): estimate-first in the field.
-- A contractor (office OR field — office goes out on estimates too)
-- starts a draft with photos/talk/type before any customer or job
-- exists. Customer name/phone/address/title are optional. The draft
-- does NOT count against the free 4 jobs/month; converting it to a
-- customer + job does (the jobs free-limit trigger fires on the
-- conversion insert). Visibility: creator + office; other field
-- members never see it. Advisor/manual lines on a draft keep their
-- draft prices for the creator; office approves before anything is
-- sent/approved on the converted job.

create table if not exists public.quick_estimates (
  id bigint generated always as identity primary key,
  workspace_id bigint not null references public.workspaces(id) on delete cascade,
  creator_account_id uuid references public.accounts(id) on delete set null,
  creator_name text not null default '',
  status text not null default 'draft'
    check (status in ('draft', 'converted', 'discarded')),
  customer_name text not null default '',
  customer_phone text not null default '',
  address text not null default '',
  title text not null default '',
  description text not null default '',
  converted_customer_id bigint references public.customers(id) on delete set null,
  converted_job_id bigint references public.jobs(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists quick_estimates_workspace_status_idx
  on public.quick_estimates (workspace_id, status, id desc);
create index if not exists quick_estimates_creator_idx
  on public.quick_estimates (creator_account_id);

-- Lines / photos / notes may hang off a quick estimate instead of a
-- job — exactly one parent, always. Conversion moves the rows by
-- flipping the parent in one transaction; nothing is copied.
alter table public.line_items alter column job_id drop not null;
alter table public.line_items
  add column if not exists quick_estimate_id bigint
  references public.quick_estimates(id) on delete restrict;
alter table public.photos alter column job_id drop not null;
alter table public.photos
  add column if not exists quick_estimate_id bigint
  references public.quick_estimates(id) on delete restrict;
alter table public.voice_notes alter column job_id drop not null;
alter table public.voice_notes
  add column if not exists quick_estimate_id bigint
  references public.quick_estimates(id) on delete restrict;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'line_items_one_parent') then
    alter table public.line_items add constraint line_items_one_parent
      check ((job_id is null) <> (quick_estimate_id is null));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'photos_one_parent') then
    alter table public.photos add constraint photos_one_parent
      check ((job_id is null) <> (quick_estimate_id is null));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'voice_notes_one_parent') then
    alter table public.voice_notes add constraint voice_notes_one_parent
      check ((job_id is null) <> (quick_estimate_id is null));
  end if;
end $$;

create index if not exists line_items_quick_idx
  on public.line_items (quick_estimate_id) where quick_estimate_id is not null;
create index if not exists photos_quick_idx
  on public.photos (quick_estimate_id) where quick_estimate_id is not null;
create index if not exists voice_notes_quick_idx
  on public.voice_notes (quick_estimate_id) where quick_estimate_id is not null;

-- Cap: 25 open drafts per workspace, so drafts can't become a shadow
-- job list that dodges the free-tier job limit forever.
create or replace function private.enforce_quick_estimate_cap()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  open_count integer;
begin
  if new.status = 'draft' then
    perform pg_advisory_xact_lock(new.workspace_id);
    select count(*) into open_count
      from public.quick_estimates
     where workspace_id = new.workspace_id and status = 'draft';
    if open_count >= 25 then
      raise exception 'Quick estimate limit reached: 25 open drafts. Convert or discard one first.';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists quick_estimates_cap on public.quick_estimates;
create trigger quick_estimates_cap
  before insert on public.quick_estimates
  for each row execute function private.enforce_quick_estimate_cap();

create or replace function private.touch_quick_estimate()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists quick_estimates_touch on public.quick_estimates;
create trigger quick_estimates_touch
  before update on public.quick_estimates
  for each row execute function private.touch_quick_estimate();

-- Field line-item trigger: on a JOB, field lines still land unpriced
-- drafts (office prices them). On the creator's own QUICK estimate,
-- the draft price stays — the creator is pricing their own estimate
-- in the field, office approves before it goes anywhere. Status is
-- always forced to draft for field either way.
create or replace function private.field_line_item_draft()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if auth.uid() is not null and coalesce(private."current_role"(), '') <> 'office' then
    new.status := 'draft';
    if new.quick_estimate_id is null then
      new.unit_price_cents := 0;
    end if;
  end if;
  return new;
end;
$$;

-- Photos stay immutable except caption — except the service-role
-- conversion move (auth.uid() is null), which flips the parent from
-- quick estimate to job and changes nothing else.
create or replace function public.enforce_photo_caption_only()
returns trigger
language plpgsql
as $$
begin
  if old.workspace_id is distinct from new.workspace_id
     or old.blob_key is distinct from new.blob_key
     or old.storage_provider is distinct from new.storage_provider
     or old.kind is distinct from new.kind
     or old.size_bytes is distinct from new.size_bytes
     or old.created_at is distinct from new.created_at then
    raise exception 'photos are immutable except for the caption'
      using errcode = 'insufficient_privilege';
  end if;
  if (old.job_id is distinct from new.job_id
      or old.quick_estimate_id is distinct from new.quick_estimate_id)
     and auth.uid() is not null then
    raise exception 'photos are immutable except for the caption'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

-- RLS ----------------------------------------------------------------
alter table public.quick_estimates enable row level security;

drop policy if exists quick_estimates_select on public.quick_estimates;
create policy quick_estimates_select on public.quick_estimates
  for select using (
    workspace_id = private.current_workspace_id()
    and (private."current_role"() = 'office' or creator_account_id = auth.uid())
  );
drop policy if exists quick_estimates_insert on public.quick_estimates;
create policy quick_estimates_insert on public.quick_estimates
  for insert with check (
    workspace_id = private.current_workspace_id()
    and creator_account_id = auth.uid()
  );
drop policy if exists quick_estimates_update on public.quick_estimates;
create policy quick_estimates_update on public.quick_estimates
  for update using (
    workspace_id = private.current_workspace_id()
    and (private."current_role"() = 'office' or creator_account_id = auth.uid())
  ) with check (
    workspace_id = private.current_workspace_id()
    and (private."current_role"() = 'office' or creator_account_id = auth.uid())
  );
drop policy if exists quick_estimates_delete on public.quick_estimates;
create policy quick_estimates_delete on public.quick_estimates
  for delete using (
    workspace_id = private.current_workspace_id()
    and (private."current_role"() = 'office' or creator_account_id = auth.uid())
  );

-- Line items: office reads all (unchanged); a field creator reads /
-- edits / deletes ONLY their own quick-estimate draft lines, never
-- another member's, and can never approve (status must stay draft —
-- the approval-gate trigger also blocks draft->approved for field).
drop policy if exists line_items_select_office on public.line_items;
create policy line_items_select_office on public.line_items
  for select using (
    workspace_id = private.current_workspace_id()
    and (
      private."current_role"() = 'office'
      or exists (
        select 1 from public.quick_estimates q
         where q.id = line_items.quick_estimate_id
           and q.creator_account_id = auth.uid()
      )
    )
  );
drop policy if exists line_items_update_office on public.line_items;
create policy line_items_update_office on public.line_items
  for update using (
    workspace_id = private.current_workspace_id()
    and (
      private."current_role"() = 'office'
      or exists (
        select 1 from public.quick_estimates q
         where q.id = line_items.quick_estimate_id
           and q.creator_account_id = auth.uid()
           and q.status = 'draft'
      )
    )
  ) with check (
    workspace_id = private.current_workspace_id()
    and (
      private."current_role"() = 'office'
      or (
        status = 'draft'
        and exists (
          select 1 from public.quick_estimates q
           where q.id = line_items.quick_estimate_id
             and q.creator_account_id = auth.uid()
             and q.status = 'draft'
        )
      )
    )
  );
drop policy if exists line_items_insert_member on public.line_items;
create policy line_items_insert_member on public.line_items
  for insert with check (
    workspace_id = private.current_workspace_id()
    and (
      quick_estimate_id is null
      or private."current_role"() = 'office'
      or exists (
        select 1 from public.quick_estimates q
         where q.id = line_items.quick_estimate_id
           and q.creator_account_id = auth.uid()
           and q.status = 'draft'
      )
    )
  );
drop policy if exists line_items_delete_office on public.line_items;
create policy line_items_delete_office on public.line_items
  for delete using (
    workspace_id = private.current_workspace_id()
    and (
      private."current_role"() = 'office'
      or exists (
        select 1 from public.quick_estimates q
         where q.id = line_items.quick_estimate_id
           and q.creator_account_id = auth.uid()
           and q.status = 'draft'
      )
    )
  );

-- Photos / voice notes: job rows keep workspace-member access
-- (unchanged); quick-estimate rows are creator + office only.
drop policy if exists photos_select_member on public.photos;
create policy photos_select_member on public.photos
  for select using (
    workspace_id = private.current_workspace_id()
    and (
      quick_estimate_id is null
      or private."current_role"() = 'office'
      or exists (
        select 1 from public.quick_estimates q
         where q.id = photos.quick_estimate_id
           and q.creator_account_id = auth.uid()
      )
    )
  );
drop policy if exists photos_insert_member on public.photos;
create policy photos_insert_member on public.photos
  for insert with check (
    workspace_id = private.current_workspace_id()
    and (
      quick_estimate_id is null
      or private."current_role"() = 'office'
      or exists (
        select 1 from public.quick_estimates q
         where q.id = photos.quick_estimate_id
           and q.creator_account_id = auth.uid()
           and q.status = 'draft'
      )
    )
  );
drop policy if exists photos_update_member on public.photos;
create policy photos_update_member on public.photos
  for update using (
    workspace_id = private.current_workspace_id()
    and (
      quick_estimate_id is null
      or private."current_role"() = 'office'
      or exists (
        select 1 from public.quick_estimates q
         where q.id = photos.quick_estimate_id
           and q.creator_account_id = auth.uid()
      )
    )
  ) with check (workspace_id = private.current_workspace_id());
drop policy if exists photos_delete_member on public.photos;
create policy photos_delete_member on public.photos
  for delete using (
    workspace_id = private.current_workspace_id()
    and (
      quick_estimate_id is null
      or private."current_role"() = 'office'
      or exists (
        select 1 from public.quick_estimates q
         where q.id = photos.quick_estimate_id
           and q.creator_account_id = auth.uid()
      )
    )
  );

drop policy if exists voice_notes_select_member on public.voice_notes;
create policy voice_notes_select_member on public.voice_notes
  for select using (
    workspace_id = private.current_workspace_id()
    and (
      quick_estimate_id is null
      or private."current_role"() = 'office'
      or exists (
        select 1 from public.quick_estimates q
         where q.id = voice_notes.quick_estimate_id
           and q.creator_account_id = auth.uid()
      )
    )
  );
drop policy if exists voice_notes_insert_member on public.voice_notes;
create policy voice_notes_insert_member on public.voice_notes
  for insert with check (
    workspace_id = private.current_workspace_id()
    and (
      quick_estimate_id is null
      or private."current_role"() = 'office'
      or exists (
        select 1 from public.quick_estimates q
         where q.id = voice_notes.quick_estimate_id
           and q.creator_account_id = auth.uid()
           and q.status = 'draft'
      )
    )
  );

-- Conversion: one transaction. Service-role only (the app checks the
-- caller's session/role first, then calls this with the verified
-- actor; the function re-checks membership + visibility itself).
-- Creates or reuses the customer, inserts the job assigned to the
-- estimate's creator (free-limit trigger counts it), moves lines /
-- photos / notes, marks the draft converted, logs job history.
create or replace function public.convert_quick_estimate(
  p_quick_id bigint,
  p_workspace_id bigint,
  p_actor_account_id uuid,
  p_customer_id bigint,
  p_customer_name text,
  p_customer_phone text,
  p_address text,
  p_title text
)
returns table (job_id bigint, customer_id bigint)
language plpgsql
security definer
set search_path to ''
as $$
declare
  q record;
  actor_role text;
  cust_id bigint;
  new_job_id bigint;
  job_title text;
begin
  select role::text into actor_role
    from public.memberships
   where account_id = p_actor_account_id
     and workspace_id = p_workspace_id;
  if actor_role is null then
    raise exception 'Not a member of this business.';
  end if;

  select * into q
    from public.quick_estimates
   where id = p_quick_id and workspace_id = p_workspace_id
   for update;
  if q is null then
    raise exception 'Quick estimate not found.';
  end if;
  if actor_role <> 'office' and q.creator_account_id is distinct from p_actor_account_id then
    raise exception 'Quick estimate not found.';
  end if;
  if q.status <> 'draft' then
    raise exception 'This quick estimate was already %.' , q.status;
  end if;

  if p_customer_id is not null then
    select id into cust_id from public.customers
     where id = p_customer_id and workspace_id = p_workspace_id;
    if cust_id is null then
      raise exception 'That customer is not in this business.';
    end if;
  else
    if coalesce(trim(p_customer_name), '') = '' then
      raise exception 'Add the customer name before converting.';
    end if;
    -- Same phone already on file: reuse that customer instead of
    -- creating a duplicate.
    if coalesce(trim(p_customer_phone), '') <> '' then
      select id into cust_id from public.customers
       where workspace_id = p_workspace_id
         and phone = trim(p_customer_phone)
       order by id asc
       limit 1;
    end if;
    if cust_id is null then
      insert into public.customers (workspace_id, name, phone, email, address, notes)
      values (
        p_workspace_id,
        trim(p_customer_name),
        coalesce(trim(p_customer_phone), ''),
        '',
        coalesce(trim(p_address), ''),
        ''
      )
      returning id into cust_id;
    end if;
  end if;

  job_title := coalesce(nullif(trim(p_title), ''), nullif(trim(q.title), ''), 'Estimate job');
  insert into public.jobs (
    workspace_id, customer_id, title, description, address,
    status, scheduled_date, assigned_account_id
  ) values (
    p_workspace_id,
    cust_id,
    left(job_title, 160),
    q.description,
    coalesce(nullif(trim(p_address), ''), q.address),
    'lead',
    null,
    q.creator_account_id
  )
  returning id into new_job_id;

  update public.line_items
     set job_id = new_job_id, quick_estimate_id = null
   where quick_estimate_id = q.id and workspace_id = p_workspace_id;
  update public.photos
     set job_id = new_job_id, quick_estimate_id = null
   where quick_estimate_id = q.id and workspace_id = p_workspace_id;
  update public.voice_notes
     set job_id = new_job_id, quick_estimate_id = null
   where quick_estimate_id = q.id and workspace_id = p_workspace_id;

  update public.quick_estimates
     set status = 'converted',
         converted_customer_id = cust_id,
         converted_job_id = new_job_id
   where id = q.id;

  insert into public.job_events (workspace_id, job_id, account_id, actor_name, type, detail)
  values (
    p_workspace_id, new_job_id, p_actor_account_id,
    coalesce(nullif(q.creator_name, ''), 'A teammate'),
    'created', 'Job created from a quick estimate'
  );

  return query select new_job_id, cust_id;
end;
$$;
revoke all on function public.convert_quick_estimate(bigint, bigint, uuid, bigint, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.convert_quick_estimate(bigint, bigint, uuid, bigint, text, text, text, text)
  to service_role;
