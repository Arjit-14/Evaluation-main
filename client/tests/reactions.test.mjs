import test from 'node:test';
import assert from 'node:assert/strict';
import { applyReactionToggle, groupReactions } from '../src/utils/reactions.ts';

test('applyReactionToggle adds, changes, and removes one reaction per user', () => {
	// Add
	const r1 = applyReactionToggle([], 'u1', '👍');
	assert.deepEqual(r1, [{ user: 'u1', emoji: '👍' }]);

	// Change own reaction
	const r2 = applyReactionToggle(r1, 'u1', '❤️');
	assert.deepEqual(r2, [{ user: 'u1', emoji: '❤️' }]);

	// Second user adds same reaction
	const r3 = applyReactionToggle(r2, 'u2', '❤️');
	assert.deepEqual(r3, [
		{ user: 'u1', emoji: '❤️' },
		{ user: 'u2', emoji: '❤️' },
	]);

	// First user clicks same reaction again -> removed, second user's stays
	const r4 = applyReactionToggle(r3, 'u1', '❤️');
	assert.deepEqual(r4, [{ user: 'u2', emoji: '❤️' }]);
});

test('groupReactions aggregates counts and marks reactedByMe', () => {
	const grouped = groupReactions(
		[
			{ user: 'u1', emoji: '👍' },
			{ user: 'u2', emoji: '👍' },
			{ user: 'u3', emoji: '😂' },
		],
		'u2'
	);
	assert.deepEqual(grouped, [
		{ emoji: '👍', count: 2, reactedByMe: true },
		{ emoji: '😂', count: 1, reactedByMe: false },
	]);
});
