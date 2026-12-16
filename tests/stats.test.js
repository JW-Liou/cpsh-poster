import { test } from 'node:test';
import assert from 'node:assert/strict';
import { taipeiDay, tellStats, followerSeries } from '../site/stats.js';

// 2026-12-16 12:00 Taipei = 04:00 UTC
const NOW = Date.parse('2026-12-16T04:00:00Z');

test('taipeiDay uses Taipei time (UTC+8), not UTC', () => {
  assert.equal(taipeiDay('2026-12-15T16:30:00Z'), '2026-12-16'); // 00:30 Taipei
  assert.equal(taipeiDay('2026-12-15T15:59:00Z'), '2026-12-15'); // 23:59 Taipei
});

test('counts received, published and skipped for today, 7 and 30 days', () => {
  const rows = [
    { status: 'new', received_at: '2026-12-16T01:00:00Z' },                  // today
    { status: 'published', received_at: '2026-12-14T01:00:00Z', published_at: '2026-12-16T02:00:00Z' },
    { status: 'skipped', received_at: '2026-12-01T01:00:00Z', updated_at: '2026-12-12T01:00:00Z' },
    { status: 'published', received_at: '2026-10-01T01:00:00Z', published_at: '2026-10-02T01:00:00Z' }, // old
  ];
  const s = tellStats(rows, NOW);
  assert.deepEqual(s.today, { received: 1, published: 1, skipped: 0 });
  assert.deepEqual(s.week, { received: 2, published: 1, skipped: 1 });
  assert.deepEqual(s.month, { received: 3, published: 1, skipped: 1 });
  assert.equal(s.pending, 1);
  assert.equal(s.total, 4);
});

test('pending counts new, publishing and failed posts', () => {
  const rows = ['new', 'publishing', 'failed', 'published', 'skipped'].map((status) => ({ status, received_at: '2026-12-16T01:00:00Z' }));
  assert.equal(tellStats(rows, NOW).pending, 3);
});

test('daily series covers the last 14 Taipei days, oldest first, zeros included', () => {
  const rows = [
    { status: 'published', received_at: '2026-12-15T17:00:00Z', published_at: '2026-12-16T03:00:00Z' }, // both 12-16 Taipei
    { status: 'new', received_at: '2026-12-10T01:00:00Z' },
  ];
  const d = tellStats(rows, NOW).daily;
  assert.equal(d.length, 14);
  assert.equal(d[0].day, '2026-12-03');
  assert.deepEqual(d.at(-1), { day: '2026-12-16', received: 1, published: 1 });
  assert.deepEqual(d.find((x) => x.day === '2026-12-10'), { day: '2026-12-10', received: 1, published: 0 });
  assert.deepEqual(d.find((x) => x.day === '2026-12-11'), { day: '2026-12-11', received: 0, published: 0 });
});

test('hours buckets submissions by Taipei hour of day', () => {
  const rows = [
    { status: 'new', received_at: '2026-12-15T14:10:00Z' }, // 22:10 Taipei
    { status: 'new', received_at: '2026-12-14T14:50:00Z' }, // 22:50 Taipei
    { status: 'new', received_at: '2026-12-14T16:00:00Z' }, // 00:00 Taipei
  ];
  const h = tellStats(rows, NOW).hours;
  assert.equal(h.length, 24);
  assert.equal(h[22], 2);
  assert.equal(h[0], 1);
  assert.equal(h.reduce((a, b) => a + b, 0), 3);
});

test('median wait from received to published, ignoring posts without both times', () => {
  const rows = [
    { status: 'published', received_at: '2026-12-15T00:00:00Z', published_at: '2026-12-15T01:00:00Z' }, // 1h
    { status: 'published', received_at: '2026-12-15T00:00:00Z', published_at: '2026-12-15T03:00:00Z' }, // 3h
    { status: 'published', received_at: '2026-12-15T00:00:00Z', published_at: '2026-12-16T00:00:00Z' }, // 24h
    { status: 'published', received_at: null, published_at: '2026-12-15T01:00:00Z' },
  ];
  assert.equal(tellStats(rows, NOW).medianWaitMs, 3 * 3600_000);
  assert.equal(tellStats([], NOW).medianWaitMs, null);
});

test('followerSeries: one point per day from snapshots, gaps left out, oldest first', () => {
  const snaps = [
    { day: '2026-12-16', followers: 120 },
    { day: '2026-12-14', followers: 110 },
    { day: '2026-12-15', followers: null },
  ];
  assert.deepEqual(followerSeries(snaps), [
    { day: '2026-12-14', followers: 110 },
    { day: '2026-12-16', followers: 120 },
  ]);
});
