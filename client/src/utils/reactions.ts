export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

export interface ReactionItem {
	user: string;
	emoji: string;
}

export interface GroupedReaction {
	emoji: string;
	count: number;
	reactedByMe: boolean;
}

/**
 * Pure mirror of the server's 1-reaction-per-user rule:
 * - Same emoji (or empty): removes the user's reaction
 * - Different emoji: replaces the user's reaction
 * - None yet: adds the user's reaction
 */
export const applyReactionToggle = (reactions: ReadonlyArray<ReactionItem> | undefined, userId: string, emoji: string): ReactionItem[] => {
	const list = reactions ? reactions.map((r) => ({ ...r })) : [];
	const trimmed = emoji.trim();
	const idx = list.findIndex((r) => r.user === userId);
	if (idx >= 0) {
		if (!trimmed || list[idx].emoji === trimmed) {
			list.splice(idx, 1);
		} else {
			list[idx] = { user: userId, emoji: trimmed };
		}
	} else if (trimmed) {
		list.push({ user: userId, emoji: trimmed });
	}
	return list;
};

/** Groups individual user reactions by emoji in first-seen order with counts and `reactedByMe` */
export const groupReactions = (reactions: ReadonlyArray<ReactionItem> | undefined, currentUserId?: string): GroupedReaction[] => {
	if (!reactions?.length) return [];
	const byEmoji = new Map<string, GroupedReaction>();
	for (const r of reactions) {
		if (!r?.emoji) continue;
		const existing = byEmoji.get(r.emoji);
		const mine = !!currentUserId && r.user === currentUserId;
		if (existing) {
			existing.count += 1;
			if (mine) existing.reactedByMe = true;
		} else {
			byEmoji.set(r.emoji, { emoji: r.emoji, count: 1, reactedByMe: mine });
		}
	}
	return [...byEmoji.values()];
};
