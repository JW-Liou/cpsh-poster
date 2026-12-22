import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IMAGE_MIME, imagePath, textToPublish, isStalePublishing, cardActions, isMakeWebhookUrl, mergeTells } from '../site/logic.js';

const T0 = Date.parse('2026-12-14T12:00:00Z');
const tell = (over = {}) => ({ id: 7, status: 'new', original_text: '原文', edited_text: null, updated_at: '2026-12-14T12:00:00Z', ...over });

test('images are JPEG (Instagram accepts only JPEG)', () => {
  assert.equal(IMAGE_MIME, 'image/jpeg');
  assert.equal(imagePath(7, 123, 0), '7/123-1.jpg');
});

test('publish uses the open editor text over the saved text', () => {
  assert.equal(textToPublish(tell({ edited_text: '已存' }), '畫面上的字'), '畫面上的字');
  assert.equal(textToPublish(tell({ edited_text: '已存' })), '已存');
  assert.equal(textToPublish(tell()), '原文');
});

test('blank text is never published', () => {
  assert.equal(textToPublish(tell({ edited_text: '   ' })), null);
  assert.equal(textToPublish(tell(), '\n \n'), null);
});

test('publishing older than 5 minutes is stale', () => {
  assert.equal(isStalePublishing(tell({ status: 'publishing' }), T0 + 4 * 60_000), false);
  assert.equal(isStalePublishing(tell({ status: 'publishing' }), T0 + 6 * 60_000), true);
  assert.equal(isStalePublishing(tell({ status: 'new' }), T0 + 60 * 60_000), false);
});

test('a card that is publishing offers no edit/skip and a busy publish button', () => {
  assert.deepEqual(cardActions(tell({ status: 'publishing' }), T0 + 60_000), { edit: false, skip: null, publish: 'busy' });
});

test('a stale publishing card offers retry (with the check-IG hint) but still no skip', () => {
  assert.deepEqual(cardActions(tell({ status: 'publishing' }), T0 + 6 * 60_000), { edit: false, skip: null, publish: 'retry' });
});

test('normal cards', () => {
  assert.deepEqual(cardActions(tell(), T0), { edit: true, skip: 'skip', publish: 'publish' });
  assert.deepEqual(cardActions(tell({ status: 'skipped' }), T0), { edit: true, skip: 'restore', publish: 'publish' });
  assert.deepEqual(cardActions(tell({ status: 'failed' }), T0), { edit: true, skip: 'skip', publish: 'retry' });
  assert.deepEqual(cardActions(tell({ status: 'published' }), T0), { edit: false, skip: null, publish: null });
});

test('Make webhook URL check: accepts hook.<zone>.make.com URLs only', () => {
  assert.equal(isMakeWebhookUrl('https://hook.eu2.make.com/abc123xyz'), true);
  assert.equal(isMakeWebhookUrl('https://hook.us1.make.com/abc123xyz'), true);
  assert.equal(isMakeWebhookUrl('http://hook.eu2.make.com/abc'), false);
  assert.equal(isMakeWebhookUrl('https://evil.example.com/hook.eu2.make.com/abc'), false);
  assert.equal(isMakeWebhookUrl('https://www.make.com/en/scenarios'), false);
  assert.equal(isMakeWebhookUrl('abc'), false);
});

// Editor A− / A+: steps of 4px from the size the preview currently uses, within 24–96px.
import { nextFontSize, FONT_SIZE_MIN, FONT_SIZE_MAX } from '../site/logic.js';
test('A+ / A− step 4px from the size in use (automatic or chosen)', () => {
  assert.equal(nextFontSize(null, 56, +1), 60); // automatic 56 → 60
  assert.equal(nextFontSize(null, 70, -1), 66);
  assert.equal(nextFontSize(48, 48, +1), 52);
  assert.equal(nextFontSize(48, 44, -1), 40); // chosen 48 was shrunk to 44: step from what is shown
});
test('font size stays within 24–96px', () => {
  assert.equal(FONT_SIZE_MIN, 24);
  assert.equal(FONT_SIZE_MAX, 96);
  assert.equal(nextFontSize(96, 96, +1), 96);
  assert.equal(nextFontSize(24, 24, -1), 24);
  assert.equal(nextFontSize(null, 26, -1), 24);
});

