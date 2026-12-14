create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Every 10 minutes: pull new Tellonym submissions (function is public + self-throttled; publishable key is public).
select cron.schedule(
  'fetch-tells-every-10m',
  '*/10 * * * *',
  $$ select net.http_post(
       url := 'https://rcjeriecevsswajjpqrw.supabase.co/functions/v1/fetch-tells',
       headers := '{"Content-Type":"application/json","apikey":"sb_publishable_7r6a_KzQoF9faIMuCnt7xg_V4OufkvG"}'::jsonb,
       body := '{}'::jsonb
     ); $$
);
