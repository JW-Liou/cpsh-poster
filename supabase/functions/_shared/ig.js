// Instagram API (Instagram login or unified/Facebook login): publish single images or carousels, refresh long-lived tokens.
// Plain JS (fetch injected) so Deno functions and Node tests share it.

export const IG_API = 'https://graph.instagram.com';
export const FB_API = 'https://graph.facebook.com';

// Instagram-login tokens (IG…) live on graph.instagram.com and expire after 60 days.
// Tokens from "API setup with unified login" (Facebook system-user tokens, EAA…) live on
// graph.facebook.com and never expire. Same /{ig-user-id}/media endpoints on both.
export const apiBase = (token) => (String(token).startsWith('IG') ? IG_API : FB_API);
export const tokenExpires = (token) => String(token).startsWith('IG');

export class IgError extends Error {
  /** @param {'container'|'status'|'publish'|'permalink'|'refresh'|'stats'} step */
  constructor(step, message) {
    super(message);
    this.name = 'IgError';
    this.step = step;
  }
}

// ctx: { token, requestTimeoutMs } — every request gets its own timeout, and the token is
// scrubbed from any error text (fetch errors can echo the full URL, which carries the token).
async function call(fetchFn, ctx, step, method, path, params) {
  const qs = new URLSearchParams({ ...params, access_token: ctx.token });
  const scrub = (m) => String(m).split(ctx.token).join('***');
  const signal = AbortSignal.timeout(ctx.requestTimeoutMs);
  const host = apiBase(ctx.token);
  let res;
  try {
    res = method === 'GET'
      ? await fetchFn(`${host}${path}?${qs}`, { signal })
      : await fetchFn(`${host}${path}`, {
        method,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: qs.toString(),
        signal,
      });
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    throw new IgError(step, timedOut ? 'IG 沒有回應（逾時）' : `連不上 IG：${scrub(e?.message ?? e)}`);
  }
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok || json?.error) {
    throw new IgError(step, scrub(json?.error?.message ?? `IG HTTP ${res.status}`));
  }
  return json;
}

/** One read-only GET against the IG API (host picked from the token, token scrubbed from errors). */
export function igGet(fetchFn, token, path, params = {}, { step = 'stats', requestTimeoutMs = 20000 } = {}) {
  return call(fetchFn, { token, requestTimeoutMs }, step, 'GET', path, params);
}

/**
 * @param {{fetchFn: typeof fetch, igUserId: string, token: string, imageUrls: string[],
 *          pollMs?: number, timeoutMs?: number, requestTimeoutMs?: number,
 *          sleep?: (ms: number) => Promise<void>}} p
 * @returns {Promise<{mediaId: string, permalink: string|null}>}
 */
export async function publishImages({
  fetchFn, igUserId, token, imageUrls,
  pollMs = 2000, timeoutMs = 60000, requestTimeoutMs = 20000,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  if (!imageUrls?.length || imageUrls.length > 10) {
    throw new IgError('container', `圖片數量必須是 1 到 10 張（目前 ${imageUrls?.length ?? 0} 張）`);
  }
  const ctx = { token, requestTimeoutMs };
  const mediaPath = `/${igUserId}/media`;

  let containerId;
  if (imageUrls.length === 1) {
    ({ id: containerId } = await call(fetchFn, ctx, 'container', 'POST', mediaPath, { image_url: imageUrls[0] }));
  } else {
    const children = [];
    for (const url of imageUrls) {
      const { id } = await call(fetchFn, ctx, 'container', 'POST', mediaPath, { image_url: url, is_carousel_item: 'true' });
      children.push(id);
    }
    ({ id: containerId } = await call(fetchFn, ctx, 'container', 'POST', mediaPath, {
      media_type: 'CAROUSEL', children: children.join(',')
    }));
  }

  const attempts = Math.max(1, Math.ceil(timeoutMs / pollMs));
  for (let i = 0; ; i++) {
    const { status_code: code, status } = await call(fetchFn, ctx, 'status', 'GET', `/${containerId}`, { fields: 'status_code' });
    if (code === 'FINISHED') break;
    if (code === 'ERROR' || code === 'EXPIRED') throw new IgError('status', `IG 處理圖片失敗（${code}${status ? `：${status}` : ''}）`);
    if (i + 1 >= attempts) throw new IgError('status', 'IG 處理圖片逾時');
    await sleep(pollMs);
  }

  const { id: mediaId } = await call(fetchFn, ctx, 'publish', 'POST', `/${igUserId}/media_publish`, { creation_id: containerId });

  let permalink = null;
  try {
    ({ permalink = null } = await call(fetchFn, ctx, 'permalink', 'GET', `/${mediaId}`, { fields: 'permalink' }));
  } catch { /* published anyway; link is optional */ }
  return { mediaId, permalink };
}

/**
 * @param {typeof fetch} fetchFn
 * @param {string} token
 * @returns {Promise<{accessToken: string, expiresAt: Date}>}
 */
export async function refreshIgToken(fetchFn, token, requestTimeoutMs = 20000) {
  const r = await call(fetchFn, { token, requestTimeoutMs }, 'refresh', 'GET', '/refresh_access_token', { grant_type: 'ig_refresh_token' });
  return { accessToken: r.access_token, expiresAt: new Date(Date.now() + r.expires_in * 1000) };
}
