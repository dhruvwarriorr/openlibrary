const assert = require('node:assert/strict');
const { chromium, devices } = require('playwright');
const { expect } = require('@playwright/test');

const baseURL = process.env.OL_BASE_URL;
const fixtureWorks = [
    { key: '/works/OL13101191W', name: "Alice's Adventures in Wonderland" },
    { key: '/works/OL20600W', name: "Gulliver's Travels" },
    { key: '/works/OL118420W', name: 'Flatland' }
].map(work => ({ ...work, title: work.name, full_title: work.name, author_name: [], edition_count: 1 }));

async function go(page, url) {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    assert.equal(response.status(), 200);
}

async function choose(page, field, value) {
    await expect(field).toHaveAttribute('role', 'combobox');
    await field.fill(value);
    await expect(field).toHaveAttribute('aria-controls', /^catalog-options-\d+$/);
    const listId = await field.getAttribute('aria-controls');
    await page.locator(`[id=${JSON.stringify(listId)}]`).getByRole('option').filter({ hasText: value }).click();
    await expect(field).toHaveValue(value);
}

async function assertValues(fields, expected) {
    await expect.poll(() => fields.evaluateAll(inputs => inputs.map(input => input.value))).toEqual(expected);
}

async function drag(page, rows, from, to, touchSession) {
    const source = rows.nth(from).locator('.mia__reorder');
    const target = rows.nth(to);
    const next = to < from ? target : to + 1 < await rows.count() ? rows.nth(to + 1) : null;
    const marker = next || target;
    const markerClass = next ? /mia__drop-before/ : /mia__drop-after/;
    await source.evaluate(element => {
        document.activeElement?.blur();
        element.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    const start = await source.boundingBox();
    const end = await target.boundingBox();
    assert(start && end);
    const x = Math.round(start.x + start.width / 2);
    let y1 = Math.round(start.y + start.height / 2);
    let y2 = Math.round(end.y + end.height * (to < from ? 0.22 : 0.78));
    const viewport = await page.evaluate(() => ({ height: innerHeight, width: innerWidth }));
    const scroll = await page.evaluate(offset => {
        const initial = window.scrollY;
        window.scrollBy({ top: offset, behavior: 'instant' });
        return window.scrollY - initial;
    }, Math.round((y1 + y2 - viewport.height) / 2));
    y1 -= scroll;
    y2 -= scroll;
    console.log('Dragging row', { from, to, touch: Boolean(touchSession), x, y1, y2, viewport });
    assert(y1 > 0 && y1 < viewport.height && y2 > 0 && y2 < viewport.height && x > 0 && x < viewport.width,
        JSON.stringify({ x, y1, y2, viewport }));
    if (touchSession) {
        await expect(source).toHaveCSS('touch-action', 'none');
        const send = (type, touchPoints = []) => touchSession.send('Input.dispatchTouchEvent', { type, touchPoints });
        await send('touchStart', [{ x, y: y1 }]);
        for (let step = 1; step <= 8; step++) {
            await send('touchMove', [{ x, y: Math.round(y1 + (y2 - y1) * step / 8) }]);
        }
        await expect(marker).toHaveClass(markerClass);
        await send('touchEnd');
    } else {
        await page.mouse.move(x, y1);
        await page.mouse.down();
        await page.mouse.move(x, y2, { steps: 8 });
        await expect(marker).toHaveClass(markerClass);
        await page.mouse.up();
    }
    await expect(page.locator('.mia__dragging, .mia__drop-before, .mia__drop-after')).toHaveCount(0);
}

async function save(page, form, button) {
    const action = await form.evaluate(element => new URL(element.action).pathname);
    await button.click();
    await page.waitForURL(url => url.pathname !== action, { waitUntil: 'domcontentloaded' });
}

async function main() {
    assert.equal(baseURL, 'http://127.0.0.1:8080');
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: 'chromium', baseURL });
        await context.route(url => url.origin !== baseURL, route => route.abort());
        const login = await context.request.post('/account/login', {
            form: { username: 'openlibrary@example.com', password: 'openlibrary' },
            maxRedirects: 0
        });
        assert.equal(login.status(), 303);
        assert(!login.headers().location.includes('/account/login'));
        const replies = {
            '/languages/_autocomplete': [{ name: 'English', key: '/languages/eng' }, { name: 'French', key: '/languages/fre' }],
            '/authors/_autocomplete': [],
            '/series/_autocomplete': [],
            '/works/_autocomplete': fixtureWorks
        };
        await context.route(url => Object.hasOwn(replies, url.pathname), route => {
            const url = new URL(route.request().url());
            const term = url.searchParams.get('q').toLowerCase();
            return route.fulfill({ json: replies[url.pathname].filter(record => record.name.toLowerCase().includes(term)) });
        });
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const touch = await context.newCDPSession(page);
        const editionUrl = '/books/OL23269118M?m=edit';
        await go(page, editionUrl);
        const edit = page.locator('#addWork');
        const editionTab = page.locator('ol-tabs a[slot="tab"][href="#edition"]');
        const workTab = page.getByRole('tab', { name: 'Work Details' });
        await editionTab.click();
        const languageName = index => edit.locator(`[name="languages--${index}"]`);
        const languages = edit.locator('.multi-input-autocomplete--language').filter({ has: page.locator('[name="languages--0"]') });
        await choose(page, languageName(0), 'English');
        await languages.locator('.mia__add').click();
        await choose(page, languageName(1), 'French');
        await drag(page, languages.locator('.mia__input'), 1, 0, touch);
        const languageKeys = edit.locator('[name^="edition--languages--"][name$="--key"]');
        await assertValues(languageKeys, ['/languages/fre', '/languages/eng']);

        await workTab.click();
        const authors = edit.locator('.multi-input-autocomplete--author');
        const authorInputs = authors.locator('.ac-input__visible');
        await expect(authorInputs.first()).toHaveValue('Lewis Carroll');
        await authors.locator('.mia__add').click();
        await choose(page, authorInputs.last(), 'New Reordered Author');
        await drag(page, authors.locator('.mia__input'), 1, 0);
        await assertValues(authorInputs, ['New Reordered Author', 'Lewis Carroll']);

        const series = edit.locator('.multi-input-autocomplete--series');
        const seriesInputs = series.locator('.ac-input__visible');
        const seriesPositions = series.locator('[name$="--position"]');
        await choose(page, seriesInputs.first(), 'First Reorder Series');
        await seriesPositions.first().fill('11');
        await series.locator('.mia__add').click();
        await choose(page, seriesInputs.last(), 'Second Reorder Series');
        await seriesPositions.last().fill('22');
        await drag(page, series.locator('.mia__input'), 1, 0);
        await assertValues(seriesInputs, ['Second Reorder Series', 'First Reorder Series']);
        await assertValues(seriesPositions, ['22', '11']);
        await save(page, edit, edit.locator('button[name="_save"]'));

        await go(page, editionUrl);
        await editionTab.click();
        await assertValues(languageKeys, ['/languages/fre', '/languages/eng']);
        await workTab.click();
        await assertValues(authorInputs, ['New Reordered Author', 'Lewis Carroll']);
        await assertValues(seriesInputs, ['Second Reorder Series', 'First Reorder Series']);
        await assertValues(seriesPositions, ['22', '11']);
        console.log('Edition languages, authors and series saved and reopened in the dragged order.');

        await go(page, '/people/openlibrary/lists/add');
        const list = page.locator('#list-edit');
        const seeds = list.locator('.multi-input-autocomplete--seeds');
        const seedRows = seeds.locator('.mia__input');
        const seedKeys = list.locator('[name^="seeds--"][name$="--thing--key"]');
        const notes = list.locator('textarea[name^="seeds--"][name$="--notes"]');
        await list.locator('[name="name"]').fill('Editor Reordering Check');
        for (const [index, work] of fixtureWorks.entries()) {
            if (index) await seeds.locator('.mia__add').click();
            await choose(page, seedRows.nth(index).locator('.ac-input__visible'), work.name);
            await notes.nth(index).fill(`Note ${index + 1}`);
        }
        await drag(page, seedRows, 0, 1, touch);
        await assertValues(seedKeys, [fixtureWorks[1].key, fixtureWorks[0].key, fixtureWorks[2].key]);
        const move = seedRows.last().getByRole('button', { name: 'Move...' });
        page.once('dialog', dialog => dialog.accept('1'));
        await move.press('Enter');
        await expect(seedRows.first().getByRole('button', { name: 'Move...' })).toBeFocused();
        const expectedSeeds = [fixtureWorks[2].key, fixtureWorks[1].key, fixtureWorks[0].key];
        await assertValues(seedKeys, expectedSeeds);
        await assertValues(notes, ['Note 3', 'Note 2', 'Note 1']);
        await expect(seeds.locator('.mia__index')).toHaveText(['≡ #1', '≡ #2', '≡ #3']);
        await save(page, list, list.getByRole('button', { name: 'Create new list' }));
        const listPath = new URL(page.url()).pathname.match(/^\/people\/openlibrary\/lists\/OL\d+L/)[0];
        await go(page, `${listPath}/edit`);
        await assertValues(seedKeys, expectedSeeds);
        await assertValues(notes, ['Note 3', 'Note 2', 'Note 1']);
        console.log('Touch drag and keyboard Move preserved list seed order and notes after reopening.');

        await go(page, '/series/add');
        await expect(page.locator('.mia__reorder').first()).toBeHidden();
        await expect(page.locator('.mia__move').first()).toBeHidden();
        await expect(page.locator('[name="seeds--0--position"]')).toBeVisible();

        await go(page, '/books/add');
        const add = page.locator('#addbook');
        const addAuthors = add.locator('.multi-input-autocomplete--author');
        await choose(page, addAuthors.locator('.ac-input__visible').first(), 'First Add Book Author');
        await addAuthors.locator('.mia__add').click();
        await choose(page, addAuthors.locator('.ac-input__visible').last(), 'Second Add Book Author');
        await drag(page, addAuthors.locator('.mia__input'), 1, 0, touch);
        await add.locator('#title').fill('Book ordering browser test');
        await add.locator('#publisher').fill('Example Publisher');
        await add.locator('#publish_date').fill('2020');
        const [request] = await Promise.all([
            page.waitForRequest(req => req.method() === 'POST' && new URL(req.url()).pathname === '/books/add'),
            save(page, add, add.locator('button[name="_save"]'))
        ]);
        const fields = new URLSearchParams(request.postData());
        assert.equal(fields.get('author_names--0'), 'Second Add Book Author');
        assert.equal(fields.get('author_names--1'), 'First Add Book Author');
        assert.equal(fields.get('authors--0--author--key'), '__new__');
        assert.equal(fields.get('authors--1--author--key'), '__new__');
        assert.equal(new URL(page.url()).searchParams.get('mode'), 'add-work');
        await workTab.click();
        await assertValues(authorInputs, ['Second Add Book Author', 'First Add Book Author']);
        console.log('Add a Book submitted and saved its authors in the touch-dragged order.');
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
