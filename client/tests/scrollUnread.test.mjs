import test from 'node:test';
import assert from 'node:assert/strict';
import { BOTTOM_THRESHOLD_PX, countNewIncoming, isNearBottom } from '../src/utils/scrollUnread.ts';

test('isNearBottom checks the 120px threshold accurately', () => {
	assert.equal(BOTTOM_THRESHOLD_PX, 120);
	// Exactly at bottom
	assert.equal(isNearBottom(1000, 500, 500), true);
	// 119px from bottom -> near bottom
	assert.equal(isNearBottom(1000, 381, 500), true);
	// 120px from bottom -> scrolled up
	assert.equal(isNearBottom(1000, 380, 500), false);
	// Far scrolled up
	assert.equal(isNearBottom(2000, 100, 500), false);
});

test('countNewIncoming seeds seenIds on initial load and counts only subsequent partner messages', () => {
	const me = 'user-me';
	const partner = 'user-partner';
	const seen = new Set();

	// Initial load: caller seeds seenIds and ignores initial delta
	const initial = [
		{ _id: 'm1', sender: partner },
		{ _id: 'm2', sender: me },
	];
	countNewIncoming(initial, seen, me);
	assert.equal(seen.size, 2);

	// Status update / re-render with same IDs -> 0 new
	const afterStatusUpdate = countNewIncoming([...initial], seen, me);
	assert.deepEqual(afterStatusUpdate, { incomingFromPartner: 0, hasOwnNew: false });

	// Partner sends 1 new message while scrolled up
	const afterOne = countNewIncoming([...initial, { _id: 'm3', sender: partner }], seen, me);
	assert.deepEqual(afterOne, { incomingFromPartner: 1, hasOwnNew: false });

	// Partner sends 2 more messages (e.g. burst or reconnect)
	const afterBurst = countNewIncoming(
		[
			...initial,
			{ _id: 'm3', sender: partner },
			{ _id: 'm4', sender: partner },
			{ _id: 'm5', sender: partner },
		],
		seen,
		me
	);
	assert.deepEqual(afterBurst, { incomingFromPartner: 2, hasOwnNew: false });
});

test('countNewIncoming never counts own messages and signals hasOwnNew', () => {
	const me = 'user-me';
	const partner = 'user-partner';
	const seen = new Set(['m1']);

	// Own message arrives -> hasOwnNew is true, incomingFromPartner is 0
	const ownOnly = countNewIncoming(
		[
			{ _id: 'm1', sender: partner },
			{ _id: 'm2', sender: me },
		],
		seen,
		me
	);
	assert.deepEqual(ownOnly, { incomingFromPartner: 0, hasOwnNew: true });

	// Duplicate/optimistic replacement of own message -> no-op
	const ownDup = countNewIncoming(
		[
			{ _id: 'm1', sender: partner },
			{ _id: 'm2', sender: me },
		],
		seen,
		me
	);
	assert.deepEqual(ownDup, { incomingFromPartner: 0, hasOwnNew: false });
});
