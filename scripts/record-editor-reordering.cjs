const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');

const build = process.argv[2];
const size = { width: 1920, height: 1080 };
const baseURL = process.env.OL_BASE_URL;
const records = [
    { key: '/works/OL13101191W', note: 'Alice’s Adventures in Wonderland' },
    { key: '/works/OL20600W', note: 'Gulliver’s Travels' },
    { key: '/works/OL118420W', note: 'Flatland' }
];

async function expectOrder(list, records) {
    const keys = list.locator('[name^="seeds--"][name$="--thing--key"]');
    const notes = list.locator('textarea[name^="seeds--"][name$="--notes"]');
    await expect.poll(() => keys.evaluateAll(inputs => inputs.map(input => input.value))).toEqual(records.map(record => record.key));
    await expect.poll(() => notes.evaluateAll(inputs => inputs.map(input => input.value))).toEqual(records.map(record => record.note));
    await expect(list.locator('.mia__index')).toHaveText(['≡ #1', '≡ #2', '≡ #3']);
}

async function main() {
    assert(['before', 'after'].includes(build));
    assert.equal(baseURL, 'http://127.0.0.1:8080');
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext({ baseURL, viewport: size, recordVideo: { dir: 'recording/raw', size } });
        await context.route(url => url.origin !== baseURL, route => route.abort());
        const login = await context.request.post('/account/login', {
            form: { username: 'openlibrary@example.com', password: 'openlibrary' }, maxRedirects: 0
        });
        assert.equal(login.status(), 303);
        assert(!login.headers().location.includes('/account/login'));

        const form = { name: 'Reading list', description: 'Three books to read next' };
        records.forEach(({ key, note }, index) => {
            form[`seeds--${index}--thing--key`] = key;
            form[`seeds--${index}--notes`] = note;
        });
        const create = await context.request.post('/people/openlibrary/lists/add', { form, maxRedirects: 0 });
        assert.equal(create.status(), 303);
        const listPath = new URL(create.headers().location, baseURL).pathname;
        assert.match(listPath, /^\/people\/openlibrary\/lists\/OL\d+L$/);

        const page = await context.newPage();
        const video = page.video();
        const url = listPath + '/edit';
        const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
        assert.equal(response.status(), 200);
        const editPath = new URL(page.url()).pathname;
        assert(editPath.endsWith('/edit'));
        const list = page.locator('#list-edit');
        const rows = list.locator('.mia__input');
        await expectOrder(list, records);

        const source = rows.nth(1).locator('.mia__reorder');
        const target = rows.first();
        await expect(source).toHaveCSS('cursor', build === 'before' ? 'move' : 'grab');
        await target.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await page.waitForTimeout(900);
        const start = await source.boundingBox();
        const end = await target.boundingBox();
        assert(start && end);
        const x = Math.round(start.x + start.width / 2);
        const y1 = Math.round(start.y + start.height / 2);
        const y2 = Math.round(end.y + end.height * 0.23);
        assert(y1 < size.height - 56 && y2 > 56);
        await page.mouse.move(x, y1);
        await page.waitForTimeout(320);
        await page.mouse.down();
        for (let step = 1; step <= 12; step++) {
            await page.mouse.move(x, y1 + (y2 - y1) * step / 12);
            await page.waitForTimeout(32);
        }
        if (build === 'after') await expect(target).toHaveClass(/mia__drop-before/);
        await page.waitForTimeout(570);
        await page.mouse.up();
        await expectOrder(list, [records[1], records[0], records[2]]);
        await page.waitForTimeout(550);

        const move = rows.last().getByRole('button', { name: 'Move...' });
        page.once('dialog', dialog => dialog.accept('2'));
        await move.press('Enter');
        await expect(rows.nth(1).getByRole('button', { name: 'Move...' })).toBeFocused();
        const expected = [records[1], records[2], records[0]];
        await expectOrder(list, expected);
        await page.waitForTimeout(550);
        await Promise.all([
            page.waitForURL(result => result.pathname === editPath.slice(0, -'/edit'.length), { waitUntil: 'domcontentloaded' }),
            list.locator('button[name="_save"]').click()
        ]);
        await page.waitForTimeout(575);
        const reopened = await page.goto(editPath, { waitUntil: 'domcontentloaded' });
        assert.equal(reopened.status(), 200);
        await expectOrder(list, expected);
        await rows.first().evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await page.waitForTimeout(1350);
        console.log(build + ' recorded with drag, keyboard reorder, and saved order verified.');
        await context.close();
        await video.saveAs(`recording/${build}.webm`);
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
