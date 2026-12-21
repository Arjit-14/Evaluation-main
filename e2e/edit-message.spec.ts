import { expect, test, type Page } from '@playwright/test';

async function signIn(page: Page, email: string, password = 'password123') {
	await page.goto('/');
	await page.getByPlaceholder('Enter Your Email').fill(email);
	await page.getByPlaceholder('Password').fill(password);
	await page.getByRole('button', { name: 'Sign In' }).click();
	await expect(page).toHaveURL(/\/chats/);
	await expect(page.getByRole('heading', { name: 'Chats', exact: true })).toBeVisible();
}

test('B4: sender edits a message with live sync, edited tag, sidebar update, and reload persistence', async ({ browser }) => {
	const ashaCtx = await browser.newContext();
	const benCtx = await browser.newContext();
	const ashaPage = await ashaCtx.newPage();
	const benPage = await benCtx.newPage();

	try {
		await Promise.all([signIn(ashaPage, 'asha@example.com'), signIn(benPage, 'ben@example.com')]);

		await ashaPage.getByRole('button', { name: /Ben Carter/i }).click();
		await benPage.getByRole('button', { name: /Asha Rao/i }).click();

		const original = `b4-orig-${Date.now()}`;
		const updated = `b4-edited-${Date.now()}`;

		const ashaInput = ashaPage.getByPlaceholder('Type a message');
		await ashaInput.fill(original);
		await ashaInput.press('Enter');

		// Wait for message to appear on both sides
		const ashaRow = ashaPage.locator('div.group').filter({ hasText: original }).last();
		const benRow = benPage.locator('div.group').filter({ hasText: original }).last();
		await expect(ashaRow).toBeVisible();
		await expect(benRow).toBeVisible();

		// Partner must not have an Edit button on Asha's message
		await benRow.hover();
		await expect(benRow.getByRole('button', { name: 'Edit message' })).toHaveCount(0);

		// Asha opens edit mode, checks banner & prefilled composer, and saves with Enter
		await ashaRow.hover();
		await ashaRow.getByRole('button', { name: 'Edit message' }).click();
		await expect(ashaPage.getByText('Editing message', { exact: true })).toBeVisible();

		const editInput = ashaPage.getByPlaceholder('Edit message');
		await expect(editInput).toHaveValue(original);
		await editInput.fill(updated);
		await editInput.press('Enter');

		// Banner closes and updated text + "edited" label appear live on both sides
		await expect(ashaPage.getByText('Editing message', { exact: true })).toBeHidden();
		const ashaEditedRow = ashaPage.locator('div.group').filter({ hasText: updated }).last();
		const benEditedRow = benPage.locator('div.group').filter({ hasText: updated }).last();
		await expect(ashaEditedRow).toBeVisible();
		await expect(ashaEditedRow.getByText('edited', { exact: true })).toBeVisible();
		await expect(benEditedRow).toBeVisible();
		await expect(benEditedRow.getByText('edited', { exact: true })).toBeVisible();

		// Sidebar preview updates live for both users
		await expect(ashaPage.getByRole('button', { name: /^Ben Carter/i })).toContainText(updated);
		await expect(benPage.getByRole('button', { name: /^Asha Rao/i })).toContainText(updated);

		// Edited text and "edited" label persist after reload
		await benPage.reload();
		const benReloadedRow = benPage.locator('div.group').filter({ hasText: updated }).last();
		await expect(benReloadedRow).toBeVisible();
		await expect(benReloadedRow.getByText('edited', { exact: true })).toBeVisible();
	} finally {
		await ashaCtx.close();
		await benCtx.close();
	}
});
