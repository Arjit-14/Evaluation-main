const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers');

let t, ann, bob, cat, chatId;

before(async () => {
	t = await startTestServer();
	[ann, bob, cat] = [await t.register('Ann'), await t.register('Bob'), await t.register('Cat')];
});
after(() => t.stop());

test('registering twice with the same email is refused; wrong password is refused', async () => {
	const dup = await t.api('POST', '/auth/register', { body: { name: 'Ann', email: 'ann@test.dev', password: 'password123' } });
	assert.equal(dup.status, 409);
	const bad = await t.api('POST', '/auth/login', { body: { email: 'ann@test.dev', password: 'nope-nope-nope' } });
	assert.equal(bad.status, 401);
});

test('routes need a login', async () => {
	assert.equal((await t.api('GET', '/chats')).status, 401);
});

test('opening a chat is idempotent: one chat per pair, whoever opens it', async () => {
	const first = await t.api('POST', '/chats', { token: ann.token, body: { userId: bob.user._id } });
	assert.equal(first.status, 201);
	chatId = first.body.chat._id;
	const again = await t.api('POST', '/chats', { token: bob.token, body: { userId: ann.user._id } });
	assert.equal(again.status, 200);
	assert.equal(again.body.chat._id, chatId);
	assert.equal((await t.api('POST', '/chats', { token: ann.token, body: { userId: ann.user._id } })).status, 400);
});

test('a text message reaches the receiver live, with sent -> delivered -> read ticks for the sender', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const id = '65f000000000000000000001';

	const received = t.waitFor(b, 'newMessageReceived');
	const sent = t.waitFor(a, 'messageSent');
	a.emit('newMessage', { chatId, message: '  hello Bob  ', _id: id });
	const [got, echoed] = await Promise.all([received, sent]);
	assert.equal(got._id, id);
	assert.equal(got.content, 'hello Bob');
	assert.equal(got.sender, ann.user._id);
	assert.equal(echoed._id, id);

	const delivered = t.waitFor(a, 'messages_status');
	b.emit('message_delivered', { chatId, messageIds: [id] });
	assert.deepEqual(await delivered, { chatId, messageIds: [id], status: 'delivered' });

	const read = t.waitFor(a, 'messages_status');
	b.emit('messages_read', { chatId, messageIds: [id] });
	assert.equal((await read).status, 'read');

	// status never goes backwards
	b.emit('message_delivered', { chatId, messageIds: [id] });
	await new Promise((r) => setTimeout(r, 150));
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	assert.equal(body.messages[0].status, 'read');
});

test('sending the same message id twice stores it once', async () => {
	const a = await t.socketFor(ann.token);
	const id = '65f000000000000000000002';
	const ack1 = await new Promise((r) => a.emit('newMessage', { chatId, message: 'twice', _id: id }, r));
	const ack2 = await new Promise((r) => a.emit('newMessage', { chatId, message: 'twice', _id: id }, r));
	assert.equal(ack1.ok && ack2.ok, true);
	const { body } = await t.api('GET', `/messages/${chatId}`, { token: ann.token });
	assert.equal(body.messages.filter((m) => m._id === id).length, 1);
});

test('empty, over-long and outsider messages are refused', async () => {
	const c = await t.socketFor(cat.token);
	const empty = await new Promise((r) => c.emit('newMessage', { chatId, message: '   ' }, r));
	assert.equal(empty.ok, false);
	const outsider = await new Promise((r) => c.emit('newMessage', { chatId, message: 'let me in' }, r));
	assert.equal(outsider.ok, false);
	const long = await new Promise((r) => c.emit('newMessage', { chatId, message: 'x'.repeat(4001) }, r));
	assert.equal(long.ok, false);
});

test('an outsider cannot read a chat or its messages', async () => {
	assert.equal((await t.api('GET', `/chats/${chatId}`, { token: cat.token })).status, 404);
	assert.equal((await t.api('GET', `/messages/${chatId}`, { token: cat.token })).status, 404);
	assert.equal((await t.api('PUT', `/messages/read/${chatId}`, { token: cat.token })).status, 404);
});

test('chat list shows the last message and the unread count; marking read clears it', async () => {
	let list = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(list.length, 1);
	assert.equal(list[0].partner._id, ann.user._id);
	assert.equal(list[0].lastMessage.content, 'twice');
	assert.equal(list[0].unreadCount, 1); // "twice" arrived; "hello Bob" was read
	await t.api('PUT', `/messages/read/${chatId}`, { token: bob.token });
	list = (await t.api('GET', '/chats', { token: bob.token })).body.chats;
	assert.equal(list[0].unreadCount, 0);
});

