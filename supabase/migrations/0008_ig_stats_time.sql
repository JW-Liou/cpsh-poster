-- IG's daily insight numbers split days on US Pacific time: record just before that day ends
-- (07:50 UTC = 15:50 Taipei) instead of at 23:55 Taipei.
select cron.alter_job(
  (select jobid from cron.job where jobname = 'ig-stats-daily'),
  schedule := '50 7 * * *'
);
