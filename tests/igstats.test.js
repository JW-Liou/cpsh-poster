import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graphViaMake, statsPath, normalizeIgStats } from '../supabase/functions/_shared/igstats.js';

const HOOK = 'https://hook.eu1.make.com/secret-xyz789';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function fake(respond) {
  const calls = [];
  return {
    calls,
    fetchFn: async (url, init = {}) => { calls.push({ url, ...init, body: JSON.parse(init.body) }); return respond(); },
  };
}

test('graphViaMake asks the scenario for one Graph path and returns its JSON', async () => {
  const { fetchFn, calls } = fake(() => json({ id: '1', followers_count: 5 }));
  const body = await graphViaMake({ fetchFn, webhookUrl: HOOK, path: 'me/accounts?fields=id' });
  assert.deepEqual(body, { id: '1', followers_count: 5 });
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body, { action: 'graph', path: 'me/accounts?fields=id' });
  assert.ok(calls[0].signal);
});

test('graphViaMake: a reply that is not JSON means the stats route is missing', async () => {
  const { fetchFn } = fake(() => new Response('Accepted', { status: 200 }));
  await assert.rejects(graphViaMake({ fetchFn, webhookUrl: HOOK, path: 'x' }), /統計路線/);
});

test('graphViaMake reports a Graph error message', async () => {
  const { fetchFn } = fake(() => json({ error: { message: '(#100) bad metric' } }));
  await assert.rejects(graphViaMake({ fetchFn, webhookUrl: HOOK, path: 'x' }), /bad metric/);
});

test('graphViaMake never puts the webhook URL in an error', async () => {
  const { fetchFn } = fake(() => new Response(`boom at ${HOOK}`, { status: 500 }));
  await assert.rejects(graphViaMake({ fetchFn, webhookUrl: HOOK, path: 'x' }), (e) => {
    assert.ok(!e.message.includes('secret-xyz789'), e.message);
    return true;
  });
});

test('statsPath asks for the account, recent posts and 30 days of daily insights', () => {
  const p = statsPath(Date.parse('2026-12-16T04:00:00Z'));
  assert.match(p, /^me\/accounts\?fields=instagram_business_account\{/);
  for (const f of ['username', 'followers_count', 'follows_count', 'media_count', 'like_count', 'comments_count', 'follower_count', 'reach']) {
    assert.ok(p.includes(f), `asks for ${f}`);
  }
  const since = Number(p.match(/since\((\d+)\)/)[1]);
  const until = Number(p.match(/until\((\d+)\)/)[1]);
  assert.equal(until - since, 30 * 86400);
});

const ACCOUNTS = {
  data: [
    { id: 'page1' }, // a page without an IG account
    {
      id: 'page2',
      instagram_business_account: {
        id: '178', username: 'cpsh_1992_', followers_count: 1234, follows_count: 5, media_count: 98,
        media: { data: [
          { id: 'm2', timestamp: '2026-12-16T05:00:00+0000', like_count: 10, comments_count: 2, permalink: 'https://www.instagram.com/p/b/' },
          { id: 'm1', timestamp: '2026-12-15T05:00:00+0000', like_count: 40, comments_count: 7, permalink: 'https://www.instagram.com/p/a/' },
        ] },
        insights: { data: [
          { name: 'follower_count', period: 'day', values: [
            { value: 3, end_time: '2026-12-15T08:00:00+0000' },
            { value: 6, end_time: '2026-12-16T08:00:00+0000' },
          ] },
          { name: 'reach', period: 'day', values: [{ value: 900, end_time: '2026-12-16T08:00:00+0000' }] },
        ] },
      },
    },
  ],
};

test('normalizeIgStats picks the IG account and flattens counts, posts and daily insights', () => {
  const s = normalizeIgStats(ACCOUNTS);
  assert.equal(s.username, 'cpsh_1992_');
  assert.equal(s.followers, 1234);
  assert.equal(s.follows, 5);
  assert.equal(s.mediaCount, 98);
  assert.deepEqual(s.media[1], { id: 'm1', timestamp: '2026-12-15T05:00:00+0000', likes: 40, comments: 7, permalink: 'https://www.instagram.com/p/a/' });
  // A daily value ending at 08:00 UTC on the 16th is the 15th's (Pacific day).
  assert.deepEqual(s.daily.follower_count, [{ day: '2026-12-14', value: 3 }, { day: '2026-12-15', value: 6 }]);
  assert.deepEqual(s.daily.reach, [{ day: '2026-12-15', value: 900 }]);
});

test('normalizeIgStats: missing insights or posts give empty lists, no account is an error', () => {
  const bare = { data: [{ instagram_business_account: { id: '1', username: 'u', followers_count: 1 } }] };
  const s = normalizeIgStats(bare);
  assert.deepEqual(s.media, []);
  assert.deepEqual(s.daily, {});
  assert.throws(() => normalizeIgStats({ data: [{ id: 'p' }] }), /IG 商業帳號/);
});
