import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTells, fetchInbox, TellonymError } from '../supabase/functions/_shared/tellonym.js';

const item = { id: 5807258326, tell: 'hi', createdAt: '2022-08-09T21:14:27.000Z' };
const parsed = [{ tellonymId: '5807258326', text: 'hi', receivedAt: '2022-08-09T21:14:27.000Z' }];

function fakeFetch(status, body, contentType = 'application/json') {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return new Response(text, { status, headers: { 'content-type': contentType } });
  };
  fn.calls = calls;
  return fn;
}

test('parseTells reads top-level tells', () => {
  assert.deepEqual(parseTells({ tells: [item] }), parsed);
});

test('parseTells reads the web inbox entities list', () => {
  assert.deepEqual(parseTells({ entities: [item], adExpId: 'x' }), parsed);
});

test('parseTells skips Tellonym welcome/system tells', () => {
  const welcome = { id: 9, tell: 'Welcome!', isWelcomeTell: true };
  const system = { id: 8, tell: 'Hi from Tellonym', isFromTellonym: true };
  assert.deepEqual(parseTells({ entities: [welcome, system, item] }), parsed);
});

test('parseTells reads data.tells', () => {
  assert.deepEqual(parseTells({ data: { tells: [item] } }), parsed);
});

test('parseTells skips empty tells', () => {
  assert.deepEqual(parseTells({ tells: [{ id: 1, tell: '' }, { id: 2, tell: null }] }), []);
});

test('parseTells rejects non-tell shapes with format error', () => {
  assert.throws(() => parseTells('<html>'), (e) => e instanceof TellonymError && e.kind === 'format');
  assert.throws(() => parseTells({ foo: 1 }), (e) => e.kind === 'format');
});

test('fetchInbox maps 401 to auth error', async () => {
  await assert.rejects(fetchInbox(fakeFetch(401, { err: 'x' }), 't'), (e) => e.kind === 'auth');
});

test('fetchInbox maps HTML challenge page to blocked error', async () => {
  await assert.rejects(
    fetchInbox(fakeFetch(200, '<!DOCTYPE html><title>Just a moment...</title>', 'text/html'), 't'),
    (e) => e.kind === 'blocked',
  );
});

test('fetchInbox maps thrown fetch to network error', async () => {
  const boom = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(fetchInbox(boom, 't'), (e) => e.kind === 'network');
});

test('fetchInbox calls the tells endpoint with bearer token', async () => {
  const f = fakeFetch(200, { tells: [item] });
  const result = await fetchInbox(f, 't');
  assert.deepEqual(result, parsed);
  assert.equal(f.calls[0].url, 'https://tellonym.me/api/tells/inbox/web?limit=50');
  assert.equal(f.calls[0].init.headers.authorization, 'Bearer t');
});