test('messages come in pages, oldest first, with a "before" cursor', async () => {
	const a = await t.socketFor(ann.token);
	for (let i = 1; i <= 5; i++) await new Promise((r) => a.emit('newMessage', { chatId, message: `m${i}` }, r));
	const page1 = (await t.api('GET', `/messages/${chatId}?limit=3`, { token: ann.token })).body;
	assert.deepEqual(page1.messages.map((m) => m.content), ['m3', 'm4', 'm5']);
	assert.equal(page1.hasMore, true);
	const page2 = (await t.api('GET', `/messages/${chatId}?limit=3&before=${page1.messages[0]._id}`, { token: ann.token })).body;
	assert.deepEqual(page2.messages.map((m) => m.content), ['twice', 'm1', 'm2']);
});

test('typing is passed to the other person only', async () => {
	const [a, b] = [await t.socketFor(ann.token), await t.socketFor(bob.token)];
	const typing = t.waitFor(b, 'typing');
	a.emit('typing', { chatId });
	assert.deepEqual(await typing, { chatId, senderId: ann.user._id });
});

test('attachments: upload, share, and refuse a file a browser could run', async () => {
	const b = await t.socketFor(bob.token);
	const form = new FormData();
	form.append('chatId', chatId);
	form.append('files', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt');
	const received = t.waitFor(b, 'newMessageReceived');
	const res = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: form });
	assert.equal(res.status, 201);
	const msg = await received;
	assert.equal(msg.attachments[0].name, 'notes.txt');
	assert.equal(msg.attachments[0].kind, 'file');
	assert.equal((await fetch(`${t.url}${msg.attachments[0].url}`)).status, 200);

	const evil = new FormData();
	evil.append('chatId', chatId);
	evil.append('files', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'x.html');
	const bad = await fetch(`${t.url}/api/messages/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${ann.token}` }, body: evil });
	assert.equal(bad.status, 400);
});

test('a socket without a valid token is refused', async () => {
	await assert.rejects(t.socketFor('not-a-token'));
});

test('message reactions: add, change, remove, broadcast live, persist, and block outsiders', async () => {
	const [r1, r2, r3] = [await t.register('ReactOne'), await t.register('ReactTwo'), await t.register('ReactOut')];
	const chatRes = await t.api('POST', '/chats', { token: r1.token, body: { userId: r2.user._id } });
	assert.equal(chatRes.status, 201);
	const rChatId = chatRes.body.chat._id;

	const [s1, s2, s3] = [await t.socketFor(r1.token), await t.socketFor(r2.token), await t.socketFor(r3.token)];

	// Send a message to react to
	const received = t.waitFor(s2, 'newMessageReceived');
	await new Promise((res, rej) =>
		s1.emit('newMessage', { chatId: rChatId, message: 'React to me!' }, (ack) => (ack?.ok ? res() : rej(new Error(ack?.error))))
	);
	const msg = await received;

	const emitReact = (sock, payload) => new Promise((res) => sock.emit('react_message', payload, res));

	// 1. User 1 reacts with 👍 -> User 2 receives live event
	const live1 = t.waitFor(s2, 'message_reaction');
	const ack1 = await emitReact(s1, { chatId: rChatId, messageId: msg._id, emoji: '👍' });
	assert.equal(ack1.ok, true);
	const ev1 = await live1;
	assert.equal(ev1.messageId, msg._id);
	assert.deepEqual(ev1.reactions, [{ user: r1.user._id, emoji: '👍' }]);

	// 2. User 1 changes reaction to ❤️ -> replaces (still 1 reaction for User 1)
	const live2 = t.waitFor(s2, 'message_reaction');
	const ack2 = await emitReact(s1, { chatId: rChatId, messageId: msg._id, emoji: '❤️' });
	assert.equal(ack2.ok, true);
	const ev2 = await live2;
	assert.deepEqual(ev2.reactions, [{ user: r1.user._id, emoji: '❤️' }]);

	// 3. User 2 also reacts with ❤️ -> both stored (count 2)
	const live3 = t.waitFor(s1, 'message_reaction');
	const ack3 = await emitReact(s2, { chatId: rChatId, messageId: msg._id, emoji: '❤️' });
	assert.equal(ack3.ok, true);
	const ev3 = await live3;
	assert.equal(ev3.reactions.length, 2);

	// 4. User 1 clicks ❤️ again -> removes User 1's reaction, User 2's stays
	const live4 = t.waitFor(s2, 'message_reaction');
	const ack4 = await emitReact(s1, { chatId: rChatId, messageId: msg._id, emoji: '❤️' });
	assert.equal(ack4.ok, true);
	const ev4 = await live4;
	assert.deepEqual(ev4.reactions, [{ user: r2.user._id, emoji: '❤️' }]);

	// 5. Persists across reload (GET /messages/:chatId)
	const list = (await t.api('GET', `/messages/${rChatId}`, { token: r1.token })).body.messages;
	assert.deepEqual(list[0].reactions, [{ user: r2.user._id, emoji: '❤️' }]);

	// 6. Outsider cannot react
	const bad = await emitReact(s3, { chatId: rChatId, messageId: msg._id, emoji: '😂' });
	assert.equal(bad.ok, false);
});
