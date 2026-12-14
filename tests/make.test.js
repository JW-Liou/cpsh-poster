import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishViaMake, MakeError } from '../supabase/functions/_shared/make.js';

const HOOK = 'https://hook.eu2.make.com/secret-abc123';
const urls = ['https://x.supabase.co/storage/v1/object/public/posts/7/1-1.jpg'];

function fakeMake(respond) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body && JSON.parse(init.body), signal: init.signal });
    return respond(init);
  };
  return { fetchFn, calls };
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('posts tellId, image URLs and count as JSON to the webhook', async () => {
  const { fetchFn, calls } = fakeMake(() => json({ ok: true, mediaId: 'm1' }));
  await publishViaMake({ fetchFn, webhookUrl: HOOK, tellId: 7, imageUrls: [...urls, urls[0]] });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, HOOK);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers['content-type'], 'application/json');
  assert.deepEqual(calls[0].body, { tellId: 7, imageUrls: [urls[0], urls[0]], count: 2 });
  assert.ok(calls[0].signal, 'request has a timeout signal');
});

test('returns mediaId and permalink from the scenario reply', async () => {
  const { fetchFn } = fakeMake(() => json({ ok: true, mediaId: 'm1', permalink: 'https://www.instagram.com/p/abc/' }));
  assert.deepEqual(await publishViaMake({ fetchFn, webhookUrl: HOOK, tellId: 7, imageUrls: urls }),
    { mediaId: 'm1', permalink: 'https://www.instagram.com/p/abc/' });
});

test('permalink is optional', async () => {
  const { fetchFn } = fakeMake(() => json({ ok: true, mediaId: 'm1' }));
  assert.deepEqual(await publishViaMake({ fetchFn, webhookUrl: HOOK, tellId: 7, imageUrls: urls }), { mediaId: 'm1', permalink: null });
});

test('"Accepted" (no Webhook response module reached) is an uncertain failure, not success', async () => {
  const { fetchFn } = fakeMake(() => new Response('Accepted', { status: 200 }));
  await assert.rejects(publishViaMake({ fetchFn, webhookUrl: HOOK, tellId: 7, imageUrls: urls }),
    (e) => e instanceof MakeError && /可能已經發出/.test(e.message));
});

test('a reply without mediaId is an uncertain failure', async () => {
  const { fetchFn } = fakeMake(() => json({ ok: true }));
  await assert.rejects(publishViaMake({ fetchFn, webhookUrl: HOOK, tellId: 7, imageUrls: urls }),
    (e) => e instanceof MakeError && /可能已經發出/.test(e.message));
});

test('an error status from Make is reported with its text', async () => {
  const { fetchFn } = fakeMake(() => new Response('Scenario failed: Invalid image', { status: 500 }));
  await assert.rejects(publishViaMake({ fetchFn, webhookUrl: HOOK, tellId: 7, imageUrls: urls }),
    (e) => e instanceof MakeError && /500/.test(e.message) && /Invalid image/.test(e.message));
});

test('a slow scenario times out as an uncertain failure', async () => {
  const fetchFn = (url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  });
  await assert.rejects(publishViaMake({ fetchFn, webhookUrl: HOOK, tellId: 7, imageUrls: urls, timeoutMs: 20 }),
    (e) => e instanceof MakeError && /逾時/.test(e.message) && /可能已經發出/.test(e.message));
});

test('the webhook URL (a publishing credential) never appears in error text', async () => {
  const fetchFn = async () => { throw new TypeError(`fetch failed for ${HOOK}`); };
  await assert.rejects(publishViaMake({ fetchFn, webhookUrl: HOOK, tellId: 7, imageUrls: urls }),
    (e) => e instanceof MakeError && !e.message.includes('secret-abc123'));
  const { fetchFn: echo } = fakeMake(() => new Response(`bad hook ${HOOK}`, { status: 410 }));
  await assert.rejects(publishViaMake({ fetchFn: echo, webhookUrl: HOOK, tellId: 7, imageUrls: urls }),
    (e) => !e.message.includes('secret-abc123'));
});

test('rejects 0 or more than 10 images before calling Make', async () => {
  const { fetchFn, calls } = fakeMake(() => json({ ok: true, mediaId: 'm1' }));
  await assert.rejects(publishViaMake({ fetchFn, webhookUrl: HOOK, tellId: 7, imageUrls: [] }), MakeError);
  await assert.rejects(publishViaMake({ fetchFn, webhookUrl: HOOK, tellId: 7, imageUrls: Array(11).fill(urls[0]) }), MakeError);
  assert.equal(calls.length, 0);
});
