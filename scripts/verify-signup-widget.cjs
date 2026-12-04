const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');

async function verify() {
    const baseURL = process.env.OL_BASE_URL;
    assert.equal(new URL(baseURL).origin, 'http://127.0.0.1:8080');
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ baseURL });
        const runtimeErrors = [];
        page.on('pageerror', error => runtimeErrors.push(error));
        await page.route('https://archive.org/**', route => route.abort());
        await page.route('**/account/validate?*', route => route.fulfill({ json: {} }));
        await page.route('**/account/create', async route => {
            if (route.request().method() === 'POST') {
                await route.fulfill({ status: 200, contentType: 'text/plain', body: 'Signup request recorded' });
            } else {
                await route.continue();
            }
        });

        const response = await page.goto('/account/create', { waitUntil: 'domcontentloaded' });
        assert.equal(response.status(), 200);
        const form = page.locator('form[name=signup]');
        const widget = form.locator('.g-recaptcha');
        await expect(widget).toHaveAttribute('data-callback', 'submitCreateAccountForm');
        await expect(widget).toHaveAttribute('data-sitekey', process.env.TEST_WIDGET_SITE_KEY);
        await page.waitForFunction(() => typeof window.submitCreateAccountForm === 'function');
        await page.waitForFunction(() => document.querySelector('.g-recaptcha iframe'), { timeout: 35_000 });

        await form.locator('#emailAddr').fill('signup-widget@example.com');
        await form.locator('#username').fill('signup_widget');
        await form.locator('#password').fill('Example14');
        const post = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/account/create', { timeout: 30_000 });
        await form.locator('button[name=signup]').click();
        const request = await post;
        const fields = new URLSearchParams(request.postData());
        assert.equal(fields.get('username'), 'signup_widget');
        assert(fields.get('g-recaptcha-response')?.length > 0, 'Browser POST did not carry the provider test token');
        await expect(page.getByText('Signup request recorded')).toBeVisible();
        assert.equal(runtimeErrors.length, 0, runtimeErrors.map(error => error.message).join('\n'));
        console.log('Google test widget executed the Open Library callback and submitted the signup form with a nonempty reCAPTCHA token.');
    } finally {
        await browser.close();
    }
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
