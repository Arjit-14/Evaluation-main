export const BOTTOM_THRESHOLD_PX = 120;

export const isNearBottom = (
	scrollHeight: number,
	scrollTop: number,
	clientHeight: number,
	threshold = BOTTOM_THRESHOLD_PX
) => scrollHeight - scrollTop - clientHeight < threshold;

export type NewMessageDelta = {
	incomingFromPartner: number;
	hasOwnNew: boolean;
};

/**
 * Inspects `messages` against `seenIds` (recording every id seen).
 * Counts only newly added messages from the partner; own messages never increment the count.
 */
export const countNewIncoming = (
	messages: ReadonlyArray<{ _id: string; sender: string }>,
	seenIds: Set<string>,
	currentUserId?: string
): NewMessageDelta => {
	let incomingFromPartner = 0;
	let hasOwnNew = false;

	for (const msg of messages) {
		if (!msg?._id) continue;
		const id = String(msg._id);
		if (seenIds.has(id)) continue;
		seenIds.add(id);
		if (currentUserId && msg.sender === currentUserId) {
			hasOwnNew = true;
		} else {
			incomingFromPartner += 1;
		}
	}

	return { incomingFromPartner, hasOwnNew };
};
