import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: ['--enable-unsafe-swiftshader', '--mute-audio'],
});
try {
    for (const touch of [false, true]) {
        const page = await browser.newPage({ viewport: { width: 800, height: 450 }, hasTouch: touch, isMobile: touch });
        page.setDefaultTimeout(20000);
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.route('http://127.0.0.1/sword/', (r) =>
            r.fulfill({ path: 'site/sword/index.html', contentType: 'text/html; charset=utf-8' }),
        );
        await page.addInitScript(() => {
            const Base = Worker;
            window.actions = [];
            window.Worker = class extends Base {
                constructor(...args) {
                    super(...args);
                    this.addEventListener('message', ({ data }) => {
                        if (data.local?.fruit) window.pose = data.local;
                    });
                }
                postMessage(data, ...rest) {
                    if (data.type === 'blade' && ['light', 'heavy'].includes(data.value.kind))
                        window.actions.push(data.value.kind);
                    return super.postMessage(data, ...rest);
                }
            };
        });
        await page.goto('http://127.0.0.1/sword/');
        await page.locator('#fruit:enabled').click();
        await page.waitForFunction(() => window.pose?.fruit.target);
        const strike = touch ? (x, y) => page.touchscreen.tap(x, y) : (x, y) => page.mouse.click(x, y);
        await strike(335, 225);
        assert.deepEqual(await page.evaluate(() => window.actions), []);
        // Use browser pointer events only; game and worker decide contact.
        for (const [x, y] of [
            [605, 225],
            [90, 225],
            [650, 182],
            [118, 186],
        ]) {
            await strike(x, y);
            await page.waitForTimeout(850);
            if (await page.evaluate(() => window.pose.fruit.cuts > 0)) break;
        }
        await page.waitForFunction(() => window.pose.fruit.cuts > 0);
        assert.equal(await page.evaluate(() => window.pose.fruit.cuts), 1);
        assert.ok((await page.locator('#score').innerText()).includes('1 / 11'));
        await page.locator('#menu').click();
        await page.getByRole('button', { name: '처음으로' }).click();
        await page.locator('#fruit').waitFor({ state: 'visible' });
        assert.deepEqual(errors, []);
        console.log(
            'Fruit ' +
                (touch ? 'touch emulation' : 'desktop') +
                ': guard rejection, actual input cut, HUD, return to menu passed',
        );
        await page.close();
    }
} finally {
    await browser.close();
}
