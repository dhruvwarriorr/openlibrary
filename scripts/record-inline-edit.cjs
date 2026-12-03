const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');

async function main() {
    const version = process.argv[2];
    const browser = await chromium.launch();
    const size = { width: 1920, height: 1080 };
    try {
        const context = await browser.newContext({ baseURL: process.env.OL_BASE_URL, viewport: size, recordVideo: { dir: 'recording', size } });
        await context.route('https://archive.org/**', route => route.abort());
        const login = await context.request.post('/account/login', {
            form: { username: 'openlibrary@example.com', password: 'openlibrary' },
            maxRedirects: 0
        });
        assert.equal(login.status(), 303);
        assert(!login.headers().location.includes('/account/login'));
        const page = await context.newPage();
        const video = page.video();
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
            if (version === 'after') await expect(block).toHaveAttribute('hidden', '');
            await expect(block).toBeHidden();
        }

        await group.evaluate(element => element.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(900);
        await no.focus();
        await page.keyboard.press('ArrowDown');
        await expect(yes).toBeChecked();
        for (const block of [title, language]) await expect(block).toBeVisible();
        await title.locator('input').fill('Original edition title');
        await page.waitForTimeout(1100);
        await no.check();
        for (const block of [title, language]) await expect(block).toBeHidden();
        const value = await page.locator('#addWork').evaluate(form => new FormData(form).get('edition--translation_of'));
        assert.equal(value, 'Original edition title');
        await page.waitForTimeout(650);
        await yes.check();
        await expect(title.locator('input')).toHaveValue('Original edition title');
        await page.waitForTimeout(950);
        console.log('Both translation blocks start hidden, follow keyboard and pointer changes, and preserve form data.');

        await page.getByRole('tab', { name: 'Work Details' }).click();
        const pages = page.locator('#excerpts-pages');
        const excerpt = page.locator('#excerpts-excerpt');
        const add = page.locator('#repeat-exc');
        await expect(add).not.toHaveClass(/darkgreen/);
        await page.locator('#addexcerpts').evaluate(element => element.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(700);
        await pages.fill('23');
        await pages.press('Tab');
        await expect(add).toHaveClass(/darkgreen/);
        await page.waitForTimeout(550);
        await add.evaluate(button => button.classList.remove('darkgreen'));
        await excerpt.fill('An example passage');
        await excerpt.press('Tab');
        await expect(add).toHaveClass(/darkgreen/);
        await page.waitForTimeout(650);
        await add.click();
        await expect(page.locator('#excerpts-display .repeat-item:visible').last()).toContainText('An example passage');
        console.log('Both excerpt fields highlight Add on Tab out, and Add still creates an excerpt.');
        await page.waitForTimeout(1150);
        await context.close();
        await video.saveAs('recording/' + version + '.webm');
    } finally {
        await browser.close();
    }
}
main().catch(error => { console.error(error); process.exit(1); });
