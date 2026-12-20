import { Smile } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '~/components/ui/button';
import { composerIconClass } from '~/components/chat-composer';
import { EMOJI_CATEGORIES } from '~/utils/emoji';

const GRID_COLS = 8;

interface EmojiPickerButtonProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onSelect: (emoji: string) => void;
	disabled?: boolean;
}

/** Accessible, lightweight emoji picker popover anchored in the chat composer */
export const EmojiPickerButton = ({ open, onOpenChange, onSelect, disabled }: EmojiPickerButtonProps) => {
	const [activeCategoryId, setActiveCategoryId] = useState(EMOJI_CATEGORIES[0].id);
	const containerRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const gridRef = useRef<HTMLDivElement>(null);

	const activeCategory = EMOJI_CATEGORIES.find((c) => c.id === activeCategoryId) ?? EMOJI_CATEGORIES[0];

	// Close on outside click or Escape key
	useEffect(() => {
		if (!open) return;
		const onPointerDown = (e: PointerEvent) => {
			if (!containerRef.current?.contains(e.target as Node)) onOpenChange(false);
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				e.preventDefault();
				onOpenChange(false);
				triggerRef.current?.focus();
			}
		};
		document.addEventListener('pointerdown', onPointerDown);
		document.addEventListener('keydown', onKeyDown);
		return () => {
			document.removeEventListener('pointerdown', onPointerDown);
			document.removeEventListener('keydown', onKeyDown);
		};
	}, [open, onOpenChange]);

	const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
		if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
		e.preventDefault();
		const nextIdx = (idx + (e.key === 'ArrowRight' ? 1 : -1) + EMOJI_CATEGORIES.length) % EMOJI_CATEGORIES.length;
		setActiveCategoryId(EMOJI_CATEGORIES[nextIdx].id);
		const tabs = containerRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
		tabs?.[nextIdx]?.focus();
	};

	const handleEmojiKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
		const total = activeCategory.emojis.length;
		let nextIdx = idx;
		if (e.key === 'ArrowRight') nextIdx = (idx + 1) % total;
		else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + total) % total;
		else if (e.key === 'ArrowDown') nextIdx = Math.min(idx + GRID_COLS, total - 1);
		else if (e.key === 'ArrowUp') nextIdx = Math.max(idx - GRID_COLS, 0);
		else return;

		e.preventDefault();
		const buttons = gridRef.current?.querySelectorAll<HTMLButtonElement>('button[data-emoji]');
		buttons?.[nextIdx]?.focus();
	};

	return (
		<div ref={containerRef} className='relative'>
			<Button
				ref={triggerRef}
				variant='ghost'
				size='icon'
				type='button'
				disabled={disabled}
				aria-label='Insert emoji'
				title='Insert emoji'
				aria-haspopup='dialog'
				aria-expanded={open}
				onClick={() => onOpenChange(!open)}
				className={`${composerIconClass} ${open ? 'bg-purple-50 text-purple-700' : ''}`}
			>
				<Smile />
			</Button>

			{open && (
				<div
					role='dialog'
					aria-label='Emoji picker'
					className='absolute bottom-full left-0 z-30 mb-2 w-72 rounded-2xl border border-purple-100 bg-white shadow-xl'
				>
					<div role='tablist' aria-label='Emoji categories' className='flex items-center justify-between border-b border-gray-100 px-2 py-1.5'>
						{EMOJI_CATEGORIES.map((cat, idx) => {
							const selected = cat.id === activeCategory.id;
							return (
								<button
									key={cat.id}
									type='button'
									role='tab'
									aria-selected={selected}
									aria-label={cat.label}
									title={cat.label}
									tabIndex={selected ? 0 : -1}
									onClick={() => setActiveCategoryId(cat.id)}
									onKeyDown={(e) => handleTabKeyDown(e, idx)}
									className={`flex h-8 flex-1 items-center justify-center rounded-lg text-lg transition-colors focus:outline-none focus:ring-2 focus:ring-purple-300 ${
										selected ? 'bg-purple-100' : 'hover:bg-gray-100'
									}`}
								>
									{cat.icon}
								</button>
							);
						})}
					</div>

					<div className='px-2.5 pb-1 pt-2'>
						<p className='text-[11px] font-semibold uppercase tracking-wide text-gray-400'>{activeCategory.label}</p>
					</div>

					<div ref={gridRef} className='grid max-h-48 grid-cols-8 gap-0.5 overflow-y-auto px-2 pb-2 [scrollbar-width:thin]'>
						{activeCategory.emojis.map((emoji, idx) => (
							<button
								key={`${activeCategory.id}-${emoji}`}
								type='button'
								data-emoji={emoji}
								aria-label={`Insert ${emoji}`}
								onMouseDown={(e) => e.preventDefault()}
								onClick={() => onSelect(emoji)}
								onKeyDown={(e) => handleEmojiKeyDown(e, idx)}
								className='flex h-8 w-8 items-center justify-center rounded-lg text-xl transition-transform hover:scale-110 hover:bg-purple-50 focus:bg-purple-100 focus:outline-none focus:ring-2 focus:ring-purple-300'
							>
								{emoji}
							</button>
						))}
					</div>
				</div>
			)}
		</div>
	);
};
