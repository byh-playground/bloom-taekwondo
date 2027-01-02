import assert from 'node:assert/strict';
import { chromium } from 'playwright';

// Use the built site, the real simulation host and a fresh context per input device.
const browser = await chromium.launch({
    args: ['--enable-unsafe-swiftshader'],
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
});
try {
    await Promise.all(
        [false, true].map(async (touch) => {
            const viewport = touch ? { width: 390, height: 844 } : { width: 960, height: 600 };
            const page = await browser.newPage({ viewport, isMobile: touch, hasTouch: touch });
            page.setDefaultTimeout(12_000);
            const errors = [];
            page.on('pageerror', (error) => errors.push(error.message));
            page.on('console', (message) => {
                if (message.type() === 'error') errors.push(message.text());
            });
            await page.goto(process.env.SITE);
            for (const [name, route] of [
                ['BLOOM 검술', 'sword'],
                ['BLOOM 유도', 'judo'],
            ]) {
                const link = page.getByRole('link', { name });
                if (touch) await link.tap();
                else await link.click();
                await page.waitForURL('**/' + route + '/');
                assert.match(await page.title(), new RegExp(name));
                await page.goBack();
            }
            if (touch) await page.locator('#practice-start').tap();
            else await page.locator('#match-start').click();
            const arena = page.locator('#arena[data-renderer="webgl2"][data-x]:focus');
            await arena.waitFor();
            // Read the arena itself during RAF. Overlay controls can otherwise make a blank canvas look populated.
            await page.waitForFunction(() => {
                const probe = document.createElement('canvas');
                probe.width = 24;
                probe.height = 16;
                const ctx = probe.getContext('2d');
                ctx.drawImage(document.querySelector('#arena'), 0, 0, probe.width, probe.height);
                const pixels = ctx.getImageData(0, 0, probe.width, probe.height).data;
                return new Set(new Uint32Array(pixels.buffer)).size > 8;
            });
            if (touch) {
                await page.touchscreen.tap(252, 416);
                await page.waitForFunction(() => document.querySelector('#hits').textContent === '01');
            } else {
                assert.equal(await arena.getAttribute('data-match-phase'), 'fighting');
                const x = Number(await arena.getAttribute('data-x'));
                await page.keyboard.down('a');
                await page.waitForFunction(
                    (start) => Number(document.querySelector('#arena').dataset.x) < start - 0.1,
                    x,
                );
                await page.keyboard.up('a');
            }
            assert.deepEqual(errors, []);
            await page.close();
            console.log(
                touch ? 'WebGL touch kick connected in practice' : 'WebGL keyboard movement in sparring passed',
            );
        }),
    );
} finally {
    await browser.close();
}
