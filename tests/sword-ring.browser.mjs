import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: ['--enable-unsafe-swiftshader'],
});
try {
    const p = await browser.newPage({ viewport: { width: 1000, height: 650 } });
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route('http://127.0.0.1:5202/sword/', (r) =>
        r.fulfill({ path: 'site/sword/index.html', contentType: 'text/html; charset=utf-8' }),
    );
    await p.addInitScript(() => {
        const Base = Worker;
        window.Worker = class extends Base {
            constructor(...args) {
                super(...args);
                this.addEventListener('message', ({ data }) => {
                    if (data.local?.ring) {
                        window.pose = data.local;
                        if (['draw', 'swing'].includes(data.local.phase)) window.strikeSeen = true;
                    }
                });
            }
        };
    });
    await p.goto('http://127.0.0.1:5202/sword/');
    await p.waitForSelector('#match-start:enabled');
    await p.locator('#ring-start').click();
    await p.getByRole('button', { name: 'AI 대결' }).click();
    await p.waitForFunction(() => window.pose?.ring?.radius === 2.05 && window.pose.tick > 0);
    await p.evaluate(() => (window.strikeSeen = false));
    await p.mouse.move(820, 260);
    await p.mouse.click(820, 260, { button: 'right' });
    await p.waitForFunction(() => window.strikeSeen);
    await p.keyboard.down('s');
    await p.waitForFunction(() => window.pose?.ring?.loss !== null, {}, { timeout: 15000 });
    await p.keyboard.up('s');
    await p.waitForFunction(() => window.pose?.ended);
    await p.locator('#panel[open]').waitFor();
    assert.equal(await p.locator('#heading').textContent(), '패배');

    await p.getByRole('button', { name: '장외 다시 보기' }).click();
    await p.waitForFunction(() => document.body.dataset.screen === 'replay');
    await p.locator('#finish').click();
    await p.locator('#panel[open]').waitFor();
    // The rematch begins from the normal spawn. Let the rival earn a real
    // knock-off, then witness both automatic shots and the natural result.
    await p.evaluate(() => {
        window.replayEvents = [];
        const node = document.querySelector('#watching');
        const save = () => {
            if (document.body.dataset.screen === 'replay') window.replayEvents.push(node.dataset.cut || '0');
        };
        new MutationObserver(save).observe(document.body, { attributes: true, attributeFilter: ['data-screen'] });
        new MutationObserver(save).observe(node, { attributes: true, attributeFilter: ['data-cut'] });
    });
    await p.locator('#content button').first().click();
    await p.waitForFunction(() => window.pose?.tick < 30 && !window.pose.ended);
    await p.waitForFunction(() => window.pose?.ring.loss === 'player', {}, { timeout: 25000 });
    assert.ok(await p.evaluate(() => window.pose.score[1] > 0 && window.pose.result?.transfer > 0));
    await p.waitForFunction(
        () => window.replayEvents.includes('0') && window.replayEvents.includes('1'),
        {},
        { timeout: 20000 },
    );
    await p.waitForFunction(() => document.body.dataset.screen === 'result', {}, { timeout: 20000 });
    assert.equal(await p.locator('#heading').textContent(), '패배');
    assert.deepEqual(errors, []);
    console.log('Desktop ring: manual walk-off replay, rematch, earned impact and automatic two-angle replay passed');
} finally {
    await browser.close();
}
