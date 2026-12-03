const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { expect } = require('@playwright/test');

async function main() {
    const version = process.argv[2];
    const browser = await chromium.launch();
    const size = { width: 1920, height: 1080 };
    const context = await browser.newContext({
        baseURL: process.env.OL_BASE_URL,
        viewport: size,
        recordVideo: { dir: 'recording', size }
    });
    try {
        await context.route('https://archive.org/**', route => route.abort());
        const login = await context.request.post('/account/login', {
            form: { username: 'openlibrary@example.com', password: 'openlibrary' },
            maxRedirects: 0
        });
        assert.equal(login.status(), 303);
        assert(!login.headers().location.includes('/account/login'));
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const video = page.video();
        const response = await page.goto('/about?m=edit');
        assert.equal(response.status(), 200);
        const menu = page.locator('#topNotice .language-component details');
        const summary = menu.locator('summary');
        const firstLink = menu.locator('.dropdown-menu a').first();
        const toggle = page.locator('[aria-controls="typeSplain"]');
        const help = page.locator('#typeSplain');
        await expect(toggle).toBeVisible();
        await expect(toggle).toHaveCSS('border-top-width', '0px');
        await expect(toggle).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await expect(toggle).toHaveCSS('text-decoration-line', 'underline');
        await expect(toggle).toHaveJSProperty('tagName', version === 'before' ? 'A' : 'BUTTON');
        await page.waitForTimeout(900);

        await summary.click();
        await expect(firstLink).toBeVisible();
        await page.keyboard.press('Tab');
        await expect(firstLink).toBeFocused();
        await page.waitForTimeout(1400);
        await page.keyboard.press('Escape');
        await expect(firstLink).toBeHidden();
        if (version === 'after') await expect(summary).toBeFocused();
        await page.waitForTimeout(900);

        await toggle.focus();
        await page.waitForTimeout(550);
        await page.keyboard.press('Enter');
        await expect(help).toBeVisible();
        if (version === 'after') await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await page.waitForTimeout(1900);
        await page.keyboard.press('Enter');
        await expect(help).toBeHidden();
        if (version === 'after') await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await page.waitForTimeout(800);
        await context.close();
        await video.saveAs('recording/' + version + '.webm');
    } finally {
        await browser.close();
    }
}
main().catch(error => { console.error(error); process.exit(1); });
