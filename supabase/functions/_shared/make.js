// Publish through a Make.com scenario instead of the Instagram API directly.
// The scenario: Custom webhook → (1 image: Create a Photo Post | 2–10: Create a Carousel Post)
//   → Webhook response with JSON {"ok": true, "mediaId": "...", "permalink": "..."}.
// Plain JS (fetch injected) so Deno functions and Node tests share it.

export class MakeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MakeError';
    this.step = 'make';
  }
}

const UNSURE = '可能已經發出，請先到 IG 確認，沒有再按重試';

/**
 * @param {{fetchFn: typeof fetch, webhookUrl: string, tellId: number, imageUrls: string[], timeoutMs?: number}} p
 * @returns {Promise<{mediaId: string, permalink: string|null}>}
 */
export async function publishViaMake({ fetchFn, webhookUrl, tellId, imageUrls, timeoutMs = 120000 }) {
  if (!imageUrls?.length || imageUrls.length > 10) {
    throw new MakeError(`圖片數量必須是 1 到 10 張（目前 ${imageUrls?.length ?? 0} 張）`);
  }
  // The webhook URL is a publishing credential: never let it reach an error message.
  const scrub = (m) => String(m).split(webhookUrl).join('(Make webhook)');

  let res;
  try {
    res = await fetchFn(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tellId, imageUrls, count: imageUrls.length }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    throw new MakeError(timedOut
      ? `Make 沒有在時限內回報（逾時）。${UNSURE}`
      : `連不上 Make：${scrub(e?.message ?? e)}`);
  }

  const text = await res.text().catch(() => '');
  if (!res.ok) {
    throw new MakeError(`Make 回報錯誤 HTTP ${res.status}：${scrub(text).slice(0, 300)}`);
  }
  let body = null;
  try { body = JSON.parse(text); } catch { /* e.g. "Accepted" */ }
  if (!body?.mediaId) {
    throw new MakeError(`Make 沒有回傳貼文 ID（情境需要最後的 Webhook response 模組）。${UNSURE}`);
  }
  return { mediaId: String(body.mediaId), permalink: body.permalink || null };
}
