import { Check, CheckCheck, ChevronDown, Clock, LoaderCircle, Pencil, SmilePlus, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MdArrowBack, MdAttachFile, MdDelete, MdFileCopy, MdImage, MdMic, MdPause, MdSend, MdVideocam } from 'react-icons/md';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { Skeleton } from '~/components/ui/skeleton';
import { ChatComposer, composerActionClass, composerIconClass } from '~/components/chat-composer';
import { EmojiPickerButton } from '~/components/EmojiPickerButton';
import LinkifiedText from '~/components/LinkifiedText';
import RenderAttachment from '~/components/RenderAttachment';
import { useAuth } from '~/context/AuthContext';
import { useSocket } from '~/context/SocketContext';
import { useConversation } from '~/hooks/useConversation';
import { fileUrl } from '~/lib/api';
import type { ChatSummary, Message } from '~/types';
import { canEditMessage } from '~/utils/editMessage';
import { fileFormat } from '~/utils/files';
import { formatClock, formatLastSeen } from '~/utils/format';
import { countNewIncoming, isNearBottom } from '~/utils/scrollUnread';
import { insertAtCursor } from '~/utils/emoji';
import { groupReactions, QUICK_REACTIONS } from '~/utils/reactions';

const MAX_STAGED = 5;
const personPic = '/assets/person.jpg';

