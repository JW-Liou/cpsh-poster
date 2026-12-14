select cron.schedule(
  'refresh-ig-token-weekly',
  '0 3 * * 1',
  $$ select net.http_post(
       url := 'https://rcjeriecevsswajjpqrw.supabase.co/functions/v1/refresh-ig-token',
       headers := '{"Content-Type":"application/json","apikey":"sb_publishable_7r6a_KzQoF9faIMuCnt7xg_V4OufkvG"}'::jsonb,
       body := '{}'::jsonb
     ); $$
);
