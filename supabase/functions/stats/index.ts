import { statsFromIg } from '../_shared/igstats.js';
import { CORS, getSecret, getStatus, json, serviceClient, setStatus } from '../_shared/db.ts';

// Three IG API reads per refresh: at most one every 20 minutes (daily cron + 更新 button).
const THROTTLE_MS = 20 * 60_000;

const taipeiDay = (ms: number) => new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  // Public like fetch-tells (pg_cron calls it with the publishable key); returns no data, only whether it ran.
  const db = serviceClient();
  const status = await getStatus(db);
  if (status.last_stats_at && Date.now() - Date.parse(status.last_stats_at) < THROTTLE_MS) {
    return json({ skipped: 'throttled', last: status.last_stats_at });
  }
  await setStatus(db, { last_stats_at: new Date().toISOString() });

  try {
    const [igUserId, token] = await Promise.all([getSecret(db, 'ig_user_id'), getSecret(db, 'ig_access_token')]);
    if (!igUserId || !token) throw new Error('尚未設定 IG token 或 IG 使用者 ID');
    const { insightsError, ...stats } = await statsFromIg({ fetchFn: fetch, igUserId, token });
    const { error } = await db.from('ig_stats').upsert({
      day: taipeiDay(Date.now()),
      followers: stats.followers,
      data: stats,
      fetched_at: new Date().toISOString(),
    });
    if (error) throw error;
    await setStatus(db, {
      last_stats_error: insightsError ? `帳號和貼文已更新，但 IG 洞察報告（觸及、互動）沒抓到：${insightsError}` : null,
    });
    return json({ ok: true });
  } catch (e) {
    const message = (e as Error).message ?? String(e);
    await setStatus(db, { last_stats_error: message });
    return json({ error: 'stats_failed', message }, 502);
  }
});
