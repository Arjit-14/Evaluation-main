import { expect, test, type Page } from '@playwright/test';

async function signIn(page: Page, email: string, password = 'password123') {
	await page.goto('/');
	await page.getByPlaceholder('Enter Your Email').fill(email);
	await page.getByPlaceholder('Password').fill(password);
	await page.getByRole('button', { name: 'Sign In' }).click();
	await expect(page).toHaveURL(/\/chats/);
	await expect(page.getByRole('heading', { name: 'Chats', exact: true })).toBeVisible();
}

test('smoke: two users exchange a message live and it survives reload', async ({ browser }) => {
	const ashaCtx = await browser.newContext();
	const benCtx = await browser.newContext();
	const ashaPage = await ashaCtx.newPage();
	const benPage = await benCtx.newPage();

	try {
		await Promise.all([signIn(ashaPage, 'asha@example.com'), signIn(benPage, 'ben@example.com')]);

		await ashaPage.getByRole('button', { name: /Ben Carter/i }).click();
		await benPage.getByRole('button', { name: /Asha Rao/i }).click();

		const text = `e2e-smoke-${Date.now()}`;
		const input = ashaPage.getByPlaceholder('Type a message');
		await input.fill(text);
		await input.press('Enter');

		// Appears live for both Asha and Ben without reloading
		await expect(ashaPage.getByText(text).first()).toBeVisible();
		await expect(benPage.getByText(text).first()).toBeVisible();

		// Survives reload for Ben
		await benPage.reload();
		await expect(benPage.getByText(text).first()).toBeVisible();
	} finally {
		await ashaCtx.close();
		await benCtx.close();
	}
});
