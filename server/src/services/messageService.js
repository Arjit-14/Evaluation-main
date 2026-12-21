const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { otherParticipant } = require('../utils/chatAccess');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };

/**
 * Saves a message and delivers it live.
 *  - `id`: the id the sender's app made up, so the sender, the database and the receiver all use the same one (and a retry
 *    of the same message can't be saved twice)
 *  - the sender's other open apps get `messageSent` (the sending app uses it to show the first tick),
 *    the receiver's apps get `newMessageReceived`
 */
const createMessage = async ({ chat, senderId, id, content = '', attachments = [] }) => {
	const _id = id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : new mongoose.Types.ObjectId();

	let message = await Message.findById(_id);
	if (message) {
		// A retry of a message that was already saved: nothing new to store, tell the sender again
		if (String(message.sender) !== String(senderId)) throw new Error('Message id already used');
	} else {
		message = await Message.create({ _id, chat: chat._id, sender: senderId, content, attachments });
		await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: message.createdAt } });
	}

	const dto = toMessageDto(message);
	const receiverId = otherParticipant(chat, senderId);
	emitToUser(senderId, 'messageSent', dto);
	emitToUser(receiverId, 'newMessageReceived', dto);
	return { message, dto };
};

/** Moves messages forward to `status` (never backwards) and tells their senders. Returns the ids that changed. */
const advanceStatus = async ({ chatId, receiverId, messageIds, status }) => {
	const filter = {
		chat: chatId,
		sender: { $ne: receiverId },
		status: { $in: Object.keys(STATUS_RANK).filter((s) => STATUS_RANK[s] < STATUS_RANK[status]) },
	};
	if (messageIds) filter._id = { $in: messageIds.filter((id) => mongoose.isValidObjectId(id)) };

	const rows = await Message.find(filter, { _id: 1, sender: 1 }).lean();
	if (!rows.length) return [];
	await Message.updateMany({ _id: { $in: rows.map((r) => r._id) } }, { $set: { status } });

	const bySender = new Map();
	for (const row of rows) {
		const key = String(row.sender);
		bySender.set(key, [...(bySender.get(key) || []), String(row._id)]);
	}
	for (const [senderId, ids] of bySender) {
		emitToUser(senderId, 'messages_status', { chatId: String(chatId), messageIds: ids, status });
	}
	return rows.map((r) => String(r._id));
};

/**
 * Adds, changes, or removes a user's single reaction on a message in `chat`, then broadcasts `message_reaction`
 * to both participants (so multi-device sessions and the partner stay in sync).
 */
const toggleReaction = async ({ chat, messageId, userId, emoji }) => {
	if (!mongoose.isValidObjectId(messageId)) throw new Error('Invalid message id');
	const trimmed = String(emoji ?? '').trim();
	if (trimmed.length > 16) throw new Error('Invalid reaction');

	const message = await Message.findOne({ _id: messageId, chat: chat._id });
	if (!message) throw new Error('Message not found');

	const uid = String(userId);
	const existingIdx = message.reactions.findIndex((r) => String(r.user) === uid);
	if (existingIdx >= 0) {
		if (!trimmed || message.reactions[existingIdx].emoji === trimmed) {
			message.reactions.splice(existingIdx, 1);
		} else {
			message.reactions[existingIdx].emoji = trimmed;
		}
	} else if (trimmed) {
		message.reactions.push({ user: userId, emoji: trimmed });
	}

	await message.save();
	const reactions = message.reactions.map((r) => ({ user: String(r.user), emoji: r.emoji }));
	const payload = { chatId: String(chat._id), messageId: String(message._id), reactions };
	emitToUser(uid, 'message_reaction', payload);
	const partnerId = otherParticipant(chat, uid);
	if (partnerId) emitToUser(partnerId, 'message_reaction', payload);
	return reactions;
};

const EDIT_WINDOW_MS = 15 * 60 * 1000;
const MAX_EDIT_LENGTH = 4000;

/**
 * Lets the original sender edit a text message within 15 minutes and broadcasts `message_edited`
 * to both the sender's devices and the other participant.
 */
const editMessage = async ({ chat, messageId, senderId, content }) => {
	if (!mongoose.isValidObjectId(messageId)) throw new Error('Invalid message id');
	const trimmed = String(content ?? '').trim();
	if (!trimmed) throw new Error('Message is empty');
	if (trimmed.length > MAX_EDIT_LENGTH) throw new Error(`Message is too long (max ${MAX_EDIT_LENGTH} characters)`);

	const message = await Message.findOne({ _id: messageId, chat: chat._id });
	if (!message) throw new Error('Message not found');
	if (String(message.sender) !== String(senderId)) throw new Error('You can only edit your own messages');
	if (!message.content) throw new Error('Only text messages can be edited');
	if (Date.now() - new Date(message.createdAt).getTime() > EDIT_WINDOW_MS) {
		throw new Error('Messages can only be edited within 15 minutes');
	}

	message.content = trimmed;
	message.editedAt = new Date();
	await message.save();

	const dto = toMessageDto(message);
	const payload = {
		chatId: String(chat._id),
		messageId: dto._id,
		content: dto.content,
		editedAt: message.editedAt.toISOString(),
	};
	emitToUser(senderId, 'message_edited', payload);
	const partnerId = otherParticipant(chat, senderId);
	if (partnerId) emitToUser(partnerId, 'message_edited', payload);
	return dto;
};

module.exports = { createMessage, advanceStatus, toggleReaction, editMessage, isOnline };
