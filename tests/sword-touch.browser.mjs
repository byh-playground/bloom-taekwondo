import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: ['--enable-unsafe-swiftshader'],
});
try {
    const page = await browser.newPage({ viewport: { width: 600, height: 340 }, hasTouch: true, isMobile: true });
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', (e) => {
        console.error(e.message);
        errors.push(e.message);
    });
    await page.route('http://127.0.0.1/sword/', (r) =>
        r.fulfill({ path: 'site/sword/index.html', contentType: 'text/html; charset=utf-8' }),
    );
    await page.addInitScript(() => {
        window.actions = [];
        const Base = Worker;
        window.Worker = class extends Base {
            constructor(...args) {
                super(...args);
                this.addEventListener('message', ({ data }) => {
                    if (data.local && document.body.dataset.mode === 'practice') {
                        window.pose = data.local;
                        if (window.pose.phase) window.seen = window.pose.kind;
                    }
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
    await page.waitForSelector('#match-start:enabled');
    await page.click('#practice:enabled');
    await page.waitForFunction(() => window.pose);
    const session = await page.context().newCDPSession(page);
    const finger = (type, ...touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
    const inside = { x: 251, y: 170, id: 1 },
        outside = { x: 490, y: 102, id: 1 },
        stick = { x: 70, y: 275, id: 2 };
    await finger('touchStart', inside);
    await page.waitForTimeout(340);
    await page.waitForFunction(() => !window.pose.outside);
    await finger('touchMove', outside);
    await finger('touchEnd');
    await finger('touchStart', outside);
    await finger('touchMove', inside);
    await finger('touchEnd');
    await finger('touchStart', outside);
    await finger('touchCancel');
    await page.waitForTimeout(300);
    assert.deepEqual(await page.evaluate(() => window.actions), []);
    await page.touchscreen.tap(outside.x, outside.y);
    await page.waitForFunction(() => window.seen === 'light' && !window.pose.phase);
    await finger('touchStart', stick);
    await finger('touchStart', stick, outside);
    await page.waitForFunction(() => window.seen === 'heavy');
    await page.waitForTimeout(350);
    await finger('touchEnd');
    assert.deepEqual(await page.evaluate(() => window.actions), ['light', 'heavy']);
    assert.deepEqual(errors, []);
    console.log('Sword guard, drag, cancel, tap, stick and single hold passed');
} finally {
    await browser.close();
}
