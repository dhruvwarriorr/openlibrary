const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');

const baseURL = process.env.OL_BASE_URL;
const size = { width: 1920, height: 1080 };
const version = process.argv[2];
const values = {
    contributor: 'Example Contributor',
    classification: 'QA123.45',
    excerpt: 'A short excerpt for this edition.',
    note: 'A note about this passage.',
    label: 'Example book review',
    url: 'https://example.org/book-review'
};

function sectionRow(page, section, text) {
    return page.locator(`#${section}-display .repeat-item:visible`).filter({ hasText: text });
}

async function show(page, locator, delay = 800) {
    await locator.evaluate(element => element.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(delay);
}

async function openEditor(page, url) {
    const response = await page.goto(url, { waitUntil: 'networkidle' });
    assert.equal(response.status(), 200);
}

async function save(page, form, comment) {
    await form.locator('[name="_comment"]').fill(comment);
    const action = await form.evaluate(element => new URL(element.action).pathname);
    const [response] = await Promise.all([
        page.waitForResponse(res => res.request().method() === 'POST' && new URL(res.url()).pathname === action),
        form.locator('button[name="_save"]').click()
    ]);
    assert(response.ok() || response.status() === 303, `Save to ${action} returned ${response.status()}`);
    await page.waitForURL(url => url.pathname !== action, { waitUntil: 'domcontentloaded' });
}

async function addLink(page, label, url) {
    await page.locator('#link-label').fill(label);
    await page.locator('#link-url').fill(url);
    await page.locator('#links .repeat-add').click();
    const row = sectionRow(page, 'links', label);
    await expect(row.getByRole('link', { name: label })).toHaveAttribute('href', url);
    return row;
}

async function checkPayload(form, rows) {
    const formData = await form.evaluate(element => [...new FormData(element)]);
    const matchedNames = [];
    for (const [row, prefix, fields] of rows) {
        const index = (await row.getAttribute('id')).split('--').at(-1);
        for (const [suffix, value] of Object.entries(fields)) {
            const name = `${prefix}--${index}--${suffix}`;
            assert.deepEqual(formData.filter(entry => entry[0] === name), [[name, value]]);
            matchedNames.push(name);
        }
    }
    return matchedNames;
}

async function main() {
    assert.equal(new URL(baseURL).origin, 'http://127.0.0.1:8080');
    assert(['before', 'after'].includes(version));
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
        const page = await context.newPage();
        const video = page.video();
        await openEditor(page, '/books/OL23269118M?m=edit');
        const editUrl = page.url();
        const authorLink = await page.locator('.editFormBookAuthors a[href^="/authors/"]').first().getAttribute('href');
        const editionTab = page.locator('ol-tabs a[slot="tab"][href="#edition"]');
        const workTab = page.getByRole('tab', { name: 'Work Details' });
        const form = page.locator('#addWork');
        const role = page.locator('#select-role');
        const name = page.locator('#role-name');
        const addRole = page.locator('#roles .repeat-add');

        await page.waitForTimeout(900);
        await editionTab.click();
        await show(page, page.locator('#roles'));
        await addRole.click();
        await expect(role).toBeFocused();
        await expect(page.locator('#role-errors')).toHaveText('Please select a role.');
        await page.waitForTimeout(800);
        const [roleValue] = await role.selectOption({ index: 1 });
        await addRole.click();
        await expect(name).toBeFocused();
        await expect(page.locator('#role-errors')).toContainText('a name.');
        await name.fill(values.contributor);
        await page.waitForTimeout(550);
        await addRole.click();
        const contributor = sectionRow(page, 'roles', values.contributor);
        await expect(contributor).toBeVisible();
        const previousId = await contributor.getAttribute('id');
        await page.waitForTimeout(950);
        await contributor.locator('.repeat-remove').click();
        await expect(contributor).toHaveCount(0);
        await page.waitForTimeout(500);
        await role.selectOption(roleValue);
        await name.fill(values.contributor);
        await addRole.click();
        await expect(contributor).toBeVisible();
        assert.notEqual(await contributor.getAttribute('id'), previousId);
        await page.waitForTimeout(900);

        await show(page, page.locator('#classifications'));
        const classification = page.locator('#select-classification');
        const classificationInput = page.locator('#classification-value');
        const [classificationValue] = await classification.selectOption({ index: 1 });
        const classificationLabel = await classification.locator('option:checked').getAttribute('data-full-label');
        const editingUrl = page.url();
        await classificationInput.press('Enter');
        await expect(classificationInput).toBeFocused();
        await expect(page.locator('#classification-errors')).toContainText('You need to give a value');
        await page.waitForTimeout(800);
        await classificationInput.fill(values.classification);
        await page.waitForTimeout(500);
        await classificationInput.press('Enter');
        const classificationRow = sectionRow(page, 'classifications', values.classification);
        await expect(classificationRow.locator('strong')).toHaveText(classificationLabel);
        assert.equal(page.url(), editingUrl);
        await page.waitForTimeout(1300);

        await workTab.click();
        await show(page, page.locator('#addexcerpts'));
        const excerptInput = page.locator('#excerpts-excerpt');
        const addExcerpt = page.locator('#repeat-exc');
        await addExcerpt.click();
        await expect(excerptInput).toBeFocused();
        await expect(page.locator('#excerpts-errors')).toHaveText('Please provide an excerpt.');
        await page.waitForTimeout(800);
        await page.locator('#excerpts-pages').fill('12');
        await excerptInput.fill(values.excerpt);
        await excerptInput.press('End');
        await expect(page.locator('#excerpts-excerpt-len')).toHaveText(String(2000 - values.excerpt.length));
        await page.locator('ol-markdown-editor[target-id="excerpts-comment"] [contenteditable="true"]').fill(values.note);
        await expect(page.locator('#excerpts-comment')).toHaveValue(values.note);
        await page.waitForTimeout(750);
        await addExcerpt.click();
        const excerpt = sectionRow(page, 'excerpts', values.excerpt);
        await expect(excerpt).toContainText('From page 12.');
        await expect(page.locator('#excerpts-so-far')).toBeVisible();
        await expect(page.locator('#excerpts-excerpt-len')).toHaveText('2000');
        await show(page, excerpt, 1350);

        await show(page, page.locator('#links'));
        await page.locator('#link-label').fill(values.label);
        await page.locator('#link-url').fill('invalid URL');
        await page.locator('#links .repeat-add').click();
        await expect(page.locator('#link-errors')).toHaveText('Please enter a valid URL.');
        await page.waitForTimeout(850);
        const link = await addLink(page, values.label, values.url);
        await show(page, link, 1300);

        const fields = [
            [contributor, 'edition--contributors', { name: values.contributor, role: roleValue }],
            [classificationRow, 'edition--classifications', { name: classificationValue, value: values.classification }],
            [excerpt, 'work--excerpts', { pages: '12', excerpt: values.excerpt, comment: values.note }],
            [link, 'work--links', { title: values.label, url: values.url }]
        ];
        // Inspect hidden-tab rows by ID when checking a single form's payload.
        await editionTab.click();
        fields[0][0] = page.locator(`#${await contributor.getAttribute('id')}`);
        fields[1][0] = page.locator(`#${await classificationRow.getAttribute('id')}`);
        await workTab.click();
        await checkPayload(form, fields);
        await save(page, form, 'Verify repeatable edit rows');
        await page.waitForTimeout(1000);
        const storageState = await context.storageState();
        await context.close();
        await video.saveAs(`recording/${version}.webm`);

        const checks = await browser.newContext({ baseURL, viewport: size, storageState });
        await checks.route('https://archive.org/**', route => route.abort());
        const reopened = await checks.newPage();
        await openEditor(reopened, editUrl);
        const reopenedForm = reopened.locator('#addWork');
        const reopenedEditionTab = reopened.locator('ol-tabs a[slot="tab"][href="#edition"]');
        const reopenedWorkTab = reopened.getByRole('tab', { name: 'Work Details' });
        await reopenedEditionTab.click();
        const savedContributor = sectionRow(reopened, 'roles', values.contributor);
        const savedClassification = sectionRow(reopened, 'classifications', values.classification);
        for (const row of [savedContributor, savedClassification]) {
            await expect(row).toBeVisible();
            await row.locator('.repeat-remove').click();
            await expect(row).toHaveCount(0);
        }
        await reopenedWorkTab.click();
        const savedExcerpt = sectionRow(reopened, 'excerpts', values.excerpt);
        const savedLink = sectionRow(reopened, 'links', values.label);
        for (const row of [savedExcerpt, savedLink]) {
            await expect(row).toBeVisible();
            await row.locator('.repeat-remove').click();
            await expect(row).toHaveCount(0);
        }
        const remaining = await reopenedForm.evaluate(element => [...new FormData(element).values()]);
        for (const value of [values.contributor, values.classification, values.excerpt, values.label]) {
            assert(!remaining.includes(value), `Removed row still submits ${value}`);
        }
        await save(reopened, reopenedForm, 'Verify repeatable row removal');
        await openEditor(reopened, editUrl);
        await reopenedEditionTab.click();
        await expect(savedContributor).toHaveCount(0);
        await expect(savedClassification).toHaveCount(0);
        await reopenedWorkTab.click();
        await expect(savedExcerpt).toHaveCount(0);
        await expect(savedLink).toHaveCount(0);
        console.log(`${version}: saved and reopened all four rows, then removed and saved them again.`);

        await openEditor(reopened, authorLink);
        const authorEditUrl = await reopened.locator('a[data-ol-link-track="CTAClick|Edit"]').first().getAttribute('href');
        await openEditor(reopened, authorEditUrl);
        const authorForm = reopened.locator('#addAuthor');
        const authorLabel = 'Example author reference';
        const authorUrl = 'https://example.org/author';
        const authorLinkRow = await addLink(reopened, authorLabel, authorUrl);
        const authorFields = await checkPayload(authorForm, [[authorLinkRow, 'author--links', { title: authorLabel, url: authorUrl }]]);
        await authorLinkRow.locator('.repeat-remove').click();
        const authorRemaining = await authorForm.evaluate(element => [...new FormData(element).keys()]);
        for (const field of authorFields) assert(!authorRemaining.includes(field));
        await expect(authorLinkRow).toHaveCount(0);
        console.log(`${version}: checked add, remove, and submitted field names on the author edit form.`);
    } finally {
        await browser.close();
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
