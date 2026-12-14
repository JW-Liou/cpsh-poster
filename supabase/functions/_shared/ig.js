// Instagram API with Instagram Login: publish single images or carousels, refresh long-lived tokens.
// Plain JS (fetch injected) so Deno functions and Node tests share it.

export const IG_API = 'https://graph.instagram.com';

export class IgError extends Error {
  /** @param {'container'|'status'|'publish'|'permalink'|'refresh'} step */
  constructor(step, message) {
    super(message);
    this.name = 'IgError';
    this.step = step;
  }
}

async function call(fetchFn, step, method, path, params) {
  const qs = new URLSearchParams(params);
  let res;
  try {
    res = method === 'GET'
      ? await fetchFn(`${IG_API}${path}?${qs}`)
      : await fetchFn(`${IG_API}${path}`, {
        method,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: qs.toString(),
      });
  } catch (e) {
    throw new IgError(step, `連不上 IG：${e?.message ?? e}`);
  }
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok || json?.error) {
    throw new IgError(step, json?.error?.message ?? `IG HTTP ${res.status}`);
  }
  return json;
}

/**
 * @param {{fetchFn: typeof fetch, igUserId: string, token: string, imageUrls: string[],
 *          pollMs?: number, timeoutMs?: number, sleep?: (ms: number) => Promise<void>}} p
 * @returns {Promise<{mediaId: string, permalink: string|null}>}
 */
export async function publishImages({
  fetchFn, igUserId, token, imageUrls,
  pollMs = 2000, timeoutMs = 60000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  if (!imageUrls?.length || imageUrls.length > 10) {
    throw new IgError('container', `圖片數量必須是 1 到 10 張（目前 ${imageUrls?.length ?? 0} 張）`);
  }
  const auth = { access_token: token };
  const mediaPath = `/${igUserId}/media`;

  let containerId;
  if (imageUrls.length === 1) {
    ({ id: containerId } = await call(fetchFn, 'container', 'POST', mediaPath, { image_url: imageUrls[0], ...auth }));
  } else {
    const children = [];
    for (const url of imageUrls) {
      const { id } = await call(fetchFn, 'container', 'POST', mediaPath, { image_url: url, is_carousel_item: 'true', ...auth });
      children.push(id);
    }
    ({ id: containerId } = await call(fetchFn, 'container', 'POST', mediaPath, {
      media_type: 'CAROUSEL', children: children.join(','), ...auth,
    }));
  }

  const attempts = Math.max(1, Math.ceil(timeoutMs / pollMs));
  for (let i = 0; ; i++) {
    const { status_code: code, status } = await call(fetchFn, 'status', 'GET', `/${containerId}`, { fields: 'status_code', ...auth });
    if (code === 'FINISHED') break;
    if (code === 'ERROR' || code === 'EXPIRED') throw new IgError('status', `IG 處理圖片失敗（${code}${status ? `：${status}` : ''}）`);
    if (i + 1 >= attempts) throw new IgError('status', 'IG 處理圖片逾時');
    await sleep(pollMs);
  }

  const { id: mediaId } = await call(fetchFn, 'publish', 'POST', `/${igUserId}/media_publish`, { creation_id: containerId, ...auth });

  let permalink = null;
  try {
    ({ permalink = null } = await call(fetchFn, 'permalink', 'GET', `/${mediaId}`, { fields: 'permalink', ...auth }));
  } catch { /* published anyway; link is optional */ }
  return { mediaId, permalink };
}

/**
 * @param {typeof fetch} fetchFn
 * @param {string} token
 * @returns {Promise<{accessToken: string, expiresAt: Date}>}
 */
export async function refreshIgToken(fetchFn, token) {
  const r = await call(fetchFn, 'refresh', 'GET', '/refresh_access_token', { grant_type: 'ig_refresh_token', access_token: token });
  return { accessToken: r.access_token, expiresAt: new Date(Date.now() + r.expires_in * 1000) };
}
