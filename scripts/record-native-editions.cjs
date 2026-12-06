const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');
const baseURL = process.env.OL_BASE_URL;
const build = process.argv[2];
const native = build === 'after';
const size = { width: 1920, height: 1080 };
const work = '/works/OL54120W?mode=all';
const editionKey = 'OL2407849M';

async function main() {
    assert.equal(baseURL, 'http://127.0.0.1:8080');
    assert(['before', 'after'].includes(build));
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext({ baseURL, viewport: size, recordVideo: { dir: 'recording/raw', size } });
        await context.route(url => url.origin !== baseURL && url.hostname !== 'covers.openlibrary.org', route => route.abort());
        const login = await context.request.post('/account/login', {
            form: { username: 'openlibrary@example.com', password: 'openlibrary' }, maxRedirects: 0
        });
        assert.equal(login.status(), 303);
        const group = await context.request.post('/api/save_many', {
            data: [{ key: '/usergroup/librarians', type: { key: '/type/usergroup' }, members: [{ key: '/people/openlibrary' }] }]
        });
        assert(group.ok());
        const edition = await context.request.get(`/books/${editionKey}.json`).then(response => response.json());
        assert.equal(edition.key, `/books/${editionKey}`);
        const change = await context.request.post('/api/save_many', {
            data: [{ ...edition, title: 'Édition de démonstration', isbn_10: ['0143038257', '0-545-01022-5'], isbn_13: ['9780306406157'] }]
        });
        assert(change.ok(), `Fixture update returned ${change.status()}`);

        const page = await context.newPage();
        page.setDefaultTimeout(12000);
        const video = page.video();
        const response = await page.goto(work, { waitUntil: 'domcontentloaded' });
        assert.equal(response.status(), 200);
        const rows = page.locator('#editions tbody td.book');
        const editionCell = rows.filter({ has: page.locator(`.cover a[href*="/books/${editionKey}"]`) });
        const search = native ? page.locator('#editions-controls input') : page.locator('#editions_filter input');
        const length = native ? page.locator('#editions-controls select') : page.locator('#editions_length select');
        const pagination = page.locator('#editions-pagination ol-pagination');
        const toolbar = page.locator('#ile-toolbar');
        await expect(toolbar).toBeAttached();
        await expect(pagination).toHaveAttribute('total-pages', '3');
        await expect(rows).toHaveCount(3);
        await search.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await page.waitForTimeout(900);

        const first = await rows.first().locator('.cover a').getAttribute('href');
        await page.locator(native ? '#editions th.read button' : '#editions th.read').click();
        await expect(rows.first().locator('.cover a')).not.toHaveAttribute('href', first);
        await page.waitForTimeout(750);
        await page.locator(native ? '#editions th.title button' : '#editions th.title').click();
        await expect(page.locator('#editions th.title')).toHaveAttribute('aria-sort', 'ascending');
        await page.waitForTimeout(750);

        for (const [query, matches] of [['edition de demonstration', native], ['0545010225', native], ['Édition de démonstration', true]]) {
            await search.fill(query);
            if (matches) {
                await expect(rows).toHaveCount(1);
                await expect(editionCell).toContainText('Édition de démonstration');
            } else {
                await expect(page.getByText('No matching records found', { exact: true })).toBeVisible();
            }
            await page.waitForTimeout(925);
        }

        await search.fill('');
        await expect(rows).toHaveCount(3);
        await rows.first().locator('.published').click();
        await pagination.locator('.pagination-item').getByText('2', { exact: true }).click();
        await expect(pagination).toHaveAttribute('current-page', '2');
        await rows.first().locator('.published').click();
        await expect(toolbar.locator('.text')).toHaveText('2 editions selected');
        await page.waitForTimeout(850);
        await length.selectOption('10');
        await expect(rows).toHaveCount(8);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(length).toHaveValue('10');
        await expect(rows).toHaveCount(8);
        await expect(page.locator('#editions .ile-selected')).toHaveCount(2);
        await length.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await page.waitForTimeout(950);

        await context.close();
        await video.saveAs(`recording/${build}.webm`);
        console.log(build + ' recording verified.');
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
