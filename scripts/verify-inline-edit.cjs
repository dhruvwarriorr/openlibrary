const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');

async function main() {
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext({ baseURL: process.env.OL_BASE_URL });
        await context.route('https://archive.org/**', route => route.abort());
        const login = await context.request.post('/account/login', {
            form: { username: 'openlibrary@example.com', password: 'openlibrary' },
            maxRedirects: 0
        });
        assert.equal(login.status(), 303);
        assert(!login.headers().location.includes('/account/login'));
        const page = await context.newPage();
        const response = await page.goto('/books/OL23269118M?m=edit');
        assert.equal(response.status(), 200);

        const group = page.locator('#translated-from');
        const no = group.locator('[value="no"]');
        const yes = group.locator('[value="yes"]');
        const title = group.locator('.transYes').nth(0);
        const language = group.locator('.transYes').nth(1);
        await expect(no).toBeVisible();
        await expect(no).toBeChecked();
        for (const block of [title, language]) {
            await expect(block).toHaveAttribute('hidden', '');
            await expect(block).toBeHidden();
        }

        await no.focus();
        await page.keyboard.press('ArrowDown');
        await expect(yes).toBeChecked();
        for (const block of [title, language]) await expect(block).toBeVisible();
        await title.locator('input').fill('Original edition title');
        await no.check();
        for (const block of [title, language]) await expect(block).toBeHidden();
        const value = await page.locator('#addWork').evaluate(form => new FormData(form).get('edition--translation_of'));
        assert.equal(value, 'Original edition title');
        await yes.check();
        await expect(title.locator('input')).toHaveValue('Original edition title');
        console.log('Both translation blocks start hidden, follow keyboard and pointer changes, and preserve form data.');

        await page.getByRole('tab', { name: 'Work Details' }).click();
        const pages = page.locator('#excerpts-pages');
        const excerpt = page.locator('#excerpts-excerpt');
        const add = page.locator('#repeat-exc');
        await expect(add).not.toHaveClass(/darkgreen/);
        await pages.fill('23');
        await pages.press('Tab');
        await expect(add).toHaveClass(/darkgreen/);
        await add.evaluate(button => button.classList.remove('darkgreen'));
        await excerpt.fill('An example passage');
        await excerpt.press('Tab');
        await expect(add).toHaveClass(/darkgreen/);
        await add.click();
        await expect(page.locator('#excerpts-display .repeat-item:visible').last()).toContainText('An example passage');
        console.log('Both excerpt fields highlight Add on Tab out, and Add still creates an excerpt.');
    } finally {
        await browser.close();
    }
}
main().catch(error => { console.error(error); process.exit(1); });
