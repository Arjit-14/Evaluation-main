import { Camera, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';
import { useAuth } from '~/context/AuthContext';
import { api, errorMessage, fileUrl } from '~/lib/api';
import type { User } from '~/types';

const MAX_NAME = 60;
const MAX_ABOUT = 140;
const personPic = '/assets/person.jpg';

/** Edit the logged-in user's name, about text, and avatar picture */
export const ProfileDialog = ({ onClose }: { onClose: () => void }) => {
	const { user, updateUser } = useAuth();
	const [name, setName] = useState(user?.name ?? '');
	const [about, setAbout] = useState(user?.about ?? '');
	const [avatarFile, setAvatarFile] = useState<File | null>(null);
	const [previewUrl, setPreviewUrl] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const fileInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		return () => {
			if (previewUrl) URL.revokeObjectURL(previewUrl);
		};
	}, [previewUrl]);

	const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		e.target.value = '';
		if (!file) return;
		if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
			toast.error('Please choose a PNG, JPEG, GIF, or WebP image');
			return;
		}
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		setAvatarFile(file);
		setPreviewUrl(URL.createObjectURL(file));
	};

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		const trimmedName = name.trim();
		if (!trimmedName) {
			toast.error('Name is required');
			return;
		}
		setSaving(true);
		try {
			const form = new FormData();
			form.append('name', trimmedName);
			form.append('about', about.trim());
			if (avatarFile) form.append('avatar', avatarFile);
			const { data } = await api.patch('/users/me', form);
			updateUser(data.user as User);
			toast.success('Profile updated');
			onClose();
		} catch (err) {
			toast.error(errorMessage(err, 'Could not update profile'));
		} finally {
			setSaving(false);
		}
	};

	const shownAvatar = previewUrl || (user?.avatarUrl ? fileUrl(user.avatarUrl) : personPic);

	return (
		<Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
			<DialogContent className='rounded-2xl border-purple-100 p-0 sm:max-w-md'>
				<div className='border-b border-gray-100 px-5 py-4'>
					<DialogTitle className='text-xl font-bold text-[#641368]'>Profile</DialogTitle>
				</div>

				<form onSubmit={handleSubmit} className='space-y-5 px-5 py-5'>
					<div className='flex flex-col items-center gap-2'>
						<div className='relative'>
							<img
								src={shownAvatar}
								alt={name || 'Profile avatar'}
								className='h-24 w-24 rounded-full border-2 border-purple-100 object-cover shadow-sm'
								onError={(e) => {
									e.currentTarget.src = personPic;
								}}
							/>
							<button
								type='button'
								onClick={() => fileInputRef.current?.click()}
								aria-label='Change avatar picture'
								title='Change avatar picture'
								className='absolute bottom-0 right-0 flex h-8 w-8 items-center justify-center rounded-full bg-[#641368] text-white shadow-md transition hover:bg-[#7a1a7e]'
							>
								<Camera className='h-4 w-4' />
							</button>
							<input
								ref={fileInputRef}
								type='file'
								accept='image/png,image/jpeg,image/gif,image/webp'
								className='hidden'
								onChange={handleFileChange}
							/>
						</div>
						{user?.email && <p className='text-xs text-gray-500'>{user.email}</p>}
					</div>

					<div>
						<div className='mb-1 flex items-center justify-between'>
							<label htmlFor='profile-name' className='text-sm font-medium text-gray-700'>
								Name
							</label>
							<span className='text-xs text-gray-400'>
								{name.length}/{MAX_NAME}
							</span>
						</div>
						<input
							id='profile-name'
							type='text'
							maxLength={MAX_NAME}
							required
							value={name}
							onChange={(e) => setName(e.target.value)}
							placeholder='Your name'
							className='w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm text-gray-900 outline-none transition focus:border-[#641368] focus:ring-2 focus:ring-purple-100'
						/>
					</div>

					<div>
						<div className='mb-1 flex items-center justify-between'>
							<label htmlFor='profile-about' className='text-sm font-medium text-gray-700'>
								About
							</label>
							<span className='text-xs text-gray-400'>
								{about.length}/{MAX_ABOUT}
							</span>
						</div>
						<textarea
							id='profile-about'
							rows={3}
							maxLength={MAX_ABOUT}
							value={about}
							onChange={(e) => setAbout(e.target.value)}
							placeholder='Tell others about yourself'
							className='w-full resize-none rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm text-gray-900 outline-none transition focus:border-[#641368] focus:ring-2 focus:ring-purple-100'
						/>
					</div>

					<div className='flex justify-end gap-2 pt-1'>
						<Button type='button' variant='ghost' disabled={saving} onClick={onClose}>
							Cancel
						</Button>
						<Button type='submit' disabled={saving || !name.trim()} className='bg-[#641368] text-white hover:bg-[#7a1a7e]'>
							{saving ? (
								<>
									<Loader2 className='mr-2 h-4 w-4 animate-spin' />
									Saving…
								</>
							) : (
								'Save'
							)}
						</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
	);
};
