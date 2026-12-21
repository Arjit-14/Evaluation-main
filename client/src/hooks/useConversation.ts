import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '~/lib/api';
import { useAuth } from '~/context/AuthContext';
import { useSocket, useSocketEvent } from '~/context/SocketContext';
import type { Message, MessageStatus, Reaction } from '~/types';
import { makeMessageId, mergeMessages } from '~/utils/messages';
import { applyReactionToggle } from '~/utils/reactions';
import { toast } from 'sonner';

const SEND_TIMEOUT_MS = 10_000;

type Pending = { text: string };

/**
 * Everything about one open conversation: its messages, sending (optimistic, with retry), ticks, typing.
 *
 * Sending: the message is shown at once as "sending" with an id made in the browser. The server saves it with the same
 * id and answers with `messageSent` ("sent"). No answer in 10 s -> "failed", and the retry button sends the same id again
 * (the server stores a message id only once, so a retry can never duplicate it).
 */
export const useConversation = (chatId: string) => {
	const { user } = useAuth();
	const { socket } = useSocket();
	const [messages, setMessages] = useState<Message[]>([]);
	const [loading, setLoading] = useState(true);
	const [hasMore, setHasMore] = useState(false);
	const [loadingMore, setLoadingMore] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [partnerTyping, setPartnerTyping] = useState(false);
	const pending = useRef(new Map<string, Pending>());
	const typingTimer = useRef<ReturnType<typeof setTimeout>>();
	const messagesRef = useRef<Message[]>([]);
	messagesRef.current = messages;
	const loadingMoreRef = useRef(false);
	const activeChatIdRef = useRef(chatId);
	activeChatIdRef.current = chatId;
	const me = user?._id ?? '';

	const setStatus = useCallback((id: string, status: MessageStatus, onlyIf?: MessageStatus[]) => {
		setMessages((prev) => prev.map((m) => (m._id === id && (!onlyIf || onlyIf.includes(m.status)) ? { ...m, status } : m)));
	}, []);

	/** Tells the server that I have seen the partner's messages that are not yet "read" */
	const reportRead = useCallback(
		(list: Message[]) => {
			const ids = list.filter((m) => m.sender !== me && m.status !== 'read').map((m) => m._id);
			if (ids.length && socket && document.visibilityState === 'visible') socket.emit('messages_read', { chatId, messageIds: ids });
		},
		[socket, chatId, me]
	);

	// Loads the latest page. On initial load sets hasMore; on reconnect preserves already-loaded older pages.
	const load = useCallback(
		async (isReconnect = false) => {
			const { data } = await api.get(`/messages/${chatId}`);
			if (activeChatIdRef.current !== chatId) return;
			setMessages((prev) =>
				isReconnect
					? mergeMessages(prev, data.messages as Message[])
					: mergeMessages(data.messages as Message[], prev.filter((m) => m.status === 'sending' || m.status === 'failed'))
			);
			if (!isReconnect) setHasMore(Boolean(data.hasMore));
			reportRead(data.messages);
		},
		[chatId, reportRead]
	);

	// Loads the next older page before the oldest persisted message currently in memory.
	const loadMore = useCallback(async (): Promise<boolean> => {
		if (loadingMoreRef.current || !hasMore) return false;
		const oldest = messagesRef.current.find((m) => m.status !== 'sending' && m.status !== 'failed');
		if (!oldest) return false;
		loadingMoreRef.current = true;
		setLoadingMore(true);
		const targetChatId = chatId;
		try {
			const { data } = await api.get(`/messages/${targetChatId}`, { params: { before: oldest._id } });
			if (activeChatIdRef.current !== targetChatId) return false;
			const older = (data.messages || []) as Message[];
			setHasMore(Boolean(data.hasMore));
			if (older.length > 0) {
				setMessages((prev) => mergeMessages(older, prev));
				reportRead(older);
				return true;
			}
			return false;
		} catch (err) {
			if (activeChatIdRef.current === targetChatId) toast.error(errorMessage(err, 'Could not load older messages'));
			return false;
		} finally {
			if (activeChatIdRef.current === targetChatId) {
				loadingMoreRef.current = false;
				setLoadingMore(false);
			}
		}
	}, [chatId, hasMore, reportRead]);

	useEffect(() => {
		let cancelled = false;
		loadingMoreRef.current = false;
		setLoading(true);
		setLoadingMore(false);
		setHasMore(false);
		setError(null);
		setMessages([]);
		setPartnerTyping(false);
		load(false)
			.catch((err) => !cancelled && setError(errorMessage(err, 'Could not load messages')))
			.finally(() => !cancelled && setLoading(false));
		return () => {
			cancelled = true;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [chatId, !!socket]);

	// After a lost connection comes back, fetch what was missed meanwhile
	useEffect(() => {
		if (!socket) return;
		const onReconnect = () => load(true).catch(() => {});
		socket.io.on('reconnect', onReconnect);
		return () => {
			socket.io.off('reconnect', onReconnect);
		};
	}, [socket, load]);

	// coming back to this tab: what arrived meanwhile is now read
	useEffect(() => {
		const onVisible = () => reportRead(messagesRef.current);
		document.addEventListener('visibilitychange', onVisible);
		return () => document.removeEventListener('visibilitychange', onVisible);
	}, [reportRead]);

	useSocketEvent<Message>('messageSent', (msg) => {
		if (msg.chat !== chatId) return;
		pending.current.delete(msg._id);
		setMessages((prev) => mergeMessages(prev, [msg]));
	});

	useSocketEvent<Message>('newMessageReceived', (msg) => {
		if (msg.chat !== chatId) return;
		setMessages((prev) => mergeMessages(prev, [msg]));
		setPartnerTyping(false);
	});

	useSocketEvent<{ chatId: string; messageIds: string[]; status: MessageStatus }>('messages_status', (e) => {
		if (e.chatId !== chatId) return;
		setMessages((prev) => mergeMessages(prev, prev.filter((m) => e.messageIds.includes(m._id)).map((m) => ({ ...m, status: e.status }))));
	});

	useSocketEvent<{ chatId: string; messageId: string; reactions: Reaction[] }>('message_reaction', (e) => {
		if (e.chatId !== chatId) return;
		setMessages((prev) => prev.map((m) => (m._id === e.messageId ? { ...m, reactions: e.reactions } : m)));
	});

	useSocketEvent<{ chatId: string; messageId: string; content: string; editedAt: string }>('message_edited', (e) => {
		if (e.chatId !== chatId) return;
		setMessages((prev) => prev.map((m) => (m._id === e.messageId ? { ...m, content: e.content, editedAt: e.editedAt } : m)));
	});

	useSocketEvent<{ chatId: string; senderId: string }>('typing', (e) => {
		if (e.chatId !== chatId || e.senderId === me) return;
		setPartnerTyping(true);
		clearTimeout(typingTimer.current);
		typingTimer.current = setTimeout(() => setPartnerTyping(false), 6000); // in case "stopTyping" never comes
	});
	useSocketEvent<{ chatId: string }>('stopTyping', (e) => e.chatId === chatId && setPartnerTyping(false));
	useEffect(() => () => clearTimeout(typingTimer.current), []);

	const emitText = useCallback(
		(id: string, text: string) => {
			if (!socket) return setStatus(id, 'failed');
			socket.timeout(SEND_TIMEOUT_MS).emit('newMessage', { chatId, message: text, _id: id }, (err: Error | null, res?: { ok: boolean }) => {
				if (err || !res?.ok) setStatus(id, 'failed', ['sending']);
			});
		},
		[socket, chatId, setStatus]
	);

	// Files and voice notes: a "Sending…" placeholder shows while they upload, then the real message replaces it
	const [uploads, setUploads] = useState<{ id: string; label: string }[]>([]);

	const sendFiles = useCallback(
		async (files: File[] | Blob, type: string) => {
			const list = Array.isArray(files) ? files : [files];
			if (!list.length) return;
			if (Array.isArray(files) && files.length > 5) return toast.info(`You can only send up to 5 ${type} at a time.`);
			const form = new FormData();
			form.append('chatId', chatId);
			if (Array.isArray(files)) files.forEach((f) => form.append('files', f));
			else {
				// A voice note: named after the format the browser recorded, so it plays everywhere
				const mime = (files.type || 'audio/webm').split(';')[0];
				const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : 'webm';
				form.append('files', files, `${type}_${Date.now()}.${ext}`);
			}
			const uploadId = `upload-${Date.now()}-${Math.random().toString(36).slice(2)}`;
			const label = type === 'audio' ? 'voice message' : `${list.length} ${type.toLowerCase().replace(/s$/, '')}${list.length > 1 ? 's' : ''}`;
			setUploads((prev) => [...prev, { id: uploadId, label }]);
			try {
				const { data } = await api.post('/messages/attachments', form, { timeout: 120_000 });
				setMessages((prev) => mergeMessages(prev, [data.message]));
			} catch (err) {
				toast.error(errorMessage(err, `Failed to send ${type}`));
			} finally {
				setUploads((prev) => prev.filter((u) => u.id !== uploadId));
			}
		},
		[chatId]
	);

	const send = useCallback(
		(text: string) => {
			const content = text.trim();
			if (!content) return;
			const id = makeMessageId();
			setMessages((prev) => mergeMessages(prev, [{ _id: id, chat: chatId, sender: me, content, status: 'sending', createdAt: new Date().toISOString() }]));
			pending.current.set(id, { text: content });
			emitText(id, content);
			clearTimeout(typingTimer.current);
			socket?.emit('stopTyping', { chatId });
		},
		[chatId, me, socket, emitText]
	);

	const retry = useCallback(
		(id: string) => {
			const p = pending.current.get(id);
			if (!p) return;
			setStatus(id, 'sending');
			emitText(id, p.text);
		},
		[setStatus, emitText]
	);

	const react = useCallback(
		(messageId: string, emoji: string) => {
			if (!socket || !me) return;
			const target = messagesRef.current.find((m) => m._id === messageId);
			if (!target || target.status === 'sending' || target.status === 'failed') return;
			const previous = target.reactions ?? [];
			const optimistic = applyReactionToggle(previous, me, emoji);
			setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, reactions: optimistic } : m)));
			socket.timeout(SEND_TIMEOUT_MS).emit(
				'react_message',
				{ chatId, messageId, emoji },
				(err: Error | null, res?: { ok: boolean; reactions?: Reaction[]; error?: string }) => {
					if (err || !res?.ok) {
						setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, reactions: previous } : m)));
						toast.error(res?.error || 'Could not update reaction');
					} else if (res.reactions) {
						setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, reactions: res.reactions } : m)));
					}
				}
			);
		},
		[socket, chatId, me]
	);

	const editMessage = useCallback(
		(messageId: string, text: string): Promise<boolean> => {
			const content = text.trim();
			if (!socket || !content) return Promise.resolve(false);
			return new Promise((resolve) => {
				socket.timeout(SEND_TIMEOUT_MS).emit(
					'edit_message',
					{ chatId, messageId, content },
					(err: Error | null, res?: { ok: boolean; message?: Message; error?: string }) => {
						if (err || !res?.ok) {
							toast.error(res?.error || 'Could not edit message');
							resolve(false);
							return;
						}
						if (res.message) {
							setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, content: res.message!.content, editedAt: res.message!.editedAt } : m)));
						}
						resolve(true);
					}
				);
			});
		},
		[socket, chatId]
	);

	// "typing…" for the partner: sent at most every 2.5 s while I type, and "stopTyping" 2 s after the last key
	const lastTypingSent = useRef(0);
	const stopTimer = useRef<ReturnType<typeof setTimeout>>();
	const notifyTyping = useCallback(() => {
		const now = Date.now();
		if (now - lastTypingSent.current > 2500) {
			lastTypingSent.current = now;
			socket?.emit('typing', { chatId });
		}
		clearTimeout(stopTimer.current);
		stopTimer.current = setTimeout(() => {
			lastTypingSent.current = 0;
			socket?.emit('stopTyping', { chatId });
		}, 2000);
	}, [socket, chatId]);
	useEffect(() => () => clearTimeout(stopTimer.current), [chatId]);

	return { messages, uploads, loading, hasMore, loadingMore, loadMore, error, partnerTyping, send, sendFiles, retry, react, editMessage, notifyTyping };
};
