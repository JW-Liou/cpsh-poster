import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statsFromIg, INSIGHT_METRICS } from '../supabase/functions/_shared/igstats.js';

const res = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// Fake Graph API keyed by "path" (no host/query); records host + query of every call.
function fakeGraph(routes) {
  const calls = [];
  const fetchFn = async (url) => {
    const u = new URL(url);
    calls.push({ host: u.host, path: u.pathname, query: Object.fromEntries(u.searchParams) });
    const r = routes[u.pathname];
    if (!r) throw new Error(`unexpected call ${u.pathname}`);
    if (r === 'throw') throw new TypeError(`error sending request for url (${url})`);
    return typeof r === 'function' ? r() : res(r);
  };
  return { fetchFn, calls };
}

const ACCOUNT = { username: 'cpsh_1992_', followers_count: 2812, follows_count: 3, media_count: 6650, id: '178' };
const INSIGHTS = { data: [
  { name: 'reach', period: 'day', total_value: { value: 133475 } },
  { name: 'total_interactions', period: 'day', total_value: { value: 2210 } },
  { name: 'shares', period: 'day', total_value: {} },
] };
const MEDIA = { data: [
  { id: '1792', timestamp: '2026-12-16T13:41:05+0000', like_count: 30, comments_count: 2, permalink: 'https://www.instagram.com/p/x/' },
  { id: '1791', timestamp: '2026-12-15T10:00:00+0000' },
] };
const base = { igUserId: '178', token: 'EAAsys' };

test('statsFromIg reads account, insights and the latest 30 posts straight from IG', async () => {
  const { fetchFn, calls } = fakeGraph({ '/178': ACCOUNT, '/178/insights': INSIGHTS, '/178/media': MEDIA });
  const s = await statsFromIg({ ...base, fetchFn });
  assert.deepEqual(s, {
    username: 'cpsh_1992_', followers: 2812, follows: 3, mediaCount: 6650,
    insights: { reach: 133475, total_interactions: 2210, shares: null },
    media: [
      { id: '1792', timestamp: '2026-12-16T13:41:05+0000', likes: 30, comments: 2, permalink: 'https://www.instagram.com/p/x/' },
      { id: '1791', timestamp: '2026-12-15T10:00:00+0000', likes: 0, comments: 0, permalink: null },
    ],
    insightsError: null,
  });
  assert.deepEqual([...new Set(calls.map((c) => c.host))], ['graph.facebook.com']);
  const q = Object.fromEntries(calls.map((c) => [c.path, c.query]));
  assert.equal(q['/178'].fields, 'username,followers_count,follows_count,media_count');
  assert.equal(q['/178/insights'].metric, INSIGHT_METRICS.join(','));
  assert.equal(q['/178/insights'].period, 'day');
  assert.equal(q['/178/insights'].metric_type, 'total_value');
  assert.equal(q['/178/media'].limit, '30');
  assert.equal(q['/178/media'].fields, 'id,timestamp,like_count,comments_count,permalink');
  assert.equal(q['/178'].access_token, 'EAAsys');
});

test('statsFromIg: when insights are refused, account and posts are still saved and the reason kept', async () => {
  const { fetchFn } = fakeGraph({
    '/178': ACCOUNT,
    '/178/insights': () => res({ error: { message: '(#10) Application does not have permission for this action' } }, 400),
    '/178/media': MEDIA,
  });
  const s = await statsFromIg({ ...base, fetchFn });
  assert.equal(s.followers, 2812);
  assert.equal(s.media.length, 2);
  assert.deepEqual(s.insights, {});
  assert.match(s.insightsError, /permission/);
});

test('statsFromIg: if the account itself cannot be read, the whole refresh fails', async () => {
  const { fetchFn } = fakeGraph({
    '/178': () => res({ error: { message: 'Invalid OAuth access token' } }, 400),
    '/178/insights': INSIGHTS, '/178/media': MEDIA,
  });
  await assert.rejects(statsFromIg({ ...base, fetchFn }), /Invalid OAuth/);
});

test('statsFromIg never puts the token in an error', async () => {
  const { fetchFn } = fakeGraph({ '/178': 'throw', '/178/insights': 'throw', '/178/media': 'throw' });
  await assert.rejects(statsFromIg({ ...base, token: 'EAASECRET9', fetchFn }), (e) => !e.message.includes('EAASECRET9'));
  const partial = fakeGraph({ '/178': ACCOUNT, '/178/insights': 'throw', '/178/media': MEDIA });
  const s = await statsFromIg({ ...base, token: 'EAASECRET9', fetchFn: partial.fetchFn });
  assert.ok(!s.insightsError.includes('EAASECRET9'));
});

test('statsFromIg: a missing count is unknown (null), not zero', async () => {
  const { fetchFn } = fakeGraph({ '/178': { username: 'u' }, '/178/insights': { data: [] }, '/178/media': {} });
  const s = await statsFromIg({ ...base, fetchFn });
  assert.equal(s.followers, null);
  assert.equal(s.mediaCount, null);
  assert.deepEqual(s.media, []);
});
