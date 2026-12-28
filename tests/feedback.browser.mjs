import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';

const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: ['--disable-webgl'],
});
try {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
    const url = new URL(process.env.SITE || pathToFileURL('portable.html').href);
    url.searchParams.set('debug', '1');
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url.href);
    const state = () => page.evaluate(() => window.dojangSound());
    await page.waitForSelector('#menu-sound button');
    assert.equal((await state()).played, 0, 'Silent preview');
    await page.click('#practice-start');
    await page.waitForSelector('#arena[data-x]');
    await page.evaluate(() => {
        window.peak = 0;
        window.ink = 0;
        const fx = document.querySelector('#strike-fx');
        const context = fx.getContext('2d');
        const timer = setInterval(() => {
            const audio = window.dojangSound();
            window.peak = Math.max(window.peak, audio.peak);
            if (audio.bySound.bagHeavy) {
                const pixels = context.getImageData(440, 210, 180, 170).data;
                let count = 0;
                for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) count++;
                window.ink = Math.max(count, window.ink);
                if (window.ink && window.peak) clearInterval(timer);
            }
        }, 12);
    });
    await page.mouse.click(561, 291, { button: 'right' });
    await page.waitForFunction(() => window.ink > 0 && window.peak > 0, null, { polling: 25, timeout: 7500 });
    await page.waitForTimeout(650);
    const { bySound, lastError } = await state();
    assert.equal(bySound.bagHeavy, 1, 'One confirmed contact through both delivery paths');
    assert.equal(lastError, null);
    assert.equal(await page.innerText('#hits'), '01');
    assert.equal(
        await page.evaluate(() => {
            const c = document.querySelector('#strike-fx');
            return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(Boolean);
        }),
        false,
    );
    await page.click('#reset');
    await page.waitForSelector('#arena[data-last-id="0"]');
    await page.mouse.click(154, 245);
    await page.waitForSelector('#arena[data-last-id="1"]');
    await page.waitForFunction(() => document.querySelector('#arena').dataset.phase === '0');
    assert.equal(await page.innerText('#hits'), '00');
    const miss = (await state()).bySound;
    assert(!miss.bag && !miss.pad && !miss.crack && miss.bagHeavy === 1);
    await page.click('#pause');
    assert.deepEqual((await state()).beds, []);
    await page.click('#pause-sound [data-music]');
    assert.equal((await state()).categoryVolumes.music, 0);
    const volume = page.locator('#pause-sound input');
    await volume.focus();
    await volume.press('Home');
    await volume.press('ArrowRight');
    await volume.press('PageUp');
    const selected = (await state()).volume;
    assert(selected > 0 && selected < 0.78);
    await page.click('#pause-sound button');
    assert.equal((await state()).muted, true);
    const count = (await state()).played;
    await page.click('#resume');
    await page.keyboard.press('Space');
    await page.waitForSelector('#arena[data-jumps="1"]');
    assert.equal((await state()).played, count);
    console.log(
        'Real audio peak, impact pixels, cue counts',
        await page.evaluate(() => [window.peak, window.ink]),
        miss,
    );
    await page.goto(url.href.split('#')[0] + '#/main');
    await page.reload();
    await page.waitForSelector('#menu-sound button');
    assert.equal((await state()).muted, true);
    assert.equal((await state()).volume, selected);
    assert.equal((await state()).categoryVolumes.music, 0);
    await page.click('#menu-sound [data-music]');
    await page.keyboard.press('m');
    await page.click('#match-start');
    await page.waitForFunction(() => window.dojangSound().bySound.bell === 1, null, { timeout: 5000 });
    await page.waitForFunction(() => window.dojangSound().beds.includes('flower'));
    assert.deepEqual(errors, []);
} finally {
    await browser.close();
}
