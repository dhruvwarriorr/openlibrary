const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');

async function record(version) {
    assert(['before', 'after'].includes(version));
    const baseURL = process.env.OL_BASE_URL;
    assert.equal(new URL(baseURL).origin, 'http://127.0.0.1:8080');
    const browser = await chromium.launch();
    try {
        const size = { width: 1920, height: 1080 };
        const context = await browser.newContext({
            baseURL,
            viewport: size,
            recordVideo: { dir: 'recording', size },
        });
        await context.route('https://archive.org/**', route => route.abort());
        // Compose's development auth mock accepts any nonempty password.
        const login = await context.request.post('/account/login', {
            form: { username: 'openlibrary@example.com', password: randomUUID() },
            maxRedirects: 0,
        });
        assert.equal(login.status(), 303);
        assert(!login.headers().location.includes('/account/login'));

        const edition = 'OL23269118M';
        const catalog = await context.request.get(`/books/${edition}.json`);
        assert(catalog.ok());
        const { works } = await catalog.json();
        const endpoint = works[0].key + '/notes.json';
        const workText = 'I liked the illustrations.';
        const editionText = 'This edition has illustrations by Peter Newell.';
        for (const multipart of [{ notes: workText }, { notes: editionText, edition_id: edition }]) {
            const response = await context.request.post(endpoint, { multipart });
            assert(response.ok());
        }

        const page = await context.newPage();
        page.setDefaultTimeout(12_000);
        const response = await page.goto('/people/openlibrary/books/notes');
        assert.equal(response.status(), 200);
        const rows = page.locator('.notes-list-item');
        await expect(rows).toHaveCount(2);
        const workNote = rows.first();
        const editionNote = rows.last();
        const textarea = workNote.locator('textarea');
        await expect(textarea).toHaveValue(workText);
        await expect(editionNote.locator('textarea')).toHaveValue(editionText);
        await page.waitForTimeout(1500);

        async function post(click) {
            const [result] = await Promise.all([
                page.waitForResponse(result => result.url().endsWith(endpoint) && result.request().method() === 'POST'),
                click(),
            ]);
            assert(result.ok());
            return result;
        }

        const addition = ' Revisit chapter three.';
        await textarea.click();
        await textarea.press('Control+End');
        await textarea.pressSequentially(addition, { delay: 42 });
        await expect(textarea).toHaveValue(workText + addition);
        await page.waitForTimeout(450);
        const save = workNote.getByRole('button', { name: 'Save Note' });
        await save.hover();
        const saved = await post(() => save.click());
        assert.equal((await saved.json()).success, 'note added');
        await expect(page.getByText('Update successful!', { exact: true })).toBeVisible();
        await page.waitForTimeout(1600);

        async function remove(row) {
            const button = row.getByRole('button', { name: 'Delete Note' });
            await button.hover();
            await page.waitForTimeout(450);
            const result = await post(async () => {
                const prompt = page.waitForEvent('dialog');
                const clicked = button.click();
                const dialog = await prompt;
                const message = dialog.message();
                await dialog.accept();
                await clicked;
                assert.equal(message, 'Really delete this book note?');
            });
            assert.equal((await result.json()).success, 'removed note');
        }

        await remove(editionNote);
        await page.evaluate(() => window.scrollTo(0, 0));
        await expect(rows).toHaveCount(1);
        await expect(textarea).toHaveValue(workText + addition);
        await expect(page.locator('.main-list-item')).toHaveCount(1);
        await page.waitForTimeout(1400);

        await remove(workNote);
        await page.evaluate(() => window.scrollTo(0, 0));
        await expect(rows).toHaveCount(0);
        await expect(page.getByText('No notes found.', { exact: true })).toBeInViewport();
        await page.waitForTimeout(2200);

        const video = page.video();
        await context.close();
        await video.saveAs(`recording/${version}.webm`);
    } finally {
        await browser.close();
    }
}

record(process.argv[2]).catch(error => { console.error(error); process.exitCode = 1; });
