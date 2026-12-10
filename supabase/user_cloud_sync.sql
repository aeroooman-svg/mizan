-- Mizan Secure User Cloud Sync Table with Row Level Security (RLS)
-- Run this once in your Supabase Dashboard -> SQL Editor.

create table if not exists public.user_cloud_sync (
  user_id uuid primary key references auth.users(id) on delete cascade,
  wallets jsonb not null default '[]'::jsonb,
  transactions jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_cloud_sync enable row level security;

drop policy if exists "Users can view own sync data" on public.user_cloud_sync;
create policy "Users can view own sync data"
  on public.user_cloud_sync
  for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own sync data" on public.user_cloud_sync;
create policy "Users can insert own sync data"
  on public.user_cloud_sync
  for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own sync data" on public.user_cloud_sync;
create policy "Users can update own sync data"
  on public.user_cloud_sync
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own sync data" on public.user_cloud_sync;
create policy "Users can delete own sync data"
  on public.user_cloud_sync
  for delete
  using (auth.uid() = user_id);
