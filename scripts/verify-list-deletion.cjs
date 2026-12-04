const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');

async function createList(request, name, seeds) {
    const response = await request.post('/people/openlibrary/lists.json', { data: { name, seeds } });
    assert(response.ok(), 'List creation failed: ' + await response.text());
    return (await response.json()).key;
}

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

        const edition = '/books/OL23269118M';
        const subject = 'subject:fantasy';
        const key = await createList(context.request, 'Native removal verification', [{ key: edition }, subject]);
        const page = await context.newPage();
        const view = await page.goto(key);
        assert.equal(view.status(), 200);
        const count = page.locator('#list-items-count');
        const editionRow = page.locator(`#listResults [data-seed-key="${edition}"]`);
        const subjectRow = page.locator(`#listResults [data-seed-key="${subject}"]`);
        await expect(count).toHaveText('2 items');

        async function openRemove(row) {
            await row.locator('.listDelete a').click();
            await expect(page.getByRole('alertdialog', { name: 'Remove from this list?' })).toBeVisible();
            await expect(page.locator('ol-dialog').getByText('This item will be removed from the list.')).toBeVisible();
        }
        const seedEndpoint = '**' + key + '/seeds.json';
        await page.route(seedEndpoint, route => route.fulfill({ status: 500, json: { error: 'Simulated failure' } }));
        await openRemove(editionRow);
        await page.getByRole('button', { name: 'Remove', exact: true }).click();
        await expect(page.getByText('Something went wrong. Please try again.')).toBeVisible();
        await expect(editionRow).toHaveCount(1);
        await expect(count).toHaveText('2 items');
        await page.unroute(seedEndpoint);

        await openRemove(subjectRow);
        const subjectPost = page.waitForResponse(resp => resp.url().endsWith(key + '/seeds.json') && resp.request().method() === 'POST');
        await page.getByRole('button', { name: 'Remove', exact: true }).click();
        const removed = await subjectPost;
        assert(removed.ok(), 'Subject removal failed: ' + await removed.text());
        assert.deepEqual(removed.request().postDataJSON(), { remove: [subject] });
        await expect(subjectRow).toHaveCount(0);
        await expect(count).toHaveText('1 item');
        await expect(count).toHaveAttribute('data-seed-count', '1');

        await editionRow.locator('.listDelete a').click();
        await expect(page.getByRole('alertdialog', { name: 'Delete this list?' })).toBeVisible();
        await expect(page.locator('ol-dialog').getByText('This is the last item in the list.')).toBeVisible();
        const lastDelete = page.waitForResponse(resp => resp.url().endsWith(key + '/delete.json') && resp.request().method() === 'POST');
        await page.getByRole('button', { name: 'Delete list', exact: true }).click();
        assert((await lastDelete).ok());
        assert.equal((await context.request.get(key + '.json')).status(), 404);

        const myList = await createList(context.request, 'Whole-list removal verification', [{ key: edition }]);
        await page.goto('/people/openlibrary/lists');
        await page.locator(`#listResults [data-list-key="${myList}"] .listDelete a`).click();
        await expect(page.getByRole('alertdialog', { name: 'Delete this list?' })).toBeVisible();
        await expect(page.locator('ol-dialog').getByText('This cannot be undone.')).toBeVisible();
        const deleteList = page.waitForResponse(resp => resp.url().endsWith(myList + '/delete.json') && resp.request().method() === 'POST');
        await page.getByRole('button', { name: 'Delete list', exact: true }).click();
        assert((await deleteList).ok());
        assert.equal((await context.request.get(myList + '.json')).status(), 404);
        console.log('Verified failed seed POST, real subject removal, count update, last-seed warning, and My Lists deletion.');
    } finally {
        await browser.close();
    }
}
main().catch(error => { console.error(error); process.exit(1); });
