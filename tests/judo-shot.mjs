import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: ['--enable-unsafe-swiftshader'],
});
const errors = [];
async function exercise(width, height, mobile) {
    const p = await browser.newPage({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile });
    p.on('pageerror', (e) => errors.push(e.message));
    p.setDefaultTimeout(30000);
    await p.addInitScript(() => {
        const Native = Worker;
        window.Worker = class extends Native {
            constructor(...args) {
                super(...args);
                this.addEventListener('message', ({ data }) => {
                    if (data.local) window.latest = data.local;
                });
            }
            postMessage(data, ...args) {
                if (data.type === 'input') window.intent = data.value;
                if (data.type === 'start') window.latest = null;
                super.postMessage(data, ...args);
            }
        };
    });
    const shot = (name) => p.screenshot({ path: join(tmpdir(), 'judo-' + name + '-' + width + '.png') });
    const click = async (id) => (mobile ? p.locator('#' + id).tap() : p.click('#' + id));
    const wait = (fn) => p.waitForFunction(fn);
    const home = async () => {
        await click('menu');
        await click('home');
        await p.waitForSelector('#match-start:enabled');
    };
    await p.goto(pathToFileURL('judo-portable.html').href);
    await wait(() => window.latest?.tick > 5);
    await shot('home');
    await click('guide-open');
    await wait(() => window.latest?.stage === 0);
    await shot('lesson');
    const touch = await p.context().newCDPSession(p);
    const send = (type, ...touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints });
    async function center(id) {
        const r = await p.locator('#' + id).boundingBox();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }
    if (mobile) {
        const s = await center('stick');
        await send('touchStart', s);
        await send('touchMove', { x: s.x + 70, y: s.y });
    } else await p.keyboard.down('d');
    await wait(() => window.latest?.stage === 1);
    if (mobile) await send('touchEnd');
    else await p.keyboard.up('d');
    await p.waitForSelector('#chest:visible');
    const target = await center('chest');
    if (mobile) {
        await send('touchStart', target);
        await send('touchMove', { x: target.x - 90, y: target.y });
    } else {
        await p.mouse.move(target.x, target.y);
        await p.mouse.down();
        await p.mouse.move(target.x - 90, target.y);
    }
    await wait(() => window.latest?.stage === 2);
    if (mobile) await send('touchEnd');
    else await p.mouse.up();
    await p.waitForSelector('#inside:visible');
    await shot('legs');
    const point = await center('inside');
    if (mobile) await send('touchStart', point);
    else {
        await p.mouse.move(point.x, point.y);
        await p.mouse.down({ button: 'right' });
    }
    await wait(() => window.intent?.leg > 0);
    if (mobile) await send('touchEnd');
    else await p.mouse.up({ button: 'right' });
    await wait(() => window.intent?.leg === 0);
    await click('lesson');
    await wait(() => window.latest?.stage === null && document.body.dataset.mode === 'practice');
    await home();
    await click('match-start');
    await wait(() => window.latest?.seconds < 60);
    await shot('match');
    await click('menu');
    await p.waitForSelector('#resume:visible');
    await shot('pause');
    await p.waitForTimeout(250);
    const tick = await p.evaluate(() => window.latest.tick);
    await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => window.latest.tick), tick);
    await click('resume');
    await p.waitForFunction((n) => window.latest.tick > n, tick);
    await home();
    await click('online');
    await p.waitForSelector('#friend:visible');
    await shot('online');
    await click('cancel');
    await p.waitForSelector('#match-start:enabled');
    console.log('Judo navigation, cloth/leg input, pause and resume passed', width, height);
    await p.close();
}
try {
    await exercise(1152, 720, false);
    await exercise(844, 390, true);
    await exercise(390, 844, true);
    assert.deepEqual(errors, []);
} finally {
    await browser.close();
}
