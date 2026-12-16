import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statsViaMake, normalizeIgStats } from '../supabase/functions/_shared/igstats.js';

const HOOK = 'https://hook.eu1.make.com/secret-xyz789';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function fake(respond) {
  const calls = [];
  return {
    calls,
    fetchFn: async (url, init = {}) => { calls.push({ url, ...init, body: JSON.parse(init.body) }); return respond(); },
  };
}

test('statsViaMake asks the scenario for stats and returns its JSON', async () => {
  const { fetchFn, calls } = fake(() => json({ insights: {}, account: {}, posts: [] }));
  const body = await statsViaMake({ fetchFn, webhookUrl: HOOK });
  assert.deepEqual(body, { insights: {}, account: {}, posts: [] });
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body, { action: 'stats' });
  assert.ok(calls[0].signal);
});

test('statsViaMake: a reply that is not JSON means the stats route is missing', async () => {
  const { fetchFn } = fake(() => new Response('Accepted', { status: 200 }));
  await assert.rejects(statsViaMake({ fetchFn, webhookUrl: HOOK }), /統計路線/);
});

test('statsViaMake reports an error the scenario sends back', async () => {
  const { fetchFn } = fake(() => json({ error: { message: '(#100) bad metric' } }));
  await assert.rejects(statsViaMake({ fetchFn, webhookUrl: HOOK }), /bad metric/);
});

test('statsViaMake never puts the webhook URL in an error', async () => {
  const { fetchFn } = fake(() => new Response(`boom at ${HOOK}`, { status: 500 }));
  await assert.rejects(statsViaMake({ fetchFn, webhookUrl: HOOK }), (e) => {
    assert.ok(!e.message.includes('secret-xyz789'), e.message);
    return true;
  });
});

// What the scenario's Webhook response builds from its text aggregators: every value is a string.
const REPLY = {
  insights: { reach: '133475', total_interactions: '2210', accounts_engaged: '1500', likes: '1800', comments: '120', saves: '40', shares: '250', follows_and_unfollows: '' },
  account: { followers: '2811', follows: '3', media: '6607', username: 'cpsh_1992_' },
  posts: [
    { id: '1792', t: '2026-12-16T13:41:05.000Z', likes: '30', comments: '2', url: 'https://www.instagram.com/p/DhAu8BaiF2l/' },
    { id: '1791', t: '2026-12-15T10:00:00.000Z', likes: '', comments: '0', url: '' },
  ],
};

test('normalizeIgStats turns the scenario reply into numbers', () => {
  const s = normalizeIgStats(REPLY);
  assert.equal(s.username, 'cpsh_1992_');
  assert.equal(s.followers, 2811);
  assert.equal(s.follows, 3);
  assert.equal(s.mediaCount, 6607);
  assert.deepEqual(s.insights, {
    reach: 133475, total_interactions: 2210, accounts_engaged: 1500, likes: 1800, comments: 120, saves: 40, shares: 250, follows_and_unfollows: null,
  });
  assert.deepEqual(s.media[0], { id: '1792', timestamp: '2026-12-16T13:41:05.000Z', likes: 30, comments: 2, permalink: 'https://www.instagram.com/p/DhAu8BaiF2l/' });
  assert.deepEqual(s.media[1], { id: '1791', timestamp: '2026-12-15T10:00:00.000Z', likes: 0, comments: 0, permalink: null });
});

test('normalizeIgStats: an empty value is unknown, not zero', () => {
  const s = normalizeIgStats({ insights: { reach: '' }, account: { followers: '', username: 'u' }, posts: [] });
  assert.equal(s.followers, null);
  assert.equal(s.insights.reach, null);
});

test('normalizeIgStats: a reply without the account part is an error', () => {
  assert.throws(() => normalizeIgStats({ insights: {}, posts: [] }), /IG 帳號/);
  assert.throws(() => normalizeIgStats(null), /IG 帳號/);
});

test('normalizeIgStats: missing insights or posts give empty results', () => {
  const s = normalizeIgStats({ account: { followers: '5', username: 'u' } });
  assert.deepEqual(s.insights, {});
  assert.deepEqual(s.media, []);
});
