const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');

const build = process.argv[2];
const size = { width: 1920, height: 1080 };

async function select(page, field, term, value, keyboard = false) {
    await field.scrollIntoViewIfNeeded();
    await field.fill(term);
    const option = page.locator(`.ac_results:visible li[aria-label=${JSON.stringify(value)}]`);
    await expect(option).toBeVisible();
    await page.waitForTimeout(675);
    if (keyboard) {
        await field.press('ArrowDown');
        await field.press('Enter');
    } else {
        await option.click();
    }
    await page.waitForTimeout(420);
}

async function go(page, url) {
    const response = await page.goto(url, { waitUntil: 'networkidle' });
    assert.equal(response.status(), 200);
}

async function main() {
    const baseURL = process.env.OL_BASE_URL;
    assert.equal(baseURL, 'http://127.0.0.1:8080');
    assert(['before', 'after'].includes(build));
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext({ baseURL, viewport: size, recordVideo: { dir: 'recording/raw', size } });
        await context.route('https://archive.org/**', route => route.abort());
        const login = await context.request.post('/account/login', {
            form: { username: 'openlibrary@example.com', password: 'openlibrary' },
            maxRedirects: 0
        });
        assert.equal(login.status(), 303);
        assert(!login.headers().location.includes('/account/login'));
        // The seeded admin is not a member of the distinct librarian group.
        const group = await context.request.post('/api/save_many', {
            data: [{ key: '/usergroup/librarians', type: { key: '/type/usergroup' }, members: [{ key: '/people/openlibrary' }] }]
        });
        assert(group.ok(), `Could not seed the local librarian group: ${group.status()}`);
        const page = await context.newPage();
        const video = page.video();
        const editionUrl = '/books/OL23269118M?m=edit';
        await go(page, editionUrl);
        await page.waitForTimeout(650);
        const form = page.locator('#addWork');
        const existingWork = await form.locator('[name="edition--works--0--key"]').inputValue();
        const author = { name: 'Lewis Carroll', key: '/authors/OL22098A', top_work: 'Alice', work_count: 1 };
        const work = {
            key: existingWork, name: 'Alice’s Adventures in Wonderland', title: 'Alice’s Adventures in Wonderland',
            full_title: 'Alice’s Adventures in Wonderland', author_name: ['Lewis Carroll'], edition_count: 1
        };
        const replies = {
            '/languages/_autocomplete': [{ name: 'French', key: '/languages/fre' }],
            '/authors/_autocomplete': [author],
            '/series/_autocomplete': [],
            '/works/_autocomplete': [work],
            '/subjects_autocomplete': [{ name: 'Carroll, Lewis' }, { name: 'Charles, Prince' }]
        };
        await context.route(url => Object.hasOwn(replies, url.pathname), route =>
            route.fulfill({ json: replies[new URL(route.request().url()).pathname] }));
        const editionTab = page.locator('ol-tabs a[slot="tab"][href="#edition"]');
        const workTab = page.getByRole('tab', { name: 'Work Details' });
        await editionTab.click();
        await select(page, form.locator('[name="languages--0"]'), 'fre', 'French', true);
        await page.locator('#is-translation2').check();
        await select(page, form.locator('[name="translated_from--0"]'), 'fre', 'French', true);
        await expect(form.locator('[name="edition--languages--0--key"]')).toHaveValue('/languages/fre');
        await expect(form.locator('[name="edition--translated_from--0--key"]')).toHaveValue('/languages/fre');
        const workField = form.locator('[name="works--0"]');
        await expect(form.locator('.multi-input-autocomplete--works')).toHaveAttribute('data-config', /"addnew":\s*true/);
        const parent = form.locator('[name="edition--works--0--key"]');
        await select(page, workField, 'alice', '-- Move to a new work');
        await expect(parent).toHaveValue('__new__');
        await expect(page.locator('.new-work-options')).toBeVisible();
        await select(page, workField, 'alice', work.name, true);
        await expect(parent).toHaveValue(existingWork);
        await expect(page.locator('.new-work-options')).toBeHidden();
        console.log('Languages and both parent-work choices passed.');

        await workTab.click();
        const authorField = form.locator('[name="authors--0"]');
        await select(page, authorField, 'OL22098A', author.name, true);
        await expect(form.locator('[name="work--authors--0--author--key"]')).toHaveValue(author.key);
        await select(page, authorField, 'Catalog Browser Test Author', 'Catalog Browser Test Author');
        const authorKey = form.locator('[name="work--authors--0--author--key"]');
        await expect(authorKey).toHaveValue('__new__');
        const seriesField = form.locator('[name="series--0"]');
        await select(page, seriesField, 'Catalog Browser Test Series', 'Catalog Browser Test Series', true);
        const seriesKey = form.locator('[name="work--series--0--series--key"]');
        await expect(seriesKey).toHaveValue('__new__');
        let expectedPeople;
        for (const name of ['subjects', 'subject_people', 'subject_places', 'subject_times']) {
            const field = form.locator(`textarea[name="work--${name}"]`);
            const initial = await field.evaluate(element => JSON.parse(element.closest('[data-config]').dataset.config).data.length);
            const prefix = initial === 2 ? 'Example term, "Carroll, Lewis"' : '"Carroll, Lewis"';
            await select(page, field, `${prefix}, Char`, 'Charles, Prince', true);
            const expected = `${prefix}, "Charles, Prince"`;
            await expect(field).toHaveValue(`${expected}, `);
            if (name === 'subject_people') expectedPeople = expected;
        }
        const action = await form.evaluate(el => new URL(el.action).pathname);
        await form.locator('button[name="_save"]').click();
        await page.waitForURL(url => url.pathname !== action, { waitUntil: 'domcontentloaded' });
        await go(page, editionUrl);
        await workTab.click();
        await expect(authorField).toHaveValue('Catalog Browser Test Author');
        await expect(authorKey).toHaveValue(/^\/authors\/OL\d+A$/);
        await expect(seriesField).toHaveValue('Catalog Browser Test Series');
        await expect(seriesKey).toHaveValue(/^\/series\/OL\d+L$/);
        await expect(form.locator('textarea[name="work--subject_people"]')).toHaveValue(expectedPeople);
        console.log('New author and series records and quoted CSV fields persisted after save.');

        for (const path of ['/people/openlibrary/lists/add', '/series/add']) {
            await go(page, path);
            const seeds = page.locator('.multi-input-autocomplete--seeds');
            const first = seeds.locator('.ac-input__visible').first();
            await select(page, first, 'alice', work.name, true);
            await expect(seeds.locator('.ac-input__preview').first()).toContainText(work.name);
            await expect(page.locator('[name="seeds--0--thing--key"]')).toHaveValue(existingWork);
            await seeds.locator('.mia__add').click();
            await expect(seeds.locator('.mia__input')).toHaveCount(2);
            await seeds.locator('.mia__remove').first().click();
            await expect(page.locator('[name="seeds--0--thing--key"]')).toHaveValue('');
        }
        console.log('List and series seeds passed, including previews and renumbering.');

        await go(page, '/books/add');
        const add = page.locator('#addbook');
        const authors = add.locator('.multi-input-autocomplete--author');
        await select(page, authors.locator('.ac-input__visible').first(), 'OL22098A', author.name, true);
        await authors.locator('.mia__add').click();
        await select(page, authors.locator('.ac-input__visible').last(), 'New Add Book Author', 'New Add Book Author');
        await add.locator('#title').fill('Catalog browser test book');
        await add.locator('#publisher').fill('Example publisher');
        await add.locator('#publish_date').fill('2020');
        await page.route('**/books/add', route => route.request().method() === 'POST' ? route.fulfill({ status: 204 }) : route.continue());
        const [request] = await Promise.all([
            page.waitForRequest(req => new URL(req.url()).pathname === '/books/add' && req.method() === 'POST'),
            add.locator('button[name="_save"]').click()
        ]);
        const data = new URLSearchParams(request.postData());
        assert.equal(data.get('authors--0--author--key'), author.key);
        assert.equal(data.get('authors--1--author--key'), '__new__');
        assert.equal(data.get('author_names--1'), 'New Add Book Author');
        console.log('Add a Book posted both an existing author key and a new author name.');
        await page.waitForTimeout(650);
        await context.close();
        await video.saveAs(`recording/${build}.webm`);
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
