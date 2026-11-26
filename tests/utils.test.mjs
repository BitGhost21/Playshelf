// Unit tests for the pure helpers in src/js/utils.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDuration, escapeAttr } from '../src/js/utils.js';

test('formatDuration uses m:ss under an hour and h:mm:ss above', () => {
  assert.equal(formatDuration(0), '0:00');
  assert.equal(formatDuration(42), '0:42');
  assert.equal(formatDuration(110), '1:50');
  assert.equal(formatDuration(3600), '1:00:00');
  assert.equal(formatDuration(5948), '1:39:08');
});

test('formatDuration tolerates missing or odd values', () => {
  assert.equal(formatDuration(undefined), '0:00');
  assert.equal(formatDuration(-5), '0:00');
  assert.equal(formatDuration(59.9), '0:59');
});

test('escapeAttr neutralises quotes and tags in file names', () => {
  assert.equal(escapeAttr(`a"b'<c>&`), 'a&quot;b&#39;&lt;c&gt;&amp;');
});
