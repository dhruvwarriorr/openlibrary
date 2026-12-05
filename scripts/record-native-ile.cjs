const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');

const build = process.argv[2];
const size = { width: 1920, height: 1080 };
const baseURL = process.env.OL_BASE_URL;
const workPath = '/works/OL54120W?mode=all';
const bookPath = '/books/OL3421846M?mode=all';

async function go(page, path) {
    const response = await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 40000 });
    assert.equal(response.status(), 200);
    await expect(page.locator('body')).toHaveClass(/show-librarian-tools/);
    await expect(page.locator('#ile-toolbar')).toBeAttached();
}

function editions(page) {
    return page.evaluate(() => JSON.parse(sessionStorage.getItem('ile-items') || '{}').edition ?? []);
}

async function turnPage(page, number) {
    const pagination = page.locator('#editions-pagination ol-pagination');
    await pagination.locator('.pagination-item').getByText(String(number), { exact: true }).click();
    await expect(pagination).toHaveAttribute('current-page', String(number));
}

async function main() {
    assert(['before', 'after'].includes(build));
    assert.equal(baseURL, 'http://127.0.0.1:8080');
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext({ baseURL, viewport: size, recordVideo: { dir: 'recording/raw', size } });
        await context.route(url => url.origin !== baseURL && url.hostname !== 'covers.openlibrary.org', route => route.abort());
        const login = await context.request.post('/account/login', {
            form: { username: 'openlibrary@example.com', password: 'openlibrary' },
            maxRedirects: 0
        });
        assert.equal(login.status(), 303);
        assert(!login.headers().location.includes('/account/login'));
        const group = await context.request.post('/api/save_many', {
            data: [{ key: '/usergroup/librarians', type: { key: '/type/usergroup' }, members: [{ key: '/people/openlibrary' }] }]
        });
        assert(group.ok(), `Could not seed the local librarian group: ${group.status()}`);

        const page = await context.newPage();
        page.setDefaultTimeout(12000);
        const video = page.video();
        const toolbar = page.locator('#ile-toolbar');
        const clear = toolbar.getByText('Clear Selections', { exact: true });
        const tagWorks = toolbar.getByText('Tag Works', { exact: true });
        const status = toolbar.locator('#ile-drag-status .text');
        const rows = page.locator('#editions tbody td.book');
        const selected = page.locator('#editions tbody td.book.ile-selected');
        const filter = page.locator('#editions_filter input');

        await go(page, workPath);
        await expect(page.locator('#editions-pagination ol-pagination')).toHaveAttribute('total-pages', '3');
        await expect(rows).toHaveCount(3);
        await expect(toolbar).toBeHidden();
        await rows.first().locator('.published').evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await page.waitForTimeout(1000);

        await rows.first().locator('.published').click();
        await expect(status).toHaveText('1 edition selected');
        await page.waitForTimeout(530);
        await rows.last().locator('.published').click({ modifiers: ['Shift'] });
        await expect(selected).toHaveCount(3);
        await expect(status).toHaveText('3 editions selected');
        await page.waitForTimeout(700);

        await turnPage(page, 2);
        await expect(selected).toHaveCount(0);
        await page.waitForTimeout(650);
        await rows.first().locator('.published').click();
        await expect(status).toHaveText('4 editions selected');
        await expect(selected.first()).toHaveAttribute('draggable', 'true');
        const ids = await editions(page);
        assert.equal(new Set(ids).size, 4);
        await page.waitForTimeout(720);

        await page.locator('#editions th.title').click();
        await expect.poll(() => editions(page)).toEqual(ids);
        await filter.fill('1987');
        await expect(rows).toHaveCount(1);
        const contextCover = rows.first().locator('.cover a');
        await expect(contextCover).toHaveAttribute('href', /OL2407849M/);
        const alreadySelected = ids.includes('OL2407849M');
        await expect(rows.first()).toHaveAttribute('draggable', String(alreadySelected));
        if (!alreadySelected) await rows.first().locator('.published').click();
        const expectedIds = alreadySelected ? ids : [...ids, 'OL2407849M'];
        await expect.poll(() => editions(page)).toEqual(expectedIds);
        await page.waitForTimeout(720);

        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(status).toHaveText(`${expectedIds.length} editions selected`);
        await rows.first().locator('.published').evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await expect(selected).toHaveCount(3);
        await expect(toolbar.locator('.images img')).toHaveCount(expectedIds.length);
        const drag = await selected.first().evaluate(cell => {
            const transfer = new DataTransfer();
            cell.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: transfer }));
            const customImage = Boolean(document.querySelector('#ile-drag-status .drag-image'));
            const payload = JSON.parse(transfer.getData('application/x.ile+json'));
            cell.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: transfer }));
            return { customImage, payload };
        });
        assert.deepEqual(drag, { customImage: true, payload: { from: 'OL54120W', items: expectedIds } });
        await page.waitForTimeout(870);
        await clear.click();
        await expect(toolbar).toBeHidden();
        await expect(selected).toHaveCount(0);
        console.log('Shift selection, eight-edition pagination, sorting, filtering, restored drag state, and clearing passed.');

        await go(page, bookPath);
        const handle = page.locator('.work-line a[href^="/works/OL54120W"] .ile-select-handle:visible').first();
        await expect(handle).toBeVisible();
        await expect(page.locator('.book.carousel__item.ile-selectable')).toHaveCount(0);
        await page.waitForTimeout(650);
        await handle.click();
        await expect(status).toHaveText('1 work selected');
        await expect(toolbar.locator('ol-menu-popover')).toHaveCount(1);
        await tagWorks.click();
        const tagger = page.locator('.bulk-tagging-form');
        await expect(tagger).toBeVisible();
        await expect(tagger.locator('.selection-container')).toBeVisible();
        const previewTitle = tagger.getByText('Manage Subjects', { exact: true });
        await expect(previewTitle).toBeVisible();
        await page.waitForTimeout(1400);

        await context.close();
        await video.saveAs(`recording/${build}.webm`);
        console.log(build + ' recording saved.');

        if (build === 'after') {
            const check = await browser.newContext({ baseURL, storageState: await context.storageState().catch(() => undefined) });
            const fresh = await check.request.post('/account/login', {
                form: { username: 'openlibrary@example.com', password: 'openlibrary' }, maxRedirects: 0
            });
            assert.equal(fresh.status(), 303);
            const checkPage = await check.newPage();
            await check.route(url => url.origin !== baseURL, route => route.abort());
            await go(checkPage, bookPath);
            const workHandle = checkPage.locator('.work-line a[href^="/works/OL54120W"] .ile-select-handle:visible').first();
            await workHandle.click();
            await checkPage.locator('#ile-toolbar').getByText('Tag Works', { exact: true }).click();
            const form = checkPage.locator('.bulk-tagging-form');
            await expect(form.locator('.selection-container')).toBeVisible();
            const tag = 'Librarian selection regression check';
            await form.locator('.subjects-search-input').fill(tag);
            await form.locator('.subject-type-option--subject').click();
            const [posted] = await Promise.all([
                checkPage.waitForResponse(response => new URL(response.url()).pathname === '/tags/bulk_tag_works' && response.request().method() === 'POST'),
                form.locator('.bulk-tagging-submit').click()
            ]);
            assert(posted.ok(), `Tag Works returned ${posted.status()}`);
            const work = await check.request.get('/works/OL54120W.json');
            assert((await work.json()).subjects.includes(tag));
            await check.close();
            console.log('Tag Works submitted the selected work and persisted the subject.');
        }
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
