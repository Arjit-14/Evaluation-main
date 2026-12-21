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

test('going offline emits lastSeenAt live and persists it on GET /chats', async () => {
	const [eva, fin] = [await t.register('Eva'), await t.register('Fin')];
	const chatRes = await t.api('POST', '/chats', { token: eva.token, body: { userId: fin.user._id } });
	assert.equal(chatRes.status, 201);

	const eSocket = await t.socketFor(eva.token);
	const fSocket1 = await t.socketFor(fin.token);
	const fSocket2 = await t.socketFor(fin.token);

	// Closing one of two open sockets should NOT mark Fin offline
	let wentOfflineEarly = false;
	const earlyListener = (p) => {
		if (p.userId === fin.user._id && p.online === false) wentOfflineEarly = true;
	};
	eSocket.on('isOnline', earlyListener);
	fSocket1.close();
	await new Promise((r) => setTimeout(r, 150));
	eSocket.off('isOnline', earlyListener);
	assert.equal(wentOfflineEarly, false);

	// Closing the last socket emits online: false with lastSeenAt
	const offlineEvent = new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error('timed out waiting for isOnline offline')), 4000);
		const onEvent = (p) => {
			if (p.userId === fin.user._id && p.online === false) {
				clearTimeout(timer);
				eSocket.off('isOnline', onEvent);
				resolve(p);
			}
		};
		eSocket.on('isOnline', onEvent);
	});
	fSocket2.close();
	const payload = await offlineEvent;
	assert.equal(payload.online, false);
	assert.ok(payload.lastSeenAt && !Number.isNaN(Date.parse(payload.lastSeenAt)));

	// Persists across reload (GET /chats)
	const chats = (await t.api('GET', '/chats', { token: eva.token })).body.chats;
	const finChat = chats.find((c) => c.partner?._id === fin.user._id);
	assert.equal(finChat.partner.online, false);
	assert.equal(finChat.partner.lastSeenAt, payload.lastSeenAt);
});

test('a 500-message chat pages backwards to message 1 with no duplicates and stops when hasMore is false', async () => {
	const Message = require('../src/models/message.model');
	const [p1, p2] = [await t.register('PageOne'), await t.register('PageTwo')];
	const created = await t.api('POST', '/chats', { token: p1.token, body: { userId: p2.user._id } });
	assert.equal(created.status, 201);
	const pagedChatId = created.body.chat._id;

	const base = Date.now() - 600_000;
	const docs = Array.from({ length: 500 }, (_, i) => ({
		chat: pagedChatId,
		sender: i % 2 === 0 ? p1.user._id : p2.user._id,
		content: `msg-${i + 1}`,
		status: 'sent',
		// Include occasional same-millisecond timestamps to verify cursor tie-breaking
		createdAt: new Date(base + Math.floor(i / 2) * 1000),
		updatedAt: new Date(base + Math.floor(i / 2) * 1000),
	}));
	await Message.insertMany(docs);

	const collected = [];
	const seen = new Set();
	let before;
	let pages = 0;

	while (true) {
		const query = before ? `?limit=50&before=${before}` : '?limit=50';
		const res = await t.api('GET', `/messages/${pagedChatId}${query}`, { token: p1.token });
		assert.equal(res.status, 200);
		pages += 1;
		assert.equal(res.body.messages.length, 50);
		for (const m of res.body.messages) {
			assert.equal(seen.has(m._id), false, `duplicate message ${m._id}`);
			seen.add(m._id);
		}
		collected.unshift(...res.body.messages);
		before = res.body.messages[0]._id;
		if (!res.body.hasMore) break;
		assert.ok(pages < 20, 'pagination loop did not terminate');
	}

	assert.equal(pages, 10);
	assert.equal(collected.length, 500);
	assert.equal(collected[0].content, 'msg-1');
	assert.equal(collected[499].content, 'msg-500');
});

