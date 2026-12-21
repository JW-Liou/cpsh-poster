import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishImages, refreshIgToken, IgError, IG_API, apiBase, tokenExpires } from '../supabase/functions/_shared/ig.js';

// Fake Graph API: `routes` maps "METHOD path" (path without host/query) to a list of responses served in order.
function fakeIg(routes) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    const body = init.body ? Object.fromEntries(new URLSearchParams(init.body)) : {};
    calls.push({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), body });
    const key = `${method} ${u.pathname}`;
    const queue = routes[key];
    if (!queue || !queue.length) throw new Error(`unexpected call ${key}`);
    const r = queue.length > 1 ? queue.shift() : queue[0];
    if (r === 'throw') throw new TypeError('network down');
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetchFn, calls };
}
const ok = (body) => ({ status: 200, body });
const sleeps = [];
const sleep = async (ms) => { sleeps.push(ms); };
const base = { igUserId: '123', token: 'tok', sleep };

test('single image: create → poll → publish → permalink, no caption', async () => {
  const { fetchFn, calls } = fakeIg({
    'POST /123/media': [ok({ id: 'c1' })],
    'GET /c1': [ok({ status_code: 'FINISHED' })],
    'POST /123/media_publish': [ok({ id: 'm1' })],
    'GET /m1': [ok({ permalink: 'https://instagram.com/p/x' })],
  });
  const r = await publishImages({ ...base, fetchFn, imageUrls: ['https://img/1.png'] });
  assert.deepEqual(r, { mediaId: 'm1', permalink: 'https://instagram.com/p/x' });
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`),
    ['POST /123/media', 'GET /c1', 'POST /123/media_publish', 'GET /m1']);
  assert.equal(calls[0].body.image_url, 'https://img/1.png');
  assert.equal(calls[0].body.access_token, 'tok');
  assert.equal('caption' in calls[0].body, false);
  assert.equal(calls[1].query.fields, 'status_code');
  assert.equal(calls[2].body.creation_id, 'c1');
  assert.equal(calls[3].query.fields, 'permalink');
  assert.ok(calls.every((c) => c.query.access_token === 'tok' || c.body.access_token === 'tok'));
});

test('three images: carousel items then a CAROUSEL container', async () => {
  const { fetchFn, calls } = fakeIg({
    'POST /123/media': [ok({ id: 'a' }), ok({ id: 'b' }), ok({ id: 'c' }), ok({ id: 'car' })],
    'GET /car': [ok({ status_code: 'FINISHED' })],
    'POST /123/media_publish': [ok({ id: 'm2' })],
    'GET /m2': [ok({ permalink: 'p' })],
  });
  await publishImages({ ...base, fetchFn, imageUrls: ['u1', 'u2', 'u3'] });
  const media = calls.filter((c) => c.path === '/123/media');
  assert.equal(media.length, 4);
  for (const c of media.slice(0, 3)) assert.equal(c.body.is_carousel_item, 'true');
  assert.equal(media[3].body.media_type, 'CAROUSEL');
  assert.equal(media[3].body.children, 'a,b,c');
  assert.equal(calls.find((c) => c.path === '/123/media_publish').body.creation_id, 'car');
});

test('polls while IN_PROGRESS then succeeds', async () => {
  sleeps.length = 0;
  const { fetchFn } = fakeIg({
    'POST /123/media': [ok({ id: 'c1' })],
    'GET /c1': [ok({ status_code: 'IN_PROGRESS' }), ok({ status_code: 'IN_PROGRESS' }), ok({ status_code: 'FINISHED' })],
    'POST /123/media_publish': [ok({ id: 'm1' })],
    'GET /m1': [ok({ permalink: 'p' })],
  });
  await publishImages({ ...base, fetchFn, imageUrls: ['u'] });
  assert.equal(sleeps.length, 2);
});

test('container ERROR fails at status step', async () => {
  const { fetchFn } = fakeIg({
    'POST /123/media': [ok({ id: 'c1' })],
    'GET /c1': [ok({ status_code: 'ERROR', status: 'Error: image could not be downloaded' })],
  });
  await assert.rejects(publishImages({ ...base, fetchFn, imageUrls: ['u'] }),
    (e) => e instanceof IgError && e.step === 'status');
});

test('container stuck IN_PROGRESS times out at status step', async () => {
  const { fetchFn } = fakeIg({
    'POST /123/media': [ok({ id: 'c1' })],
    'GET /c1': [ok({ status_code: 'IN_PROGRESS' })],
  });
  await assert.rejects(publishImages({ ...base, fetchFn, imageUrls: ['u'], timeoutMs: 10, pollMs: 5 }),
    (e) => e.step === 'status');
});

test('rate limit on publish surfaces the IG message', async () => {
  const { fetchFn } = fakeIg({
    'POST /123/media': [ok({ id: 'c1' })],
    'GET /c1': [ok({ status_code: 'FINISHED' })],
    'POST /123/media_publish': [{ status: 400, body: { error: { message: 'Application request limit reached' } } }],
  });
  await assert.rejects(publishImages({ ...base, fetchFn, imageUrls: ['u'] }),
    (e) => e.step === 'publish' && e.message.includes('Application request limit reached'));
});

test('container creation error fails at container step', async () => {
  const { fetchFn } = fakeIg({
    'POST /123/media': [{ status: 400, body: { error: { message: 'Invalid OAuth access token' } } }],
  });
  await assert.rejects(publishImages({ ...base, fetchFn, imageUrls: ['u'] }),
    (e) => e.step === 'container' && e.message.includes('Invalid OAuth'));
});

test('permalink failure still resolves with null permalink', async () => {
  const { fetchFn } = fakeIg({
    'POST /123/media': [ok({ id: 'c1' })],
    'GET /c1': [ok({ status_code: 'FINISHED' })],
    'POST /123/media_publish': [ok({ id: 'm1' })],
    'GET /m1': ['throw'],
  });
  const r = await publishImages({ ...base, fetchFn, imageUrls: ['u'] });
  assert.deepEqual(r, { mediaId: 'm1', permalink: null });
});

test('rejects 0 or more than 10 images before calling IG', async () => {
  const { fetchFn, calls } = fakeIg({});
  await assert.rejects(publishImages({ ...base, fetchFn, imageUrls: [] }), (e) => e.step === 'container');
  await assert.rejects(publishImages({ ...base, fetchFn, imageUrls: Array(11).fill('u') }), (e) => e.step === 'container');
  assert.equal(calls.length, 0);
});

test('refreshIgToken returns new token and expiry about 60 days out', async () => {
  const { fetchFn, calls } = fakeIg({ 'GET /refresh_access_token': [ok({ access_token: 'n', expires_in: 5184000 })] });
  const before = Date.now();
  const r = await refreshIgToken(fetchFn, 'old');
  assert.equal(r.accessToken, 'n');
  assert.ok(Math.abs(r.expiresAt.getTime() - (before + 5184000 * 1000)) < 5000);
  assert.equal(calls[0].query.grant_type, 'ig_refresh_token');
  assert.equal(calls[0].query.access_token, 'old');
  assert.equal(IG_API, 'https://graph.instagram.com');
});

test('a hung IG request times out instead of hanging forever', async () => {
  const hang = (url, init = {}) => new Promise((_, reject) => {
    init.signal?.addEventListener('abort', () => reject(new DOMException('timed out', 'TimeoutError')));
  });
  await assert.rejects(
    publishImages({ ...base, fetchFn: hang, imageUrls: ['u'], requestTimeoutMs: 20 }),
    (e) => e instanceof IgError && e.step === 'container',
  );
});

test('the access token never appears in error messages', async () => {
  const leaky = async (url) => { throw new TypeError(`error sending request for url (${url})`); };
  await assert.rejects(publishImages({ ...base, token: 'SECRET123', fetchFn: leaky, imageUrls: ['u'] }),
    (e) => !e.message.includes('SECRET123'));
  const { fetchFn } = fakeIg({
    'POST /123/media': [ok({ id: 'c1' })],
    'GET /c1': ['throw'],
  });
  const leakyStatus = async (url, init) => {
    if (String(url).includes('/c1')) throw new TypeError(`error sending request for url (${url})`);
    return fetchFn(url, init);
  };
  await assert.rejects(publishImages({ ...base, token: 'SECRET123', fetchFn: leakyStatus, imageUrls: ['u'] }),
    (e) => e.step === 'status' && !e.message.includes('SECRET123'));
  await assert.rejects(refreshIgToken(leaky, 'SECRET123'), (e) => e.step === 'refresh' && !e.message.includes('SECRET123'));
});

test('Instagram-login tokens use graph.instagram.com; Facebook/system-user tokens use graph.facebook.com', () => {
  assert.equal(apiBase('IGAAabc'), 'https://graph.instagram.com');
  assert.equal(apiBase('EAAabc'), 'https://graph.facebook.com');
});

test('publishing with a Facebook system-user token goes to graph.facebook.com', async () => {
  const { fetchFn: inner } = fakeIg({
    'POST /123/media': [ok({ id: 'c1' })],
    'GET /c1': [ok({ status_code: 'FINISHED' })],
    'POST /123/media_publish': [ok({ id: 'm1' })],
    'GET /m1': [ok({ permalink: 'p' })],
  });
  const hosts = [];
  const fetchFn = (url, init) => { hosts.push(new URL(url).host); return inner(url, init); };
  await publishImages({ ...base, token: 'EAAsys', fetchFn, imageUrls: ['u'] });
  assert.deepEqual([...new Set(hosts)], ['graph.facebook.com']);
});

test('only Instagram-login tokens expire and need the weekly refresh', () => {
  assert.equal(tokenExpires('IGAAabc'), true);
  assert.equal(tokenExpires('EAAabc'), false);
});
