const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { expect } = require('@playwright/test');
const { chromium } = require('playwright');

async function record(version) {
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
        // The Compose mock accepts any nonempty password for the seeded patron.
        const login = await context.request.post('/account/login', {
            form: { username: 'openlibrary@example.com', password: randomUUID() },
            maxRedirects: 0,
        });
        assert.equal(login.status(), 303);
        assert(!login.headers().location.includes('/account/login'));

        const edition = '/books/OL23269118M';
        const subject = 'subject:fantasy';
        const list = await context.request.post('/people/openlibrary/lists.json', {
            data: { name: 'List removal demo', seeds: [{ key: edition }, subject] },
        });
        assert(list.ok(), 'List creation failed: ' + await list.text());
        const { key } = await list.json();
        const page = await context.newPage();
        page.setDefaultTimeout(10_000);
        const response = await page.goto(key);
        assert.equal(response.status(), 200);
        const subjectRow = page.locator(`#listResults [data-seed-key="${subject}"]`);
        const editionRow = page.locator(`#listResults [data-seed-key="${edition}"]`);
        const count = page.locator('#list-items-count');
        const sidebarCount = page.locator('.list-overflow a').filter({ hasText: 'List removal demo' }).locator('.li-count');
        const subjectRemove = subjectRow.locator('.listDelete a');
        await expect(subjectRemove).toBeVisible();
        await expect(editionRow).toBeVisible();
        if (version === 'after') {
            await expect(count).toHaveText('2 items');
            await expect(sidebarCount).toHaveText('2');
        } else {
            await expect(count).toHaveCount(0);
        }

        await page.waitForTimeout(1300);
        await subjectRemove.hover();
        await page.waitForTimeout(450);
        await subjectRemove.click();
        const removeDialog = page.getByRole('alertdialog', { name: 'Remove from this list?' });
        await expect(removeDialog).toBeVisible();
        const removeButton = page.getByRole('button', { name: 'Remove', exact: true });
        await page.waitForTimeout(1500);
        await removeButton.hover();
        await page.waitForTimeout(500);
        const [removed] = await Promise.all([
            page.waitForResponse(result => result.url().endsWith(key + '/seeds.json') && result.request().method() === 'POST'),
            removeButton.click(),
        ]);
        assert(removed.ok(), 'Subject removal failed: ' + await removed.text());
        assert.deepEqual(removed.request().postDataJSON(), { remove: [subject] });
        await expect(subjectRow).toHaveCount(0);
        if (version === 'after') {
            await expect(count).toHaveText('1 item');
            await expect(sidebarCount).toHaveText('1');
        }

        await page.waitForTimeout(1800);
        const editionRemove = editionRow.locator('.listDelete a');
        await editionRemove.hover();
        await page.waitForTimeout(450);
        await editionRemove.click();
        const deleteDialog = page.getByRole('alertdialog', { name: 'Delete this list?' });
        await expect(deleteDialog).toBeVisible();
        await expect(page.locator('ol-dialog').getByText('This is the last item in the list.')).toBeVisible();
        await page.waitForTimeout(2300);

        const video = page.video();
        await context.close();
        await video.saveAs(`recording/${version}.webm`);
    } finally {
        await browser.close();
    }
}

record(process.argv[2]).catch(error => {
    console.error(error);
    process.exitCode = 1;
});
