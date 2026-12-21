export const EDIT_WINDOW_MS = 15 * 60 * 1000;

export interface EditableMessageLike {
	sender: string;
	content?: string;
	status?: string;
	createdAt: string;
}

/** True when the current user owns a persisted text message created within the 15-minute edit window */
export const canEditMessage = (msg: EditableMessageLike, currentUserId?: string, now = Date.now()): boolean => {
	if (!currentUserId || msg.sender !== currentUserId) return false;
	if (msg.status === 'sending' || msg.status === 'failed') return false;
	if (!msg.content?.trim()) return false;
	const createdMs = new Date(msg.createdAt).getTime();
	if (Number.isNaN(createdMs)) return false;
	return now - createdMs <= EDIT_WINDOW_MS;
};
