import { fetchInbox } from '../_shared/tellonym.js';
import { CORS, getSecret, getStatus, json, serviceClient, setStatus } from '../_shared/db.ts';

const THROTTLE_MS = 60_000;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  const db = serviceClient();
  const status = await getStatus(db);
  if (status.last_fetch_at && Date.now() - Date.parse(status.last_fetch_at) < THROTTLE_MS) {
    return json({ skipped: 'throttled' });
  }
  // Stamp the attempt first so failures are throttled too.
  await setStatus(db, { last_fetch_at: new Date().toISOString() });

  const token = await getSecret(db, 'tellonym_token');
  if (!token) {
    await setStatus(db, { last_fetch_error: 'auth: 尚未設定 Tellonym token' });
    return json({ error: 'no_token' }, 400);
  }

  try {
    const tells = await fetchInbox(fetch, token, 50);
    // Backlog rule: everything seen on the very first fetch goes in as skipped.
    const initialStatus = status.first_fetch_done ? 'new' : 'skipped';
    const rows = tells.map((t) => ({
      tellonym_id: t.tellonymId,
      original_text: t.text,
      received_at: t.receivedAt,
      status: initialStatus,
    }));
    let inserted = 0;
    if (rows.length) {
      const { data, error } = await db.from('tells')
        .upsert(rows, { onConflict: 'tellonym_id', ignoreDuplicates: true })
        .select('id');
      if (error) throw error;
      inserted = data?.length ?? 0;
    }
    await setStatus(db, { last_fetch_error: null, first_fetch_done: true });
    return json({ inserted, seen: tells.length });
  } catch (e) {
    const kind = (e as { kind?: string }).kind ?? 'error';
    const message = (e as Error).message ?? String(e);
    await setStatus(db, { last_fetch_error: `${kind}: ${message}` });
    return json({ error: kind, message }, 502);
  }
});
