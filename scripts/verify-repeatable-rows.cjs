const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');

async function main() {
    assert.equal(process.env.OL_BASE_URL, 'http://127.0.0.1:8080');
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
        const page = await context.newPage();
        const response = await page.goto('/books/OL23269118M?m=edit', { waitUntil: 'networkidle' });
        assert.equal(response.status(), 200);

        const form = page.locator('#addWork');
        const role = page.locator('#select-role');
        await page.locator('ol-tabs a[slot="tab"][href="#edition"]').click();
        await page.locator('#roles .repeat-add').click();
        await expect(role).toBeFocused();
        await expect(page.locator('#role-errors')).toHaveText('Please select a role.');
        const [roleValue] = await role.selectOption({ index: 1 });
        await page.locator('#role-name').fill('New Test Contributor');
        await page.locator('#roles .repeat-add').click();
        const contributor = page.locator('#roles-display .repeat-item').filter({ hasText: 'New Test Contributor' });
        await expect(contributor).toBeVisible();
        const contributorId = await contributor.getAttribute('id');
        await contributor.locator('.repeat-remove').click();
        await expect(contributor).toHaveCount(0);
        await role.selectOption(roleValue);
        await page.locator('#role-name').fill('New Test Contributor');
        await page.locator('#roles .repeat-add').click();
        assert.notEqual(await contributor.getAttribute('id'), contributorId);

        const classification = page.locator('#select-classification');
        const [classificationValue] = await classification.selectOption({ index: 1 });
        const classificationLabel = await classification.locator('option:checked').getAttribute('data-full-label');
        await page.locator('#classification-value').fill('QA123.TEST');
        const editUrl = page.url();
        await page.locator('#classification-value').press('Enter');
        const classificationRow = page.locator('#classifications-display .repeat-item').filter({ hasText: 'QA123.TEST' });
        await expect(classificationRow.locator('strong')).toHaveText(classificationLabel);
        assert.equal(page.url(), editUrl);

        await page.getByRole('tab', { name: 'Work Details' }).click();
        await page.locator('#excerpts-pages').fill('12');
        await page.locator('#excerpts-excerpt').fill('A test passage.');
        await page.locator('ol-markdown-editor[target-id="excerpts-comment"] [contenteditable="true"]').fill('A test note.');
        await expect(page.locator('#excerpts-comment')).toHaveValue('A test note.');
        await page.locator('#repeat-exc').click();
        const excerpt = page.locator('#excerpts-display .repeat-item').filter({ hasText: 'A test passage.' });
        await expect(excerpt).toContainText('From page 12.');
        await expect(page.locator('#excerpts-so-far')).toBeVisible();
        await expect(page.locator('#excerpts-excerpt-len')).toHaveText('2000');

        await page.locator('#link-label').fill('Test review');
        await page.locator('#link-url').fill('https://example.org/review');
        await page.locator('#links .repeat-add').click();
        const link = page.locator('#links-display .repeat-item').filter({ hasText: 'Test review' });
        await expect(link.getByRole('link', { name: 'Test review' })).toHaveAttribute('href', 'https://example.org/review');

        const rowFields = [
            [contributor, 'edition--contributors', { name: 'New Test Contributor', role: roleValue }],
            [classificationRow, 'edition--classifications', { name: classificationValue, value: 'QA123.TEST' }],
            [excerpt, 'work--excerpts', { pages: '12', excerpt: 'A test passage.', comment: 'A test note.' }],
            [link, 'work--links', { title: 'Test review', url: 'https://example.org/review' }]
        ];
        const submitted = await form.evaluate(element => Object.fromEntries(new FormData(element)));
        const removedFields = [];
        for (const [row, prefix, fields] of rowFields) {
            const index = (await row.getAttribute('id')).split('--').at(-1);
            for (const [field, value] of Object.entries(fields)) {
                const name = `${prefix}--${index}--${field}`;
                assert.equal(submitted[name], value);
                removedFields.push(name);
            }
        }
        await link.locator('.repeat-remove').click();
        await excerpt.locator('.repeat-remove').click();
        await page.locator('ol-tabs a[slot="tab"][href="#edition"]').click();
        await classificationRow.locator('.repeat-remove').click();
        await contributor.locator('.repeat-remove').click();
        const remaining = await form.evaluate(element => Object.fromEntries(new FormData(element)));
        for (const field of removedFields) assert(!Object.hasOwn(remaining, field), `Removed row still submits ${field}`);
        console.log('All four repeater flows passed on a running Open Library instance, including Enter and FormData.');
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
