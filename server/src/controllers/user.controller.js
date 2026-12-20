const fs = require('fs/promises');
const path = require('path');
const User = require('../models/user.model');
const Chat = require('../models/chat.model');
const asyncHandler = require('../utils/asyncHandler');
const HttpError = require('../utils/httpError');
const { UPLOAD_DIR } = require('../middleware/upload');
const { emitToUser } = require('../socket/realtime');

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const removeUpload = async (filePath) => {
	if (!filePath) return;
	await fs.unlink(filePath).catch(() => {});
};

// People you can start a chat with. GET /api/users?search=ann
const searchUsers = asyncHandler(async (req, res) => {
	const search = String(req.query.search || '').trim().slice(0, 60);
	const filter = { _id: { $ne: req.user._id } };
	if (search) filter.$or = [{ name: { $regex: escapeRegex(search), $options: 'i' } }, { email: search.toLowerCase() }];
	const users = await User.find(filter).sort({ name: 1 }).limit(30);
	res.json({ success: true, users });
});

// PATCH /api/users/me: update my name, about, and/or avatar picture
const updateMe = asyncHandler(async (req, res) => {
	const updates = {};
	try {
		if (req.body?.name !== undefined) {
			const name = String(req.body.name).trim();
			if (!name) throw new HttpError(400, 'Name is required');
			if (name.length > 60) throw new HttpError(400, 'Name is too long (max 60 characters)');
			updates.name = name;
		}
		if (req.body?.about !== undefined) {
			const about = String(req.body.about).trim();
			if (about.length > 140) throw new HttpError(400, 'About is too long (max 140 characters)');
			updates.about = about;
		}
		if (req.file) {
			updates.avatarUrl = `/uploads/${req.file.filename}`;
		}
	} catch (err) {
		if (req.file?.path) await removeUpload(req.file.path);
		throw err;
	}

	const previousAvatarUrl = req.user.avatarUrl;
	const user = Object.keys(updates).length
		? await User.findByIdAndUpdate(req.user._id, { $set: updates }, { new: true, runValidators: true })
		: req.user;

	if (req.file && previousAvatarUrl && previousAvatarUrl.startsWith('/uploads/')) {
		await removeUpload(path.join(UPLOAD_DIR, path.basename(previousAvatarUrl)));
	}

	const payload = { _id: String(user._id), name: user.name, about: user.about, avatarUrl: user.avatarUrl };
	const chats = await Chat.find({ participants: user._id }, { participants: 1 }).lean();
	const recipients = new Set([String(user._id)]);
	for (const c of chats) {
		const other = c.participants.find((p) => String(p) !== String(user._id));
		if (other) recipients.add(String(other));
	}
	recipients.forEach((id) => emitToUser(id, 'userUpdated', payload));

	res.json({ success: true, user });
});

module.exports = { searchUsers, updateMe };
