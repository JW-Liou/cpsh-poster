import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IMAGE_MIME, imagePath, textToPublish, isStalePublishing, cardActions, isMakeWebhookUrl } from '../site/logic.js';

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
