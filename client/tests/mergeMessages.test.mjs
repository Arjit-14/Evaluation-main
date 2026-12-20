import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeMessages } from '../src/utils/messages.ts';

test('mergeMessages prepends older pages without duplicates and keeps oldest-first order', () => {
	const latest = [
		{ _id: '0003', chat: 'c1', sender: 'u1', content: 'third', status: 'read', createdAt: '2026-01-01T00:00:03.000Z' },
		{ _id: '0004', chat: 'c1', sender: 'u2', content: 'fourth', status: 'delivered', createdAt: '2026-01-01T00:00:04.000Z' },
	];
	const older = [
		{ _id: '0001', chat: 'c1', sender: 'u1', content: 'first', status: 'read', createdAt: '2026-01-01T00:00:01.000Z' },
		{ _id: '0002', chat: 'c1', sender: 'u2', content: 'second', status: 'read', createdAt: '2026-01-01T00:00:02.000Z' },
		// Overlapping message with older status must not duplicate or downgrade "read"
		{ _id: '0003', chat: 'c1', sender: 'u1', content: 'third', status: 'sent', createdAt: '2026-01-01T00:00:03.000Z' },
	];

	const merged = mergeMessages(older, latest);
	assert.deepEqual(
		merged.map((m) => m._id),
		['0001', '0002', '0003', '0004']
	);
	assert.equal(merged.find((m) => m._id === '0003')?.status, 'read');
});

test('mergeMessages breaks identical-timestamp ties deterministically by _id', () => {
	const ts = '2026-01-01T00:00:05.000Z';
	const list = mergeMessages(
		[
			{ _id: '000b', chat: 'c1', sender: 'u1', content: 'B', status: 'sent', createdAt: ts },
			{ _id: '000a', chat: 'c1', sender: 'u1', content: 'A', status: 'sent', createdAt: ts },
		],
		[{ _id: '000c', chat: 'c1', sender: 'u1', content: 'C', status: 'sent', createdAt: ts }]
	);
	assert.deepEqual(
		list.map((m) => m._id),
		['000a', '000b', '000c']
	);
});
