import { publishImages } from '../_shared/ig.js';
import { CORS, getSecret, json, serviceClient, SUPABASE_URL } from '../_shared/db.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const db = serviceClient();

  // Only a signed-in user may publish.
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: userData } = jwt ? await db.auth.getUser(jwt) : { data: { user: null } };
  if (!userData?.user) return json({ error: 'unauthorized' }, 401);

  let body: { tellId?: unknown; imagePaths?: unknown };
  try { body = await req.json(); } catch { return json({ error: 'bad_json' }, 400); }
  const tellId = Number(body.tellId);
  const paths = body.imagePaths;
  if (!Number.isInteger(tellId) || tellId <= 0
    || !Array.isArray(paths) || paths.length < 1 || paths.length > 10
    || !paths.every((p) => typeof p === 'string' && p.startsWith(`${tellId}/`) && !p.includes('..'))) {
    return json({ error: 'bad_request' }, 400);
  }

  // Atomic claim: a second press (or second device) gets 409 instead of a duplicate post.
  const { data: claimed, error: claimError } = await db.rpc('claim_tell', { p_id: tellId });
  if (claimError) return json({ error: 'claim_failed', message: claimError.message }, 500);
  if (!claimed?.id) return json({ error: 'already_publishing_or_published' }, 409);

  const fail = async (message: string, status = 502) => {
    await db.from('tells').update({ status: 'failed', error: message, image_paths: paths }).eq('id', tellId);
    return json({ error: 'publish_failed', message }, status);
  };

  // From here on, every path must leave the row 'published' or 'failed' — never stuck in 'publishing'.
  try {
    const [igUserId, token] = await Promise.all([getSecret(db, 'ig_user_id'), getSecret(db, 'ig_access_token')]);
    if (!igUserId || !token) return await fail('尚未設定 IG 使用者 ID 或 access token', 400);

    const imageUrls = (paths as string[]).map((p) => `${SUPABASE_URL}/storage/v1/object/public/posts/${p}`);
    const { mediaId, permalink } = await publishImages({ fetchFn: fetch, igUserId, token, imageUrls });
    const done = {
      status: 'published',
      ig_media_id: mediaId,
      ig_permalink: permalink,
      published_at: new Date().toISOString(),
      image_paths: paths,
      error: null,
    };
    let { error } = await db.from('tells').update(done).eq('id', tellId);
    if (error) ({ error } = await db.from('tells').update(done).eq('id', tellId)); // one retry
    return json({ ok: true, mediaId, permalink, ...(error ? { warning: error.message } : {}) });
  } catch (e) {
    const step = (e as { step?: string }).step;
    return await fail(`${step ? `[${step}] ` : ''}${(e as Error).message ?? String(e)}`);
  }
});
