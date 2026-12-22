// Pure UI rules (no DOM, no network) so they can be tested in Node.

// Instagram's publishing API accepts JPEG only.
export const IMAGE_MIME = 'image/jpeg';
export const IMAGE_QUALITY = 0.92;
export const STALE_PUBLISHING_MS = 5 * 60_000; // matches claim_tell's reclaim window

/** Storage path for page `index` (0-based) of a tell's images. */
export function imagePath(tellId, stamp, index) {
  return `${tellId}/${stamp}-${index + 1}.jpg`;
}

/** The latest rows plus every row still waiting, as one list: newest first, rows without a date last. */
export function mergeTells(recent, waiting) {
  const byId = new Map([...recent, ...waiting].map((t) => [t.id, t]));
  const time = (t) => (t.received_at ? Date.parse(t.received_at) : -Infinity);
  return [...byId.values()].sort((a, b) => (time(a) === time(b) ? 0 : time(b) - time(a)));
}

/** The text that will actually be posted: an open editor wins over saved text. Null when blank. */
export function textToPublish(tell, editorValue) {
  const text = editorValue ?? tell.edited_text ?? tell.original_text ?? '';
  return text.trim() === '' ? null : text;
}

export function isStalePublishing(tell, now = Date.now()) {
  return tell.status === 'publishing' && now - Date.parse(tell.updated_at) > STALE_PUBLISHING_MS;
}

/**
 * Which buttons a card shows.
 * @returns {{edit: boolean, skip: 'skip'|'restore'|null, publish: 'publish'|'retry'|'busy'|null}}
 */
export function cardActions(tell, now = Date.now()) {
  switch (tell.status) {
    case 'published': return { edit: false, skip: null, publish: null };
    case 'publishing': return { edit: false, skip: null, publish: isStalePublishing(tell, now) ? 'retry' : 'busy' };
    case 'failed': return { edit: true, skip: 'skip', publish: 'retry' };
    case 'skipped': return { edit: true, skip: 'restore', publish: 'publish' };
    default: return { edit: true, skip: 'skip', publish: 'publish' };
  }
}

/** True for a Make.com custom-webhook URL (https://hook.<zone>.make.com/…). */
export function isMakeWebhookUrl(s) {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && /^hook\.[a-z0-9-]+\.make\.com$/i.test(u.hostname) && u.pathname.length > 1;
  } catch {
    return false;
  }
}

// Font size chosen in the editor (A− / A+), in px on the 1080px template. null = automatic.
export const FONT_SIZE_MIN = 24;
export const FONT_SIZE_MAX = 96;
export const FONT_SIZE_STEP = 4;
/** Next size after pressing A+ (dir 1) or A− (dir -1), stepping from the size the preview shows. */
export function nextFontSize(chosen, shown, dir) {
  const base = shown ?? chosen ?? 56;
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, base + dir * FONT_SIZE_STEP));
}

/** Index of the image in view in a horizontally scrolled strip of `count` images `width` wide. */
export function visiblePage(scrollLeft, width, count) {
  if (!(width > 0)) return 0;
  return Math.min(count - 1, Math.max(0, Math.round(scrollLeft / width)));
}

/**
 * Everything a card shows about its row. Same key after a reload → the card on screen is kept as is,
 * so an editor open on it (its text, cursor and the phone keyboard) survives another post being published.
 */
export function cardKey(t, now = Date.now()) {
  return JSON.stringify([t.status, t.updated_at, t.original_text, t.edited_text, t.font_size, t.error,
    t.published_at, t.ig_permalink, isStalePublishing(t, now)]);
}

/**
 * Make `parent`'s children exactly `nodes`, touching only what differs: a node already in place is
 * never moved (moving a focused textarea would blur it). Returns the nodes taken out.
 */
export function syncChildren(parent, nodes) {
  // Take out what is no longer wanted first, so the cards after it stay where they are.
  const wanted = new Set(nodes);
  const removed = [];
  for (let cur = parent.firstChild; cur;) {
    const next = cur.nextSibling;
    if (!wanted.has(cur)) { parent.removeChild(cur); removed.push(cur); }
    cur = next;
  }
  let cur = parent.firstChild;
  for (const n of nodes) {
    if (cur === n) { cur = cur.nextSibling; continue; }
    parent.insertBefore(n, cur);
  }
  return removed;
}