test('updating profile (name, about, avatar) broadcasts userUpdated live, persists, and blocks unsafe files', async () => {
	const [u1, u2] = [await t.register('ProfOne'), await t.register('ProfTwo')];
	const chatRes = await t.api('POST', '/chats', { token: u1.token, body: { userId: u2.user._id } });
	assert.equal(chatRes.status, 201);

	const s2 = await t.socketFor(u2.token);
	const updatedEvent = t.waitFor(s2, 'userUpdated');

	// Valid PNG avatar + name + about
	const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const form = new FormData();
	form.append('name', 'ProfOne Renamed');
	form.append('about', 'Shipping A5 live!');
	form.append('avatar', new Blob([pngBytes], { type: 'image/png' }), 'me.png');

	const res = await fetch(`${t.url}/api/users/me`, {
		method: 'PATCH',
		headers: { Authorization: `Bearer ${u1.token}` },
		body: form,
	});
	assert.equal(res.status, 200);
	const body = await res.json();
	assert.equal(body.user.name, 'ProfOne Renamed');
	assert.equal(body.user.about, 'Shipping A5 live!');
	assert.match(body.user.avatarUrl, /^\/uploads\/.+\.png$/);

	// Uploaded avatar is served
	assert.equal((await fetch(`${t.url}${body.user.avatarUrl}`)).status, 200);

	// Partner receives live socket update without reloading
	const live = await updatedEvent;
	assert.equal(live._id, u1.user._id);
	assert.equal(live.name, 'ProfOne Renamed');
	assert.equal(live.about, 'Shipping A5 live!');
	assert.equal(live.avatarUrl, body.user.avatarUrl);

	// Persists on GET /auth/me and partner's GET /chats
	const meRes = await t.api('GET', '/auth/me', { token: u1.token });
	assert.equal(meRes.body.user.avatarUrl, body.user.avatarUrl);
	const chatsRes = await t.api('GET', '/chats', { token: u2.token });
	const u1Chat = chatsRes.body.chats.find((c) => c.partner?._id === u1.user._id);
	assert.equal(u1Chat.partner.name, 'ProfOne Renamed');
	assert.equal(u1Chat.partner.avatarUrl, body.user.avatarUrl);

	// Unsafe SVG upload is refused
	const svgForm = new FormData();
	svgForm.append('avatar', new Blob(['<svg onload="alert(1)"/>'], { type: 'image/svg+xml' }), 'evil.svg');
	const svgRes = await fetch(`${t.url}/api/users/me`, {
		method: 'PATCH',
		headers: { Authorization: `Bearer ${u1.token}` },
		body: svgForm,
	});
	assert.equal(svgRes.status, 400);

	// Empty name is refused
	const emptyName = await t.api('PATCH', '/users/me', { token: u1.token, body: { name: '   ' } });
	assert.equal(emptyName.status, 400);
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

test('editing a message within 15 min broadcasts live, updates chat preview, and enforces sender/window checks', async () => {
	const Message = require('../src/models/message.model');
	const [e1, e2] = [await t.register('EditOne'), await t.register('EditTwo')];
	const chatRes = await t.api('POST', '/chats', { token: e1.token, body: { userId: e2.user._id } });
	assert.equal(chatRes.status, 201);
	const eChatId = chatRes.body.chat._id;

	const [s1, s2] = [await t.socketFor(e1.token), await t.socketFor(e2.token)];

	const received = t.waitFor(s2, 'newMessageReceived');
	await new Promise((res, rej) =>
		s1.emit('newMessage', { chatId: eChatId, message: 'Original typo' }, (ack) => (ack?.ok ? res() : rej(new Error(ack?.error))))
	);
	const msg = await received;

	const emitEdit = (sock, payload) => new Promise((res) => sock.emit('edit_message', payload, res));

	// 1. Non-sender cannot edit
	const byOther = await emitEdit(s2, { chatId: eChatId, messageId: msg._id, content: 'Hacked' });
	assert.equal(byOther.ok, false);

	// 2. Empty edit is refused
	const emptyEdit = await emitEdit(s1, { chatId: eChatId, messageId: msg._id, content: '   ' });
	assert.equal(emptyEdit.ok, false);

	// 3. Sender edits within 15 min -> partner receives message_edited live
	const liveEdit = t.waitFor(s2, 'message_edited');
	const okEdit = await emitEdit(s1, { chatId: eChatId, messageId: msg._id, content: 'Fixed message' });
	assert.equal(okEdit.ok, true);
	const ev = await liveEdit;
	assert.equal(ev.chatId, eChatId);
	assert.equal(ev.messageId, msg._id);
	assert.equal(ev.content, 'Fixed message');
	assert.ok(ev.editedAt && !Number.isNaN(Date.parse(ev.editedAt)));

	// 4. Persists on GET /messages/:chatId and updates lastMessage preview on GET /chats
	const list = (await t.api('GET', `/messages/${eChatId}`, { token: e2.token })).body.messages;
	assert.equal(list[0].content, 'Fixed message');
	assert.ok(list[0].editedAt);
	const chats = (await t.api('GET', '/chats', { token: e2.token })).body.chats;
	const targetChat = chats.find((c) => c._id === eChatId);
	assert.equal(targetChat.lastMessage.content, 'Fixed message');

	// 5. Message older than 15 minutes cannot be edited
	const mongoose = require('mongoose');
	const oldDate = new Date(Date.now() - 16 * 60 * 1000);
	await Message.collection.updateOne({ _id: new mongoose.Types.ObjectId(msg._id) }, { $set: { createdAt: oldDate } });
	const expired = await emitEdit(s1, { chatId: eChatId, messageId: msg._id, content: 'Too late' });
	assert.equal(expired.ok, false);
});
