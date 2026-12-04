const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');

async function main() {
    const baseURL = process.env.OL_BASE_URL;
    assert.equal(new URL(baseURL).origin, 'http://127.0.0.1:8080');
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext({ baseURL });
        await context.route('https://archive.org/**', route => route.abort());
        // The Compose mock accepts any nonempty password for the seeded patron.
        const login = await context.request.post('/account/login', {
            form: { username: 'openlibrary@example.com', password: randomUUID() },
            maxRedirects: 0,
        });
        assert.equal(login.status(), 303);
        assert(!login.headers().location.includes('/account/login'));

        const edition = 'OL23269118M';
        const editionResponse = await context.request.get(`/books/${edition}.json`);
        assert(editionResponse.ok());
        const editionRecord = await editionResponse.json();
        const endpoint = editionRecord.works[0].key + '/notes.json';
        for (const multipart of [{ notes: 'Seeded work note' }, { notes: 'Seeded edition note', edition_id: edition }]) {
            const result = await context.request.post(endpoint, { multipart });
            assert.equal(result.status(), 200);
        }

        const page = await context.newPage();
        const response = await page.goto('/people/openlibrary/books/notes');
        assert.equal(response.status(), 200);
        const workNote = page.locator('.book-note[data-edition-id="-1"]');
        const editionNote = page.locator('.book-note[data-edition-id="23269118"]');
        await expect(editionNote.locator('textarea')).toHaveValue('Seeded edition note');
        await expect(workNote.locator('textarea')).toHaveValue('Seeded work note');

        function submit(click) {
            return Promise.all([
                page.waitForResponse(resp => resp.request().method() === 'POST' && resp.url().endsWith(endpoint)),
                click(),
            ]).then(([result]) => result);
        }

        for (const [row, text, editionId] of [
            [workNote, 'Updated work note', undefined],
            [editionNote, 'Updated edition note', edition],
        ]) {
            await row.locator('textarea').fill(text);
            const result = await submit(() => row.getByRole('button', { name: 'Save Note' }).click());
            assert(result.ok());
            const request = result.request();
            assert.match(request.headers()['content-type'], /^multipart\/form-data; boundary=/);
            const form = request.postData();
            assert(form.includes(text));
            assert.equal(form.includes('name="edition_id"'), Boolean(editionId));
            if (editionId) assert(form.includes(editionId));
            await expect(page.getByText('Update successful!', { exact: true }).last()).toBeVisible();
            await page.reload();
            await expect(row.locator('textarea')).toHaveValue(text);
        }

        async function deleteNote(row, shouldAccept) {
            const dialogPromise = page.waitForEvent('dialog');
            const click = row.getByRole('button', { name: 'Delete Note' }).click();
            const dialog = await dialogPromise;
            assert.equal(dialog.message(), 'Really delete this book note?');
            if (shouldAccept) {
                await dialog.accept();
            } else {
                await dialog.dismiss();
            }
            await click;
        }

        await deleteNote(editionNote, false);
        await expect(editionNote.locator('textarea')).toHaveValue('Updated edition note');

        const editionRemoval = await submit(() => deleteNote(editionNote, true));
        assert.equal((await editionRemoval.json()).success, 'removed note');
        assert(editionRemoval.request().postData().includes(edition));
        assert(!editionRemoval.request().postData().includes('name="notes"'));
        await expect(editionNote).toHaveCount(0);
        await expect(page.locator('.main-list-item')).toHaveCount(1);
        await expect(workNote.locator('textarea')).toHaveValue('Updated work note');

        const workRemoval = await submit(() => deleteNote(workNote, true));
        assert.equal((await workRemoval.json()).success, 'removed note');
        assert(!workRemoval.request().postData().includes('name="edition_id"'));
        await expect(page.locator('.main-list-item')).toHaveCount(0);
        await expect(page.getByText('No notes found.', { exact: true })).toBeVisible();
        await page.reload();
        await expect(page.getByText('No notes found.', { exact: true })).toBeVisible();
        console.log('Verified work and edition edits, cancellation, both deletions, and the persisted empty state.');
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
