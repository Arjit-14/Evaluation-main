import test from 'node:test';
import assert from 'node:assert/strict';
import { canEditMessage, EDIT_WINDOW_MS } from '../src/utils/editMessage.ts';

test('canEditMessage allows own persisted text messages within 15 minutes', () => {
	const now = Date.parse('2026-12-21T10:30:00.000Z');
	const recent = new Date(now - 5 * 60 * 1000).toISOString();
	assert.equal(canEditMessage({ sender: 'u1', content: 'hello', status: 'sent', createdAt: recent }, 'u1', now), true);

	// Exactly at 15-minute boundary -> still allowed
	const boundary = new Date(now - EDIT_WINDOW_MS).toISOString();
	assert.equal(canEditMessage({ sender: 'u1', content: 'hello', status: 'read', createdAt: boundary }, 'u1', now), true);
});

test('canEditMessage rejects partner messages, unsent/empty messages, and messages older than 15 minutes', () => {
	const now = Date.parse('2026-12-21T10:30:00.000Z');
	const recent = new Date(now - 60 * 1000).toISOString();
	const expired = new Date(now - EDIT_WINDOW_MS - 1000).toISOString();

	assert.equal(canEditMessage({ sender: 'u2', content: 'hello', status: 'read', createdAt: recent }, 'u1', now), false);
	assert.equal(canEditMessage({ sender: 'u1', content: 'hello', status: 'sending', createdAt: recent }, 'u1', now), false);
	assert.equal(canEditMessage({ sender: 'u1', content: 'hello', status: 'failed', createdAt: recent }, 'u1', now), false);
	assert.equal(canEditMessage({ sender: 'u1', content: '   ', status: 'sent', createdAt: recent }, 'u1', now), false);
	assert.equal(canEditMessage({ sender: 'u1', content: 'hello', status: 'sent', createdAt: expired }, 'u1', now), false);
});
