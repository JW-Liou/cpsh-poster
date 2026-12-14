// Pure UI rules (no DOM, no network) so they can be tested in Node.

// Instagram's publishing API accepts JPEG only.
export const IMAGE_MIME = 'image/jpeg';
export const IMAGE_QUALITY = 0.92;
export const STALE_PUBLISHING_MS = 5 * 60_000; // matches claim_tell's reclaim window

/** Storage path for page `index` (0-based) of a tell's images. */
export function imagePath(tellId, stamp, index) {
  return `${tellId}/${stamp}-${index + 1}.jpg`;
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
