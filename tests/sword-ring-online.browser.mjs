import assert from 'node:assert/strict';
import { peerPage } from './online-fixture.mjs';
import { signal, delayNetwork } from './duel-network.mjs';
import { chromium } from 'playwright';

const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: [
        '--enable-unsafe-swiftshader',
        '--allow-loopback-in-peer-connection',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        '--mute-audio',
    ],
});
const errors = [];
const url = 'http://127.0.0.1/sword/';
try {
    const pages = await Promise.all(
        [false, true].map(async (mobile) => {
            const page = await peerPage(browser, mobile, signal, errors);
            page.setDefaultTimeout(35000);
            await page.route('http://127.0.0.1/sword/**', (route) =>
                route.fulfill({ path: 'site/sword/index.html', contentType: 'text/html; charset=utf-8' }),
            );
            await page.addInitScript(delayNetwork, 50);
            await page.addInitScript(() => {
                const Base = Worker;
                window.Worker = class extends Base {
                    constructor(...args) {
                        super(...args);
                        this.addEventListener('message', ({ data }) => {
                            if (data.local?.net && data.local.ring) window.ringFrame = data.local;
                            if (data.confirmed?.length) window.confirmed = data.confirmed.at(-1);
                        });
                    }
                };
            });
            await page.goto(url);
            await page.locator('#match-start:enabled').waitFor();
            return page;
        }),
    );
    const [host, guest] = pages;
    // Real browser invite and WebRTC peer, not direct game commands or direct score injection.
    await host.locator('#ring-start').click();
    await host.getByRole('button', { name: '친구 초대', exact: true }).click();
    const invite = await host.locator('#content input').inputValue();
    await guest.goto(invite);
    await guest.reload();
    await guest.getByRole('button', { name: '입장', exact: true }).click();
    await Promise.all(
        pages.map((p) =>
            p.waitForFunction(() => window.connectedPeer() >= 0 && window.ringFrame?.ring.radius === 2.55),
        ),
    );
    await host.keyboard.down('s');
    await host.waitForFunction(() => window.ringFrame?.ring.loss === 'player', {}, { timeout: 20000 });
    await host.keyboard.up('s');
    await Promise.all(pages.map((p) => p.waitForFunction(() => document.body.dataset.screen === 'result')));
    assert.equal(await host.locator('#heading').textContent(), '패배');
    assert.equal(await guest.locator('#heading').textContent(), '승리');
    const frames = await Promise.all(pages.map((p) => p.evaluate(() => window.ringFrame)));
    assert.equal(frames[0].ring.loss, 'player');
    assert.equal(frames[1].ring.loss, 'opponent');
    assert.equal(frames[0].cut, null);
    assert.equal(frames[1].cut, null);
    assert.equal(frames[0].tick, frames[1].tick);
    await Promise.all(pages.map((p) => p.getByRole('button', { name: '재대결', exact: true }).click()));
    await Promise.all(
        pages.map((p) =>
            p.waitForFunction(
                () => document.body.dataset.screen === 'play' && window.ringFrame && !window.ringFrame.ring.loss,
            ),
        ),
    );
    assert.deepEqual(errors, []);
    console.log(
        'Wooden ring friend invite, real WebRTC, agreed physical ring-out and rematch passed at added 50ms RTT',
    );
} finally {
    await browser.close();
}
