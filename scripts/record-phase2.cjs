const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');

const [scope, version] = process.argv.slice(2);
const pause = (page, ms = 1300) => page.waitForTimeout(ms);

async function login(context) {
    const result = await context.request.post('/account/login', {
        form: { username: 'openlibrary@example.com', password: randomUUID() },
        maxRedirects: 0
    });
    assert.equal(result.status(), 303);
    assert(!result.headers().location.includes('/account/login'));
}

async function reviews(context, page) {
    const endpoint = '/works/OL13101191W/observations';
    const seed = async name => {
        const result = await context.request.post(endpoint, { data: { observation: { Mood: name }, action: 'add' } });
        assert(result.ok(), await result.text());
    };
    await seed('Hopeful');
    await page.goto('/people/openlibrary/books/observations');
    const list = page.locator('.observations-list').first();
    await expect(list).toContainText('Hopeful');
    await pause(page);
    await page.getByText('Update Reviews', { exact: true }).first().click();
    const dialog = page.locator('.observations-modal ol-dialog').first();
    await expect(dialog).toHaveJSProperty('open', true);
    await pause(page);
    await seed('Sad');
    await list.evaluate(element => element.addEventListener('contentReload', () => console.log('Review contentReload triggered')));
    await dialog.evaluate(element => element.addEventListener('ol-after-close', event => {
        console.log('Review close event:', event.target === element, element.dataset.reloadId);
    }));
    const reload = page.waitForResponse(response => new URL(response.url()).pathname.replace(/\/$/, '') === endpoint && response.request().method() === 'GET');
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    assert((await reload).ok());
    await expect(list).toContainText('Hopeful');
    await expect(list).toContainText(/sad/i);
    await pause(page);
    const deleted = page.waitForResponse(response => response.url().endsWith(endpoint) && response.request().method() === 'DELETE');
    await page.locator('.delete-observations-button').first().click();
    const result = await deleted;
    assert(result.ok(), `Delete returned ${result.status()}: ${(await result.text()).slice(0, 200)}`);
    await expect(list).toHaveText('No observations for this work.');
    await pause(page, 1800);
}

async function loginDemo(_context, page) {
    await page.route('**/account/login', async route => {
        if (route.request().method() === 'POST') await pause(page, 1000);
        await route.continue();
    });
    await page.goto('/account/login');
    await page.locator('input[name=username]').fill('nobody@example.com');
    await page.locator('input[name=password]').fill('bad_password');
    await pause(page);
    await page.locator('button[name=login]').click();
    await expect(page.locator('.flash-messages .error')).toBeVisible();
    await pause(page, 1600);
    await page.locator('input[name=username]').fill('openlibrary@example.com');
    await page.locator('input[name=password]').fill(randomUUID());
    await page.locator('button[name=login]').click();
    await page.waitForURL(/\/people\/[^/]+\/books/);
    await pause(page, 1800);
}

async function signup(_context, page) {
    await page.goto('/account/create');
    const name = page.locator('form[name=signup] #username');
    await expect(name).toBeVisible();
    await pause(page);
    await name.pressSequentially('openlibrary', { delay: 65 });
    await expect(page.locator('#userUrl')).toHaveText('openlibrary');
    const validation = page.waitForResponse(response => response.url().includes('/account/validate?username=openlibrary'));
    await name.press('Tab');
    assert((await validation).ok());
    await expect(page.locator('#usernameMessage')).toHaveText('Username unavailable');
    await pause(page, 2100);
}

async function authorMerge(_context, page) {
    await page.goto('/authors/merge?records=OL2250A,OL6860521A');
    const rows = page.locator('.entry.author');
    await expect(rows).toHaveCount(2);
    const a = rows.first(), b = rows.last();
    await expect(a).toHaveClass(/master/);
    await pause(page);
    await b.getByRole('radio').click();
    await expect(b).toHaveClass(/master/);
    await a.getByRole('checkbox').click();
    await expect(a).toHaveClass(/mergeSelection/);
    await pause(page);
    await page.locator('#save').click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await pause(page, 1800);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(b.getByRole('radio')).toBeChecked();
    await pause(page, 1600);
}

async function goodreads(_context, page) {
    const csv = [
        'Book Id,Title,ISBN,ISBN13,My Rating,Exclusive Shelf,Date Read',
        '1,Seeded book,0760701059,,4,read,2025/03/09',
        '2,Custom shelf title,1452402450,,0,custom,',
        '3,Missing ISBN title,,,0,to-read,'
    ].join('\n');
    await page.goto('/account/import');
    await page.locator('#csv-input').setInputFiles({ name: 'goodreads.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await page.locator('#load-books-btn').click();
    const submit = page.locator('.import-submit');
    await expect(submit).toHaveValue('Import 2 Books');
    await pause(page);
    const custom = page.getByRole('row').filter({ hasText: 'Custom shelf title' }).getByRole('checkbox');
    await custom.uncheck();
    await expect(submit).toHaveValue('Import 1 Book');
    await pause(page, 700);
    await custom.check();
    await submit.click();
    await expect(page.getByText('Custom shelves are not supported')).toBeVisible();
    await expect(page.getByText('No ISBN', { exact: true })).toBeVisible();
    if (version === 'after') {
        await expect(page.getByText('Imported', { exact: true })).toBeVisible();
        await expect(page.getByRole('link', { name: 'Go to your Reading Log' })).toBeVisible();
    }
    await pause(page, 2300);
}

async function main() {
    const baseURL = process.env.OL_BASE_URL;
    assert.equal(new URL(baseURL).origin, 'http://127.0.0.1:8080');
    const browser = await chromium.launch();
    try {
        const size = { width: 1920, height: 1080 };
        const context = await browser.newContext({ baseURL, viewport: size, recordVideo: { dir: 'recording', size } });
        await context.route('https://archive.org/**', route => route.abort());
        if (!['login', 'signup'].includes(scope)) await login(context);
        const page = await context.newPage();
        page.setDefaultTimeout(12_000);
        page.on('pageerror', error => console.error(error));
        page.on('console', message => {
            if (message.text().startsWith('Review ')) console.log(message.text());
        });
        page.on('requestfailed', request => {
            if (request.url().includes('/observations')) console.log(request.method(), new URL(request.url()).pathname, request.failure()?.errorText);
        });
        const flows = { reviews, login: loginDemo, signup, 'author-merge': authorMerge, goodreads };
        await flows[scope](context, page);
        const video = page.video();
        await context.close();
        await video.saveAs(`recording/${version}.webm`);
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
