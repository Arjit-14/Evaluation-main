import test from 'node:test';
import assert from 'node:assert/strict';
import { EMOJI_CATEGORIES, insertAtCursor } from '../src/utils/emoji.ts';

test('EMOJI_CATEGORIES provides multiple non-empty categories', () => {
	assert.ok(EMOJI_CATEGORIES.length >= 4);
	for (const cat of EMOJI_CATEGORIES) {
		assert.ok(cat.id && cat.label && cat.icon);
		assert.ok(cat.emojis.length > 0);
	}
});

test('insertAtCursor inserts at start, middle, and end with accurate UTF-16 caret offset', () => {
	// Start
	assert.deepEqual(insertAtCursor('hello', '👋', 0, 0), { value: '👋hello', cursor: 2 });
	// Middle
	assert.deepEqual(insertAtCursor('hello world', '😊', 5, 5), { value: 'hello😊 world', cursor: 7 });
	// End (null/undefined selection falls back to end)
	assert.deepEqual(insertAtCursor('hi', '🔥', null, null), { value: 'hi🔥', cursor: 4 });
	assert.deepEqual(insertAtCursor('hi', '❤️'), { value: 'hi❤️', cursor: 4 });
});

test('insertAtCursor replaces a highlighted selection range cleanly', () => {
	assert.deepEqual(insertAtCursor('hello world', '🎉', 6, 11), { value: 'hello 🎉', cursor: 8 });
});
