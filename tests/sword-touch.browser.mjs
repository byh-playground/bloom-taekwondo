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
    await page.getByRole('button', { name: '조작법' }).tap();
    await page.locator('.guide-panel').waitFor();
    assert.equal(await page.locator('.guide-touch').isVisible(), true);
    const guide = await page.locator('#content').innerText();
    assert.match(guide, /검끼리 부딪히면/);
    assert.match(guide, /상대 공격 예고/);
    assert.match(guide, /공격 입력은 나가지 않아요/);
    assert.match(guide, /막을 수 없어요/);
    assert.doesNotMatch(guide, /방어 모드|공격 모드/);
    await page.getByRole('button', { name: '연습하기' }).tap();
    await page.waitForFunction(() => window.pose);
    await page.getByText('1/2 · 원 안의 검은 상대의 칼을 막을 수 있어요').waitFor();
    await page.locator('#menu').tap();
    await page.getByRole('button', { name: '조작법' }).tap();
    await page.getByRole('button', { name: '계속하기' }).tap();
    assert.equal(await page.locator('#panel').evaluate((panel) => panel.open), false);
    const session = await page.context().newCDPSession(page);
    const finger = (type, ...touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
    const inside = { x: 251, y: 170, id: 1 },
        outside = { x: 490, y: 102, id: 1 },
        stick = { x: 70, y: 275, id: 2 };
    await finger('touchStart', inside);
    await page.waitForTimeout(340);
    await page.waitForFunction(() => !window.pose.outside);
    await page.getByText('2/2 · 원 밖에서 탭하면 베지만 막을 수 없어요').waitFor();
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
    assert.equal(await page.locator('#lesson').isHidden(), true);
    await finger('touchStart', stick);
    await finger('touchStart', stick, outside);
    await page.waitForFunction(() => window.seen === 'heavy');
    await page.waitForTimeout(350);
    await finger('touchEnd');
    assert.deepEqual(await page.evaluate(() => window.actions), ['light', 'heavy']);
    assert.deepEqual(errors, []);
    console.log('Sword guard, drag, cancel, tap, stick and single hold passed');
    const desktop = await browser.newPage({ viewport: { width: 600, height: 340 } });
    await desktop.route('http://127.0.0.1/sword/', (r) =>
        r.fulfill({ path: 'site/sword/index.html', contentType: 'text/html; charset=utf-8' }),
    );
    await desktop.addInitScript(() => {
        const Base = Worker;
        window.actions = [];
        window.Worker = class extends Base {
            constructor(...args) {
                super(...args);
                this.addEventListener('message', ({ data }) => {
                    if (data.local && document.body.dataset.mode === 'practice') window.practiceReady = true;
                });
            }
            postMessage(data, ...rest) {
                if (data.type === 'blade' && ['light', 'heavy'].includes(data.value.kind))
                    window.actions.push(data.value.kind);
                return super.postMessage(data, ...rest);
            }
        };
    });
    await desktop.goto('http://127.0.0.1/sword/');
    await desktop.getByRole('button', { name: '조작법' }).click();
    assert.equal(await desktop.locator('.guide-desktop').isVisible(), true);
    await desktop.getByRole('button', { name: '닫기' }).click();
    assert.equal(await desktop.locator('#panel').evaluate((panel) => panel.open), false);
    await desktop.getByRole('button', { name: '조작법' }).click();
    await desktop.getByRole('button', { name: '연습하기' }).click();
    await desktop.waitForFunction(() => window.practiceReady);
    await desktop.getByText('1/2 · 원 안의 검은 상대의 칼을 막을 수 있어요').waitFor();
    await desktop.mouse.move(251, 170);
    await desktop.getByText('2/2 · 원 밖에서 좌클릭하면 베지만 막을 수 없어요').waitFor();
    await desktop.mouse.click(251, 170);
    assert.deepEqual(await desktop.evaluate(() => window.actions), []);
    await desktop.mouse.click(490, 102);
    await desktop.locator('#lesson').waitFor({ state: 'hidden' });
    await desktop.getByText('원 안에서는 막기, 원 밖에서는 베기가 가능해요').waitFor();
    await desktop.locator('#menu').click();
    await desktop.getByRole('button', { name: '처음으로' }).click();
    await desktop.getByRole('button', { name: '조작법' }).click();
    await desktop.getByRole('button', { name: '연습하기' }).click();
    await desktop.getByRole('button', { name: '연습 안내 닫기' }).click();
    assert.equal(await desktop.locator('#lesson').isHidden(), true);
    await desktop.close();
} finally {
    await browser.close();
}