/** One open chat: header, messages, typing bar, and the message box with attachments and voice notes */
export const ConversationView = ({ chat }: { chat: ChatSummary }) => {
	const navigate = useNavigate();
	const { user } = useAuth();
	const { onlineUsers } = useSocket();
	const { messages, uploads, loading, hasMore, loadingMore, loadMore, error, partnerTyping, send, sendFiles, retry, react, editMessage, notifyTyping } = useConversation(chat._id);
	const bottomRef = useRef<HTMLDivElement>(null);
	const stickToBottom = useRef(true);
	const autoScrollingRef = useRef(false);
	const autoScrollTimerRef = useRef<ReturnType<typeof setTimeout>>();
	const seenIdsRef = useRef(new Set<string>());
	const initializedRef = useRef(false);
	const prependAnchorRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
	const prevFirstIdRef = useRef<string | null>(null);
	const lastChatIdRef = useRef(chat._id);
	const prevUploadsCountRef = useRef(0);
	const [isScrolledUp, setIsScrolledUp] = useState(false);
	const [newCount, setNewCount] = useState(0);
	const messageInputRef = useRef<HTMLTextAreaElement>(null);
	const imageRef = useRef<HTMLInputElement>(null);
	const fileRef = useRef<HTMLInputElement>(null);
	const videoRef = useRef<HTMLInputElement>(null);
	const [newMessage, setNewMessage] = useState('');
	const [showPartnerProfile, setShowPartnerProfile] = useState(false);
	const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
	const [reactionMenuFor, setReactionMenuFor] = useState<string | null>(null);
	const [reactionDetailsFor, setReactionDetailsFor] = useState<string | null>(null);
	const [editingMsg, setEditingMsg] = useState<Message | null>(null);
	const [savingEdit, setSavingEdit] = useState(false);
	const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const partner = chat.partner;
	const online = !!partner && (onlineUsers.has(partner._id) || !!partner.online);
	const reactionDetailsMsg = reactionDetailsFor ? messages.find((m) => m._id === reactionDetailsFor) : null;

	useEffect(() => {
		setEditingMsg(null);
		setSavingEdit(false);
	}, [chat._id]);

	useEffect(() => {
		if (reactionDetailsFor && !reactionDetailsMsg?.reactions?.length) setReactionDetailsFor(null);
	}, [reactionDetailsFor, reactionDetailsMsg?.reactions?.length]);

	useEffect(() => () => clearTimeout(autoScrollTimerRef.current), []);

	useEffect(() => {
		if (!reactionMenuFor) return;
		const onPointerDown = (e: PointerEvent) => {
			if (!(e.target as HTMLElement)?.closest?.('[data-reaction-picker]')) setReactionMenuFor(null);
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') setReactionMenuFor(null);
		};
		document.addEventListener('pointerdown', onPointerDown);
		document.addEventListener('keydown', onKeyDown);
		return () => {
			document.removeEventListener('pointerdown', onPointerDown);
			document.removeEventListener('keydown', onKeyDown);
		};
	}, [reactionMenuFor]);

	const cancelLongPress = () => {
		if (longPressTimerRef.current) {
			clearTimeout(longPressTimerRef.current);
			longPressTimerRef.current = null;
		}
	};

	useEffect(() => () => cancelLongPress(), []);

	const triggerLoadMore = () => {
		const el = bottomRef.current;
		if (!el || loading || loadingMore || !hasMore) return;
		prependAnchorRef.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
		loadMore().then((loaded) => {
			if (!loaded) prependAnchorRef.current = null;
		});
	};

	// Follow new messages, unless the reader scrolled up (their own messages always scroll down).
	// When older messages are prepended at the top, keep the reader's exact scroll position with no jump.
	useLayoutEffect(() => {
		const el = bottomRef.current;
		if (lastChatIdRef.current !== chat._id) {
			lastChatIdRef.current = chat._id;
			seenIdsRef.current.clear();
			initializedRef.current = false;
			prependAnchorRef.current = null;
			prevFirstIdRef.current = null;
			stickToBottom.current = true;
			autoScrollingRef.current = false;
			prevUploadsCountRef.current = 0;
			setIsScrolledUp(false);
			setNewCount(0);
			return;
		}
		if (!el || loading) return;
		if (messages.some((m) => m.chat !== chat._id)) return;

		const hasNewUpload = uploads.length > prevUploadsCountRef.current;
		prevUploadsCountRef.current = uploads.length;
		const firstId = messages[0]?._id ?? null;

		if (!initializedRef.current) {
			countNewIncoming(messages, seenIdsRef.current, user?._id);
			initializedRef.current = true;
			prevFirstIdRef.current = firstId;
			stickToBottom.current = true;
			autoScrollingRef.current = false;
			setIsScrolledUp(false);
			setNewCount(0);
			el.scrollTop = el.scrollHeight;
			return;
		}

		if (prependAnchorRef.current && firstId && firstId !== prevFirstIdRef.current) {
			// Mark prepended older messages as seen so they never increment the new-message count
			countNewIncoming(messages, seenIdsRef.current, user?._id);
			const { scrollHeight, scrollTop } = prependAnchorRef.current;
			el.scrollTop = scrollTop + (el.scrollHeight - scrollHeight);
			prependAnchorRef.current = null;
			prevFirstIdRef.current = firstId;
			return;
		}
		prevFirstIdRef.current = firstId;

		const { incomingFromPartner, hasOwnNew } = countNewIncoming(messages, seenIdsRef.current, user?._id);
		if (hasOwnNew || hasNewUpload) {
			stickToBottom.current = true;
			autoScrollingRef.current = false;
			setIsScrolledUp(false);
			setNewCount(0);
			el.scrollTop = el.scrollHeight;
			return;
		}

		if (stickToBottom.current) {
			el.scrollTop = el.scrollHeight;
		} else if (incomingFromPartner > 0) {
			setNewCount((c) => c + incomingFromPartner);
		}
	}, [chat._id, messages, uploads, partnerTyping, loading, user?._id]);

	const scrollToBottom = () => {
		const el = bottomRef.current;
		if (!el) return;
		autoScrollingRef.current = true;
		stickToBottom.current = true;
		setIsScrolledUp(false);
		setNewCount(0);
		el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
		clearTimeout(autoScrollTimerRef.current);
		autoScrollTimerRef.current = setTimeout(() => {
			autoScrollingRef.current = false;
		}, 600);
	};

	// ---- Voice notes ----
	// Recorded in the browser's own format (WebM in Chrome, MP4 in Safari) and named so, so it plays everywhere.
	const [recording, setRecording] = useState(false);
	const [recordingPaused, setRecordingPaused] = useState(false);
	const [recordingSeconds, setRecordingSeconds] = useState(0);
	const [mediaRecorder, setMediaRecorder] = useState<MediaRecorder | null>(null);
	const [audioUrl, setAudioUrl] = useState<string | null>(null);
	const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
	const [isOpen, setIsOpen] = useState(false);
	const recordingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
	const recordedChunksRef = useRef<Blob[]>([]);
	const sendWhenStoppedRef = useRef(false);
	const mediaStreamRef = useRef<MediaStream | null>(null);
	const onOpen = () => setIsOpen(true);
	const onClose = () => setIsOpen(false);

	const releaseMicrophone = () => {
		mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
		mediaStreamRef.current = null;
	};

	const startRecording = async () => {
		try {
			const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
			mediaStreamRef.current = stream;
			const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
			const mimeType = preferred.find((type) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(type));
			const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
			recordedChunksRef.current = [];
			sendWhenStoppedRef.current = false;
			recorder.ondataavailable = (e) => {
				if (e.data && e.data.size > 0) recordedChunksRef.current.push(e.data);
			};
			recorder.onstop = () => {
				releaseMicrophone();
				const type = (recorder.mimeType || 'audio/webm').split(';')[0];
				const blob = new Blob(recordedChunksRef.current, { type });
				recordedChunksRef.current = [];
				if (blob.size === 0) return;
				if (sendWhenStoppedRef.current) {
					sendWhenStoppedRef.current = false;
					sendFiles(blob, 'audio');
					return;
				}
				setAudioBlob(blob);
				setAudioUrl(URL.createObjectURL(blob));
				onOpen();
			};
			setMediaRecorder(recorder);
			recorder.start();
			setRecording(true);
			setRecordingSeconds(0);
			recordingIntervalRef.current = setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
		} catch (error) {
			console.error('Error accessing microphone:', error);
			releaseMicrophone();
			setRecording(false);
			toast.error('Error accessing microphone');
		}
	};

	const startRecordingTimer = () => {
		if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
		recordingIntervalRef.current = setInterval(() => setRecordingSeconds((s) => s + 1), 1000);
	};

	const togglePauseRecording = () => {
		if (!mediaRecorder) return;
		if (mediaRecorder.state === 'recording') {
			mediaRecorder.pause();
			if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
			setRecordingPaused(true);
		} else if (mediaRecorder.state === 'paused') {
			mediaRecorder.resume();
			startRecordingTimer();
			setRecordingPaused(false);
		}
	};

	// Stops recording. send: send it straight away (the Send button while recording), else show the preview
	const stopRecording = (sendNow = false) => {
		setRecordingPaused(false);
		sendWhenStoppedRef.current = sendNow;
		if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
		else releaseMicrophone();
		setRecording(false);
		if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
	};

	// Discard the recording (while recording, or from the preview)
	const cancelRecording = () => {
		recordedChunksRef.current = [];
		sendWhenStoppedRef.current = false;
		if (mediaRecorder && mediaRecorder.state !== 'inactive') {
			mediaRecorder.onstop = () => releaseMicrophone();
			mediaRecorder.stop();
		} else {
			releaseMicrophone();
		}
		setAudioUrl(null);
		setAudioBlob(null);
		setRecording(false);
		setRecordingPaused(false);
		setRecordingSeconds(0);
		if (recordingIntervalRef.current) clearInterval(recordingIntervalRef.current);
		onClose();
	};

	const sendAudioMessage = () => {
		if (!audioBlob) return;
		onClose();
		sendFiles(audioBlob, 'audio');
		setAudioUrl(null);
	};

	// Stop the microphone if the page closes mid-recording
	useEffect(() => () => releaseMicrophone(), []);

	// ---- Files: picked from the menu (sent at once) or pasted (staged until Send) ----
	const [stagedFiles, setStagedFiles] = useState<{ id: string; file: File; preview: string | null }[]>([]);

	const fileChangeHandler = (e: React.ChangeEvent<HTMLInputElement>, key: string) => {
		const files = e.target?.files ? Array.from(e.target.files) : [];
		e.target.value = '';
		sendFiles(files, key);
	};

	const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
		const files = Array.from(e.clipboardData?.files || []);
		if (files.length === 0) return;
		e.preventDefault();
		const room = Math.max(0, MAX_STAGED - stagedFiles.length);
		if (files.length > room) toast.info(`You can send up to ${MAX_STAGED} files at a time.`);
		const added = files.slice(0, room).map((file) => ({
			id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
			file,
			preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
		}));
		if (added.length) setStagedFiles((prev) => [...prev, ...added]);
		messageInputRef.current?.focus();
	};

	const removeStagedFile = (id: string) => {
		const gone = stagedFiles.find((f) => f.id === id);
		if (gone?.preview) URL.revokeObjectURL(gone.preview);
		setStagedFiles((prev) => prev.filter((f) => f.id !== id));
	};

	const sendStagedFiles = () => {
		if (stagedFiles.length === 0) return;
		const files = stagedFiles.map((f) => f.file);
		stagedFiles.forEach((f) => f.preview && URL.revokeObjectURL(f.preview));
		setStagedFiles([]);
		const images = files.filter((f) => f.type.startsWith('image/'));
		const videos = files.filter((f) => f.type.startsWith('video/'));
		const others = files.filter((f) => !f.type.startsWith('image/') && !f.type.startsWith('video/'));
		if (images.length) sendFiles(images, 'Images');
		if (videos.length) sendFiles(videos, 'Videos');
		if (others.length) sendFiles(others, 'Files');
	};

	const handleSelectEmoji = (emoji: string) => {
		const input = messageInputRef.current;
		const { value, cursor } = insertAtCursor(newMessage, emoji, input?.selectionStart, input?.selectionEnd);
		setNewMessage(value);
		if (!editingMsg) notifyTyping();
		requestAnimationFrame(() => {
			const el = messageInputRef.current;
			if (!el) return;
			el.focus();
			el.setSelectionRange(cursor, cursor);
		});
	};

	const startEditing = (msg: Message) => {
		setEditingMsg(msg);
		setNewMessage(msg.content);
		requestAnimationFrame(() => {
			const el = messageInputRef.current;
			if (!el) return;
			el.focus();
			el.setSelectionRange(msg.content.length, msg.content.length);
		});
	};

	const cancelEditing = () => {
		setEditingMsg(null);
		setNewMessage('');
		messageInputRef.current?.focus();
	};

	const handleEnterSend = async () => {
		setEmojiPickerOpen(false);
		if (editingMsg) {
			if (savingEdit) return;
			const trimmed = newMessage.trim();
			if (!trimmed) return;
			if (trimmed === editingMsg.content.trim()) {
				cancelEditing();
				return;
			}
			setSavingEdit(true);
			const ok = await editMessage(editingMsg._id, trimmed);
			setSavingEdit(false);
			if (ok) {
				setEditingMsg(null);
				setNewMessage('');
				messageInputRef.current?.focus();
			}
			return;
		}
		sendStagedFiles();
		if (newMessage.trim()) {
			send(newMessage);
			setNewMessage('');
			messageInputRef.current?.focus();
		}
	};

	return (
		<div className='flex h-[100dvh] min-h-0 w-full flex-col overflow-hidden bg-gray-50 md:h-full'>
			{/* Header */}
			<div className='sticky top-0 z-20 flex flex-shrink-0 items-center justify-between border-b bg-white px-4 py-3 shadow-sm'>
				<div className='flex min-w-0 flex-1 items-center gap-3'>
					<Button variant='ghost' size='icon' className='-ml-2 text-gray-600 md:hidden' aria-label='Back to chats' onClick={() => navigate('/chats')}>
						<MdArrowBack size={24} />
					</Button>
					<button
						type='button'
						disabled={!partner}
						onClick={() => setShowPartnerProfile(true)}
						aria-label={partner ? `View ${partner.name}'s profile` : 'Profile'}
						className='flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left transition hover:opacity-85 disabled:cursor-default disabled:hover:opacity-100'
					>
						<img
							className='h-10 w-10 flex-shrink-0 rounded-full object-cover'
							src={partner?.avatarUrl ? fileUrl(partner.avatarUrl) : personPic}
							onError={(e) => {
								e.currentTarget.src = personPic;
							}}
							alt='profile'
						/>
						<div className='flex min-w-0 flex-1 flex-col'>
							<span className='truncate font-semibold text-gray-900'>{partner?.name || 'Deleted user'}</span>
							<span className='h-4 truncate text-xs text-gray-500'>
								{partnerTyping ? <span className='font-medium text-green-600'>typing…</span> : online ? 'Online' : formatLastSeen(partner?.lastSeenAt)}
							</span>
						</div>
					</button>
				</div>
			</div>

			<div className='relative flex min-h-0 flex-1 flex-col'>
				<div
					className='min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden bg-gray-50 p-4'
					ref={bottomRef}
					onWheel={() => {
						autoScrollingRef.current = false;
					}}
					onTouchStart={() => {
						autoScrollingRef.current = false;
					}}
					onScroll={(e) => {
						const el = e.currentTarget;
						const nearBottom = isNearBottom(el.scrollHeight, el.scrollTop, el.clientHeight);
						if (nearBottom) {
							autoScrollingRef.current = false;
							stickToBottom.current = true;
							setIsScrolledUp(false);
							setNewCount(0);
						} else if (!autoScrollingRef.current) {
							stickToBottom.current = false;
							setIsScrolledUp(true);
						}
						if (el.scrollTop < 120 && hasMore && !loadingMore && !loading) triggerLoadMore();
					}}
					style={{ scrollbarWidth: 'thin', scrollbarColor: '#641368 #f3e8ff' }}
				>
				<style
					dangerouslySetInnerHTML={{
						__html: `
            div::-webkit-scrollbar {
                width: 6px;
            }
            div::-webkit-scrollbar-track {
                background: #f3e8ff;
            }
            div::-webkit-scrollbar-thumb {
                background: #641368;
                border-radius: 10px;
            }
            div::-webkit-scrollbar-thumb:hover {
                background: #7a1a7e;
            }
          `,
					}}
				/>
				{!loading ? (
					<>
						{loadingMore && (
							<div className='flex items-center justify-center gap-2 py-1 text-xs text-gray-500' role='status' aria-live='polite'>
								<LoaderCircle className='h-4 w-4 animate-spin text-[#641368]' />
								<span>Loading older messages…</span>
							</div>
						)}
						{error && <p className='mx-auto w-fit rounded-lg bg-white px-4 py-2 text-sm text-red-600 shadow-sm'>{error}</p>}
						{!error && messages.length === 0 && uploads.length === 0 && (
							<div className='flex justify-center'>
								<p className='rounded-lg bg-white px-4 py-2 text-sm text-gray-500 shadow-sm'>No messages yet. Say hello 👋</p>
							</div>
						)}
						{messages.map((msg, msgIndex, list) => {
							const isUserMessage = msg.sender === user?._id;
							const prevMsg = msgIndex > 0 ? list[msgIndex - 1] : null;
							const continuesGroup = !!prevMsg && (prevMsg.sender === user?._id) === isUserMessage;
							const showTail = !continuesGroup;
							const canReact = msg.status !== 'sending' && msg.status !== 'failed';
							const grouped = groupReactions(msg.reactions, user?._id);
							const myReaction = msg.reactions?.find((r) => r.user === user?._id)?.emoji;
							const pickerOpen = reactionMenuFor === msg._id;
							const editable = canEditMessage(msg, user?._id);
							const isEditingThis = editingMsg?._id === msg._id;
							return (
								<div className={`group flex flex-col ${isUserMessage ? 'items-end' : 'items-start'} ${continuesGroup ? '!mt-1' : ''}`} key={msg._id}>
									<div className={`relative flex max-w-[85%] items-center gap-1.5 lg:max-w-2xl ${isUserMessage ? 'flex-row-reverse' : 'flex-row'}`}>
										<div
											onTouchStart={() => {
												if (!canReact) return;
												cancelLongPress();
												longPressTimerRef.current = setTimeout(() => setReactionMenuFor(msg._id), 450);
											}}
											onTouchMove={cancelLongPress}
											onTouchEnd={cancelLongPress}
											className={`relative min-w-0 rounded-xl border px-4 py-3 shadow-sm ${
												isUserMessage ? 'border-[#FFE1FE] bg-[#FFE1FE] text-black' : 'border-gray-200 bg-white text-gray-900'
											} ${showTail ? (isUserMessage ? 'rounded-tr-none' : 'rounded-tl-none') : ''} ${isEditingThis ? 'ring-2 ring-[#641368]/40' : ''}`}
										>
											{/* Pointed tail at the top corner on the sender's side: 8 px stick out into the list's padding and 2 px lie over the bubble's border */}
											{showTail &&
												(isUserMessage ? (
													<svg aria-hidden width='10' height='12' viewBox='0 0 10 12' className='pointer-events-none absolute' style={{ top: -1, right: -9 }}>
														<path d='M0 0 H10 L2 12 H0 Z' fill='#FFE1FE' />
													</svg>
												) : (
													<svg aria-hidden width='10' height='12' viewBox='0 0 10 12' className='pointer-events-none absolute' style={{ top: -1, left: -9 }}>
														<path d='M10 0 H0 L8 12 H10 Z' fill='#FFFFFF' />
														{/* the bubble's grey border, continued around the tail */}
														<path d='M10 0.5 H0.9 L8.5 12' fill='none' stroke='#E5E7EB' strokeWidth='1' />
													</svg>
												))}
											{msg.attachments?.map((attachment, index) => (
												<div className='mb-2 max-w-[100%]' key={index}>
													<RenderAttachment file={fileFormat(attachment.url, attachment.kind)} url={fileUrl(attachment.url)} name={attachment.name} />
												</div>
											))}
											{/* A very long word (or link) breaks inside the bubble instead of running out of it */}
											{msg.content && <LinkifiedText className='whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere] sm:text-base' text={msg.content.trim()} />}
											<p className={`mt-1 flex items-center justify-end gap-1 text-right text-[10px] ${isUserMessage ? 'text-black/60' : 'text-gray-400'}`}>
												{msg.editedAt && <span className='italic'>edited</span>}
												<span>{formatClock(msg.createdAt)}</span>
												{isUserMessage && (
													<span>
														{msg.status === 'sending' && <Clock className='inline h-3 w-3 text-gray-500' />}
														{msg.status === 'failed' && (
															<button type='button' onClick={() => retry(msg._id)} className='font-medium text-red-600 underline'>
																Not sent, tap to retry
															</button>
														)}
														{(!msg.status || msg.status === 'sent') && <Check className='inline h-3 w-3 text-gray-500' />}
														{msg.status === 'delivered' && <CheckCheck className='inline h-3.5 w-3.5 text-gray-500' />}
														{msg.status === 'read' && <CheckCheck className='inline h-3.5 w-3.5 text-sky-500' />}
													</span>
												)}
											</p>
										</div>

										{(canReact || editable) && (
											<div className='flex shrink-0 items-center gap-1'>
												{editable && (
													<button
														type='button'
														aria-label='Edit message'
														title='Edit message'
														onClick={() => startEditing(msg)}
														className={`flex h-7 w-7 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 shadow-sm transition hover:bg-purple-50 hover:text-[#641368] focus:opacity-100 ${
															isEditingThis ? 'opacity-100 ring-1 ring-[#641368]/40' : 'opacity-0 group-hover:opacity-100'
														}`}
													>
														<Pencil className='h-3.5 w-3.5' />
													</button>
												)}
												{canReact && (
													<button
														type='button'
														data-reaction-picker
														aria-label='React to message'
														title='React'
														onClick={() => setReactionMenuFor(pickerOpen ? null : msg._id)}
														className={`flex h-7 w-7 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 shadow-sm transition hover:bg-purple-50 hover:text-[#641368] focus:opacity-100 ${
															pickerOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
														}`}
													>
														<SmilePlus className='h-4 w-4' />
													</button>
												)}
											</div>
										)}

										{pickerOpen && (
											<div
												data-reaction-picker
												role='toolbar'
												aria-label='Pick a reaction'
												className={`absolute -top-11 z-20 flex items-center gap-0.5 rounded-full border border-purple-100 bg-white px-2 py-1 shadow-lg ${
													isUserMessage ? 'right-0' : 'left-0'
												}`}
											>
												{QUICK_REACTIONS.map((emoji) => (
													<button
														key={emoji}
														type='button'
														aria-label={`React with ${emoji}`}
														onClick={() => {
															react(msg._id, emoji);
															setReactionMenuFor(null);
														}}
														className={`flex h-8 w-8 items-center justify-center rounded-full text-lg transition hover:scale-125 hover:bg-purple-50 ${
															myReaction === emoji ? 'bg-purple-100 ring-1 ring-[#641368]/40' : ''
														}`}
													>
														{emoji}
													</button>
												))}
											</div>
										)}
									</div>

									{grouped.length > 0 && (
										<div className={`mt-1 flex flex-wrap gap-1 ${isUserMessage ? 'justify-end' : 'justify-start'}`}>
											{grouped.map((r) => (
												<button
													key={r.emoji}
													type='button'
													onClick={() => setReactionDetailsFor(msg._id)}
													aria-label={`${r.emoji} ${r.count}, view reactions`}
													className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs shadow-sm transition hover:scale-105 ${
														r.reactedByMe
															? 'border-[#641368]/40 bg-purple-100 font-semibold text-[#641368]'
															: 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
													}`}
												>
													<span>{r.emoji}</span>
													<span>{r.count}</span>
												</button>
											))}
										</div>
									)}
								</div>
							);
						})}
						{uploads.map((u) => (
							<div className='flex justify-end' key={u.id}>
								<div className='flex items-center gap-2 rounded-xl border border-[#FFE1FE] bg-[#FFE1FE]/70 px-4 py-3 text-sm text-gray-700 shadow-sm'>
									<LoaderCircle className='h-4 w-4 animate-spin text-[#641368]' />
									<span>Sending {u.label}…</span>
								</div>
							</div>
						))}
					</>
				) : (
					<div className='flex flex-col items-center space-y-4'>
						{Array.from({ length: 4 }).map((_, index) => (
							<div key={index} className={`flex w-full ${index % 2 === 0 ? 'justify-end' : 'justify-start'}`}>
								<Skeleton className={`h-16 w-[70%] rounded-xl ${index % 2 === 0 ? 'bg-orange-100' : 'bg-gray-100'}`} />
							</div>
						))}
					</div>
				)}
				</div>

				{isScrolledUp && (
					<button
						type='button'
						onClick={scrollToBottom}
						aria-label={newCount > 0 ? `Scroll to bottom, ${newCount} new ${newCount === 1 ? 'message' : 'messages'}` : 'Scroll to bottom'}
						className='absolute bottom-4 left-1/2 z-10 flex h-10 w-10 -translate-x-1/2 items-center justify-center rounded-full border border-purple-200 bg-white text-gray-700 shadow-md transition hover:bg-purple-50 hover:text-[#641368] focus:outline-none focus:ring-2 focus:ring-[#641368]/40'
					>
						<ChevronDown className='h-5 w-5' />
						{newCount > 0 && (
							<span className='absolute -right-1.5 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#641368] px-1.5 text-[11px] font-semibold leading-none text-white shadow'>
								{newCount > 99 ? '99+' : newCount}
							</span>
						)}
					</button>
				)}
			</div>

			{/* Typing indicator bar, just above the input */}
			{partnerTyping && (
				<div className='bg-transparent px-3 py-1.5 sm:px-4'>
					<div className='flex w-full items-center justify-start'>
						<div className='flex items-center gap-2 rounded-full border border-purple-200 bg-white/90 px-3.5 py-1.5 shadow-sm backdrop-blur-sm'>
							<span className='text-xs font-medium text-purple-700'>{partner?.name || 'User'} is typing</span>
							<div className='flex items-center gap-1'>
								<span className='h-1.5 w-1.5 animate-bounce rounded-full bg-purple-600' style={{ animationDelay: '0ms' }} />
								<span className='h-1.5 w-1.5 animate-bounce rounded-full bg-purple-600' style={{ animationDelay: '150ms' }} />
								<span className='h-1.5 w-1.5 animate-bounce rounded-full bg-purple-600' style={{ animationDelay: '300ms' }} />
							</div>
						</div>
					</div>
				</div>
			)}

			{/* Message Input */}
			<div className='sticky bottom-0 z-10 border-t border-purple-100/80 bg-white/95 px-2 pt-2 backdrop-blur sm:px-4' style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}>
				<input type='file' multiple accept='image/png, image/jpeg, image/jpg, image/gif' style={{ display: 'none' }} onChange={(e) => fileChangeHandler(e, 'Images')} ref={imageRef} />
				<input type='file' multiple accept='.pdf,.doc,.docx' style={{ display: 'none' }} onChange={(e) => fileChangeHandler(e, 'Files')} ref={fileRef} />
				<input type='file' multiple accept='video/*' style={{ display: 'none' }} onChange={(e) => fileChangeHandler(e, 'Videos')} ref={videoRef} />
				{stagedFiles.length > 0 && (
					<div className='mb-2 flex gap-2 overflow-x-auto px-1 pb-1'>
						{stagedFiles.map(({ id, file, preview }) => (
							<div key={id} className='relative flex h-20 w-20 flex-shrink-0 items-center justify-center overflow-hidden rounded-lg border border-purple-100 bg-purple-50'>
								{preview ? (
									<img src={preview} alt={file.name || 'Pasted image'} className='h-full w-full object-cover' />
								) : (
									<span className='line-clamp-3 break-all px-1.5 text-center text-[10px] text-gray-700'>{file.name || 'File'}</span>
								)}
								<button type='button' aria-label='Remove' onClick={() => removeStagedFile(id)} className='absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-xs text-white hover:bg-black/80'>
									×
								</button>
							</div>
						))}
					</div>
				)}
				{editingMsg && (
					<div className='mb-2 flex items-center justify-between gap-2 rounded-xl border border-purple-200 bg-purple-50/80 px-3 py-2 text-xs'>
						<div className='min-w-0 flex-1'>
							<p className='font-semibold text-[#641368]'>Editing message</p>
							<p className='truncate text-gray-600'>{editingMsg.content}</p>
						</div>
						<button
							type='button'
							aria-label='Cancel editing'
							title='Cancel editing'
							onClick={cancelEditing}
							className='flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-gray-500 hover:bg-purple-100 hover:text-[#641368]'
						>
							<X className='h-4 w-4' />
						</button>
					</div>
				)}
				<ChatComposer
					textareaRef={messageInputRef}
					placeholder={editingMsg ? 'Edit message' : 'Type a message'}
					disabled={!partner || savingEdit}
					value={newMessage}
					onChange={(e) => {
						setNewMessage(e.target.value);
						if (!editingMsg && e.target.value.trim()) notifyTyping();
					}}
					onKeyDown={(e) => {
						if (editingMsg && e.key === 'Escape') {
							e.preventDefault();
							cancelEditing();
						}
					}}
					onSend={handleEnterSend}
					onPaste={handlePaste}
					leading={
						<>
							<EmojiPickerButton open={emojiPickerOpen} onOpenChange={setEmojiPickerOpen} onSelect={handleSelectEmoji} disabled={!partner} />
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<Button variant='ghost' size='icon' type='button' aria-label='Attach a file' title='Attach a file' className={composerIconClass}>
										<MdAttachFile />
									</Button>
								</DropdownMenuTrigger>
								<DropdownMenuContent side='top' align='start' className='w-44 rounded-xl border-gray-200 p-1.5 shadow-lg'>
									<DropdownMenuItem onSelect={() => setTimeout(() => imageRef.current?.click(), 0)} className='cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-700 focus:bg-purple-50 focus:text-purple-800'>
										<MdImage size={18} className='text-purple-600' />
										Photo
									</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setTimeout(() => videoRef.current?.click(), 0)} className='cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-700 focus:bg-purple-50 focus:text-purple-800'>
										<MdVideocam size={18} className='text-purple-600' />
										Video
									</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => setTimeout(() => fileRef.current?.click(), 0)} className='cursor-pointer gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-gray-700 focus:bg-purple-50 focus:text-purple-800'>
										<MdFileCopy size={18} className='text-purple-600' />
										Document
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
							{recording && (
								<>
									<Button variant='ghost' size='icon' type='button' aria-label='Discard recording' title='Discard recording' onClick={cancelRecording} className={`${composerIconClass} text-red-500 hover:text-red-600`}>
										<MdDelete />
									</Button>
									<span className='ml-1 flex shrink-0 items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-red-600'>
										<span className={`h-1.5 w-1.5 rounded-full bg-red-500 ${recordingPaused ? '' : 'animate-pulse'}`} />
										{Math.floor(recordingSeconds / 60)}:{String(recordingSeconds % 60).padStart(2, '0')}
									</span>
									<Button variant='ghost' size='icon' type='button' aria-label={recordingPaused ? 'Resume recording' : 'Pause recording'} title={recordingPaused ? 'Resume recording' : 'Pause recording'} onClick={togglePauseRecording} className={`${composerIconClass} text-red-500 hover:text-red-600`}>
										{recordingPaused ? <MdMic /> : <MdPause />}
									</Button>
								</>
							)}
						</>
					}
					action={
						recording ? (
							<Button type='button' aria-label='Send voice message' title='Send voice message' onClick={() => stopRecording(true)} className={composerActionClass}>
								<MdSend className='ml-0.5' />
							</Button>
						) : newMessage.trim() || stagedFiles.length > 0 ? (
							<Button type='button' aria-label='Send message' title='Send message' onClick={handleEnterSend} className={composerActionClass}>
								<MdSend className='ml-0.5' />
							</Button>
						) : (
							<Button type='button' aria-label='Record voice message' title='Record voice message' onClick={startRecording} className={`${composerActionClass} sm:bg-transparent sm:text-gray-500 sm:shadow-none sm:hover:bg-gray-100 sm:hover:text-purple-700 sm:[&_svg]:size-[22px]`}>
								<MdMic />
							</Button>
						)
					}
				/>
			</div>

			{/* Partner Profile Modal */}
			{partner && (
				<Dialog open={showPartnerProfile} onOpenChange={setShowPartnerProfile}>
					<DialogContent className='rounded-2xl border-purple-100 p-0 sm:max-w-sm'>
						<div className='border-b border-gray-100 px-5 py-4'>
							<DialogTitle className='text-lg font-bold text-[#641368]'>Profile info</DialogTitle>
						</div>
						<div className='flex flex-col items-center gap-3 px-6 py-6 text-center'>
							<img
								src={partner.avatarUrl ? fileUrl(partner.avatarUrl) : personPic}
								alt={partner.name}
								className='h-28 w-28 rounded-full border-2 border-purple-100 object-cover shadow-sm'
								onError={(e) => {
									e.currentTarget.src = personPic;
								}}
							/>
							<div>
								<p className='text-lg font-semibold text-gray-900'>{partner.name}</p>
								{online && <p className='text-xs font-medium text-green-600'>Online</p>}
							</div>
							<div className='mt-2 w-full rounded-xl bg-gray-50 px-4 py-3 text-left'>
								<p className='text-[11px] font-semibold uppercase tracking-wide text-gray-400'>About</p>
								<p className='mt-1 whitespace-pre-wrap text-sm text-gray-700 [overflow-wrap:anywhere]'>{partner.about || 'Hey there! I am using Vedaz Chat.'}</p>
							</div>
						</div>
					</DialogContent>
				</Dialog>
			)}

			{/* Reactions Details Modal */}
			{reactionDetailsMsg && !!reactionDetailsMsg.reactions?.length && (
				<Dialog open onOpenChange={(o) => !o && setReactionDetailsFor(null)}>
					<DialogContent className='rounded-2xl border-purple-100 p-0 sm:max-w-sm'>
						<div className='border-b border-gray-100 px-5 py-4'>
							<DialogTitle className='text-lg font-bold text-[#641368]'>Reactions ({reactionDetailsMsg.reactions.length})</DialogTitle>
						</div>
						<ul className='max-h-72 divide-y divide-gray-100 overflow-y-auto px-2 py-2'>
							{[...reactionDetailsMsg.reactions]
								.sort((a, b) => (a.user === user?._id ? -1 : b.user === user?._id ? 1 : 0))
								.map((r) => {
									const isMine = r.user === user?._id;
									const avatarSrc = isMine
										? user?.avatarUrl
											? fileUrl(user.avatarUrl)
											: personPic
										: partner?.avatarUrl
										? fileUrl(partner.avatarUrl)
										: personPic;
									const label = isMine ? 'You' : partner?.name || 'User';
									return (
										<li key={`${r.user}-${r.emoji}`}>
											{isMine ? (
												<button
													type='button'
													onClick={() => {
														react(reactionDetailsMsg._id, r.emoji);
														if ((reactionDetailsMsg.reactions?.length ?? 0) <= 1) setReactionDetailsFor(null);
													}}
													className='flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-purple-50'
												>
													<img
														src={avatarSrc}
														alt={label}
														className='h-10 w-10 shrink-0 rounded-full object-cover'
														onError={(e) => {
															e.currentTarget.src = personPic;
														}}
													/>
													<span className='min-w-0 flex-1'>
														<span className='block truncate text-sm font-semibold text-gray-900'>{label}</span>
														<span className='block text-xs text-gray-500'>Click to remove</span>
													</span>
													<span className='text-xl'>{r.emoji}</span>
												</button>
											) : (
												<div className='flex w-full items-center gap-3 px-3 py-2.5 text-left'>
													<img
														src={avatarSrc}
														alt={label}
														className='h-10 w-10 shrink-0 rounded-full object-cover'
														onError={(e) => {
															e.currentTarget.src = personPic;
														}}
													/>
													<span className='min-w-0 flex-1 truncate text-sm font-medium text-gray-900'>{label}</span>
													<span className='text-xl'>{r.emoji}</span>
												</div>
											)}
										</li>
									);
								})}
						</ul>
					</DialogContent>
				</Dialog>
			)}

			{/* Voice Message Preview Modal */}
			<Dialog open={isOpen}>
				<DialogContent>
					<DialogTitle>Preview Voice Message</DialogTitle>
					<DialogClose />
					{audioUrl && <RenderAttachment file='audio' url={audioUrl} />}
					<div className='mt-4 flex justify-end'>
						<Button className='mr-3' onClick={cancelRecording}>
							Cancel
						</Button>
						<Button onClick={sendAudioMessage}>Send Voice Message</Button>
					</div>
				</DialogContent>
			</Dialog>
		</div>
	);
};
