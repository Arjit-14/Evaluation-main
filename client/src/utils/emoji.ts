export interface EmojiCategory {
	id: string;
	label: string;
	icon: string;
	emojis: readonly string[];
}

export const EMOJI_CATEGORIES: readonly EmojiCategory[] = [
	{
		id: 'smileys',
		label: 'Smileys',
		icon: '😀',
		emojis: ['😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '😊', '😇', '🙂', '😉', '😍', '🥰', '😘', '😋', '😎', '🤩', '🥳', '🤔', '😮', '😢', '😭', '😤'],
	},
	{
		id: 'gestures',
		label: 'Gestures',
		icon: '👋',
		emojis: ['👋', '🤚', '👌', '✌️', '🤞', '🤟', '🤘', '👍', '👎', '👏', '🙌', '🫶', '🤝', '🙏', '💪', '✍️'],
	},
	{
		id: 'hearts',
		label: 'Hearts',
		icon: '❤️',
		emojis: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '💔', '❣️', '💕', '💖', '💘', '💝', '✨', '🔥'],
	},
	{
		id: 'objects',
		label: 'Objects',
		icon: '🎉',
		emojis: ['🎉', '🎊', '🎈', '🎁', '🏆', '🎯', '💡', '📌', '📎', '📅', '⏰', '📱', '💻', '🎧', '📷', '🚀'],
	},
	{
		id: 'nature',
		label: 'Nature',
		icon: '🌿',
		emojis: ['☀️', '🌤️', '🌈', '⭐', '🌙', '⚡', '❄️', '🌸', '🌻', '🌿', '🍀', '🍕', '☕', '🍵', '🎂', '🍩'],
	},
];

/**
 * Inserts `emoji` into `text` at [selectionStart, selectionEnd] (replacing any selected range)
 * and returns the resulting string + new UTF-16 caret position right after the inserted emoji.
 */
export const insertAtCursor = (
	text: string,
	emoji: string,
	selectionStart?: number | null,
	selectionEnd?: number | null
): { value: string; cursor: number } => {
	const start = typeof selectionStart === 'number' && selectionStart >= 0 ? Math.min(selectionStart, text.length) : text.length;
	const end = typeof selectionEnd === 'number' && selectionEnd >= start ? Math.min(selectionEnd, text.length) : start;
	const value = text.slice(0, start) + emoji + text.slice(end);
	return { value, cursor: start + emoji.length };
};
