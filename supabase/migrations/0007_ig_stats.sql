-- Daily Instagram account snapshots (one row per Taipei day, latest fetch wins), read by the site's 數據 page.
create table public.ig_stats (
  day date primary key,
  followers integer,
  data jsonb not null,
  fetched_at timestamptz not null default now()
);
alter table public.ig_stats enable row level security;
create policy ig_stats_select on public.ig_stats for select to authenticated using (true);
-- Writes: service role only (the stats edge function).

alter table public.app_status
  add column last_stats_at timestamptz,
  add column last_stats_error text;

-- 23:55 Taipei every day: keep that day's follower count (IG itself keeps only 30 days).
select cron.schedule(
  'ig-stats-daily',
  '55 15 * * *',
  $$ select net.http_post(
       url := 'https://rcjeriecevsswajjpqrw.supabase.co/functions/v1/stats',
       headers := '{"Content-Type":"application/json","apikey":"sb_publishable_7r6a_KzQoF9faIMuCnt7xg_V4OufkvG"}'::jsonb,
       body := '{}'::jsonb
     ); $$
);
