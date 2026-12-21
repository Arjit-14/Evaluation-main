import { useCallback, useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '~/lib/api';
import { useAuth } from '~/context/AuthContext';
import { useSocket, useSocketEvent } from '~/context/SocketContext';
import type { ChatSummary, Message, MessageStatus } from '~/types';

export const INBOX_KEY = ['chats'];

const byLatest = (a: ChatSummary, b: ChatSummary) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime();
const isVisible = () => document.visibilityState === 'visible';

/**
 * The chat list: every chat with its last message and unread count, kept up to date by the live socket events.
 * It also answers the other side: a message that arrives is reported "delivered" (my app has it), or "read" when
 * its chat is open on screen right now.
 */
export const useChatInbox = (openChatId?: string) => {
	const { user, updateUser } = useAuth();
	const { socket } = useSocket();
	const queryClient = useQueryClient();
	const openRef = useRef(openChatId);
	openRef.current = openChatId;

	const query = useQuery({
		queryKey: INBOX_KEY,
		queryFn: async () => (await api.get('/chats')).data.chats as ChatSummary[],
		enabled: !!user,
		refetchOnWindowFocus: false,
	});

	const update = useCallback(
		(fn: (chats: ChatSummary[]) => ChatSummary[]) => queryClient.setQueryData<ChatSummary[]>(INBOX_KEY, (prev) => fn(prev ?? [])),
		[queryClient]
	);

	/** A chat's unread badge goes away (the chat was opened) */
	const clearUnread = useCallback((chatId: string) => update((chats) => chats.map((c) => (c._id === chatId && c.unreadCount ? { ...c, unreadCount: 0 } : c))), [update]);

	const applyMessage = useCallback(
		(msg: Message, mine: boolean) => {
			const known = (queryClient.getQueryData<ChatSummary[]>(INBOX_KEY) ?? []).some((c) => c._id === msg.chat);
			if (!known) {
				// someone started a new chat with me
				queryClient.invalidateQueries({ queryKey: INBOX_KEY });
				return;
			}
			const looking = openRef.current === msg.chat && isVisible();
			update((chats) =>
				chats
					.map((c) =>
						c._id !== msg.chat
							? c
							: {
									...c,
									lastActivityAt: msg.createdAt,
									lastMessage: { _id: msg._id, content: msg.content, hasAttachments: !!msg.attachments?.length, senderId: msg.sender, status: msg.status, createdAt: msg.createdAt },
									unreadCount: mine || looking ? c.unreadCount : (c.unreadCount || 0) + 1,
								}
					)
					.sort(byLatest)
			);
		},
		[queryClient, update]
	);

	useSocketEvent<Message>('messageSent', (msg) => applyMessage(msg, true));

	useSocketEvent<Message>('newMessageReceived', (msg) => {
		applyMessage(msg, false);
		const looking = openRef.current === msg.chat && isVisible();
		socket?.emit(looking ? 'messages_read' : 'message_delivered', { chatId: msg.chat, messageIds: [msg._id] });
	});

	// ticks of my last message in a chat changed
	useSocketEvent<{ chatId: string; messageIds: string[]; status: MessageStatus }>('messages_status', ({ chatId, messageIds, status }) =>
		update((chats) =>
			chats.map((c) => (c._id === chatId && c.lastMessage?._id && messageIds.includes(c.lastMessage._id) ? { ...c, lastMessage: { ...c.lastMessage, status } } : c))
		)
	);

	// keep partner online status and lastSeenAt fresh in cache
	useSocketEvent<{ userId: string; online: boolean; lastSeenAt?: string }>('isOnline', ({ userId, online, lastSeenAt }) =>
		update((chats) =>
			chats.map((c) =>
				c.partner?._id !== userId
					? c
					: { ...c, partner: { ...c.partner, online, lastSeenAt: !online && lastSeenAt ? lastSeenAt : c.partner.lastSeenAt } }
			)
		)
	);

	// profile changes (name, about, avatar) stay in sync live in the chat list, header, and own devices
	useSocketEvent<{ _id: string; name: string; about?: string; avatarUrl?: string }>('userUpdated', (updated) => {
		if (user && updated._id === user._id) {
			updateUser({ ...user, name: updated.name, about: updated.about ?? user.about, avatarUrl: updated.avatarUrl ?? user.avatarUrl });
		}
		const patchPartner = (c: ChatSummary): ChatSummary =>
			c.partner?._id !== updated._id
				? c
				: { ...c, partner: { ...c.partner, name: updated.name, about: updated.about ?? c.partner.about, avatarUrl: updated.avatarUrl ?? c.partner.avatarUrl } };
		update((chats) => chats.map(patchPartner));
		queryClient.setQueriesData<ChatSummary>({ queryKey: ['chat'] }, (prev) => (prev ? patchPartner(prev) : prev));
	});

	// last message in a chat was edited: keep sidebar preview in sync without reload
	useSocketEvent<{ chatId: string; messageId: string; content: string }>('message_edited', ({ chatId, messageId, content }) =>
		update((chats) =>
			chats.map((c) => (c._id === chatId && c.lastMessage?._id === messageId ? { ...c, lastMessage: { ...c.lastMessage, content } } : c))
		)
	);
	// the chat on screen has no unread messages
	useEffect(() => {
		if (openChatId) clearUnread(openChatId);
	}, [openChatId, query.data, clearUnread]);

	return { chats: query.data ?? [], loading: query.isLoading, error: query.error, clearUnread };
};
