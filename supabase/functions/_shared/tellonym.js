// Reads the logged-in user's Tellonym inbox through the same private endpoint the web app uses.
// Plain JS so both Deno (edge functions) and Node (tests) can import it.

export const TELLONYM_INBOX = 'https://tellonym.me/api/tells/inbox/web';

export class TellonymError extends Error {
  /** @param {'auth'|'blocked'|'format'|'network'} kind */
  constructor(kind, message) {
    super(message);
    this.name = 'TellonymError';
    this.kind = kind;
  }
}

/**
 * @typedef {{tellonymId: string, text: string, receivedAt: string|null}} ParsedTell
 * @param {unknown} json
 * @returns {ParsedTell[]}
 */
export function parseTells(json) {
  const list = Array.isArray(json?.entities) ? json.entities
    : Array.isArray(json?.tells) ? json.tells
    : Array.isArray(json?.data?.tells) ? json.data.tells
    : null;
  if (!list) throw new TellonymError('format', 'response has no tells list');
  return list
    .filter((t) => t && t.id != null && typeof t.tell === 'string' && t.tell.trim() !== '')
    .filter((t) => !t.isWelcomeTell && !t.isFromTellonym)
    .map((t) => ({
      tellonymId: String(t.id),
      text: t.tell,
      receivedAt: typeof t.createdAt === 'string' ? t.createdAt : null,
    }));
}

/**
 * @param {typeof fetch} fetchFn
 * @param {string} token
 * @param {number} [limit]
 * @returns {Promise<ParsedTell[]>}
 */
export async function fetchInbox(fetchFn, token, limit = 50) {
  let res;
  try {
    res = await fetchFn(`${TELLONYM_INBOX}?limit=${limit}`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    });
  } catch (e) {
    throw new TellonymError('network', String(e?.message ?? e));
  }
  if (res.status === 401 || res.status === 403) {
    throw new TellonymError('auth', `Tellonym rejected the token (HTTP ${res.status})`);
  }
  const body = await res.text();
  let json;
  try {
    json = JSON.parse(body);
  } catch {
    throw new TellonymError('blocked', `Tellonym returned a non-JSON page (HTTP ${res.status})`);
  }
  if (!res.ok) {
    throw new TellonymError('network', `Tellonym HTTP ${res.status}`);
  }
  return parseTells(json);
}