// Swipeable preview of a multi-image post: which image is in view.
import { visiblePage } from '../site/logic.js';
test('the image in view is the one the strip is scrolled to (nearest, clamped)', () => {
  assert.equal(visiblePage(0, 300, 5), 0);
  assert.equal(visiblePage(300, 300, 5), 1);
  assert.equal(visiblePage(440, 300, 5), 1); // mid-swipe: nearest
  assert.equal(visiblePage(460, 300, 5), 2);
  assert.equal(visiblePage(5000, 300, 5), 4);
  assert.equal(visiblePage(-20, 300, 5), 0);
  assert.equal(visiblePage(100, 0, 5), 0); // not laid out yet
});

import { cardKey, syncChildren } from '../site/logic.js';
const row = (over = {}) => ({
  id: 7, status: 'new', original_text: 'hi', edited_text: null, font_size: null, error: null,
  published_at: null, ig_permalink: null, updated_at: '2026-12-17T08:00:00Z', ...over,
});
test('a reloaded row that did not change keeps its card', () => {
  assert.equal(cardKey(row()), cardKey({ ...row() }));
});
test('a row that changed gets a new card', () => {
  for (const over of [{ status: 'published' }, { edited_text: 'x' }, { font_size: 48 }, { updated_at: '2026-12-17T09:00:00Z' }, { error: 'boom' }]) {
    assert.notEqual(cardKey(row(over)), cardKey(row()), JSON.stringify(over));
  }
});
test('a publishing card that goes stale gets a new card (its button turns into 重試)', () => {
  const t = row({ status: 'publishing', updated_at: '2026-12-17T08:00:00Z' });
  const at = (min) => Date.parse('2026-12-17T08:00:00Z') + min * 60_000;
  assert.equal(cardKey(t, at(1)), cardKey(t, at(2)));
  assert.notEqual(cardKey(t, at(1)), cardKey(t, at(6)));
});

// A tiny stand-in for a DOM parent that records every move.
function fakeParent(kids) {
  const p = {
    kids: [...kids], ops: [],
    get firstChild() { return p.kids[0] ?? null; },
    insertBefore(n, ref) {
      p.ops.push(['insert', n.name]);
      const i = p.kids.indexOf(n);
      if (i >= 0) p.kids.splice(i, 1);
      const at = ref ? p.kids.indexOf(ref) : p.kids.length;
      p.kids.splice(at, 0, n);
    },
    removeChild(n) { p.ops.push(['remove', n.name]); p.kids.splice(p.kids.indexOf(n), 1); },
  };
  for (const k of kids) Object.defineProperty(k, 'nextSibling', { get: () => p.kids[p.kids.indexOf(k) + 1] ?? null });
  return p;
}
const node = (name) => ({ name });
test('syncChildren leaves cards already in place alone (an open editor keeps focus)', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(node);
  const p = fakeParent([a, b, c]);
  const removed = syncChildren(p, [a, b, c]);
  assert.deepEqual(p.ops, []);
  assert.deepEqual(removed, []);
});
test('syncChildren removes a published card without moving the others', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(node);
  const p = fakeParent([a, b, c]);
  const removed = syncChildren(p, [b, c]);
  assert.deepEqual(p.kids.map((k) => k.name), ['b', 'c']);
  assert.deepEqual(removed.map((k) => k.name), ['a']);
  assert.ok(!p.ops.some(([op, n]) => op === 'insert' && n === 'b'), 'b was not moved');
});
test('syncChildren puts new and changed cards in order', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(node);
  const d = node('d');
  const p = fakeParent([a, b, c]);
  Object.defineProperty(d, 'nextSibling', { get: () => p.kids[p.kids.indexOf(d) + 1] ?? null });
  syncChildren(p, [d, a, c]);
  assert.deepEqual(p.kids.map((k) => k.name), ['d', 'a', 'c']);
});

test('mergeTells: one list, newest first, no row twice, old waiting posts kept', () => {
  const a = { id: 3, received_at: '2026-12-20T00:00:00Z' };
  const b = { id: 2, received_at: '2026-12-19T00:00:00Z' };
  const old = { id: 1, received_at: '2026-01-01T00:00:00Z' };
  const undated = { id: 9, received_at: null };
  assert.deepEqual(mergeTells([a, b], [old, undated, b]).map((t) => t.id), [3, 2, 1, 9]);
});
