-- NOT YET APPLIED. Idempotent.
-- The app no longer uses Supabase (transfer metadata lives in R2), but 001 created
-- `transfers` / `files` without RLS. If those tables exist in any Supabase project,
-- they are readable/writable by the anon key via PostgREST. Enable RLS with no
-- policies (deny-all for anon/authenticated; service_role bypasses RLS).
do $$
begin
  if to_regclass('public.transfers') is not null then
    execute 'alter table public.transfers enable row level security';
    execute 'revoke all on public.transfers from anon, authenticated';
  end if;
  if to_regclass('public.files') is not null then
    execute 'alter table public.files enable row level security';
    execute 'revoke all on public.files from anon, authenticated';
  end if;
end $$;
