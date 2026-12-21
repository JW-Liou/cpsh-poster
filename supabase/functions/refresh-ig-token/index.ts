import { refreshIgToken, tokenExpires } from '../_shared/ig.js';
import { CORS, getSecret, getStatus, json, serviceClient, setSecretValue, setStatus } from '../_shared/db.ts';

const DAY = 86_400_000;

// Safe to call any time: it only refreshes when the token is >24h old and expires within 30 days (or expiry unknown).
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const db = serviceClient();
  const token = await getSecret(db, 'ig_access_token');
  if (!token) return json({ skipped: 'no_token' });
  if (!tokenExpires(token)) return json({ skipped: 'never_expires' });

  const s = await getStatus(db);
  const refreshedAt = s.ig_token_refreshed_at ? Date.parse(s.ig_token_refreshed_at) : 0;
  const expiresAt = s.ig_token_expires_at ? Date.parse(s.ig_token_expires_at) : null;
  if (Date.now() - refreshedAt < DAY) return json({ skipped: 'too_recent' });
  if (expiresAt !== null && expiresAt - Date.now() > 30 * DAY) return json({ skipped: 'not_due' });

  try {
    const { accessToken, expiresAt: next } = await refreshIgToken(fetch, token);
    await setSecretValue(db, 'ig_access_token', accessToken);
    await setStatus(db, {
      ig_token_expires_at: next.toISOString(),
      ig_token_refreshed_at: new Date().toISOString(),
      ig_refresh_error: null,
    });
    return json({ ok: true });
  } catch (e) {
    // Detail goes to app_status (readable only when logged in), never to this public response.
    const message = String((e as Error).message ?? e).split(token).join('***');
    await setStatus(db, { ig_refresh_error: `${new Date().toISOString()} ${message}` });
    return json({ error: 'refresh_failed' }, 502);
  }
});
