-- Feature toggles + business-size preset (Dec 15, 2026).
-- features: jsonb map of WorkspaceFeatures booleans (lib/features.ts).
-- business_size: 'solo' | 'small_team' | 'company' chosen at creation.
-- Both nullable: code resolves defaults when absent, so this migration
-- is safe to apply before or after the code deploy.
alter table public.workspaces
  add column if not exists features jsonb,
  add column if not exists business_size text;
