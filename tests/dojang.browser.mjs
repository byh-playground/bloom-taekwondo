import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const BROWSER = await chromium.launch({
    args: ['--enable-unsafe-swiftshader'],
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
});
try {
    for (const MOBILE of [false, true]) {
        const PAGE = await BROWSER.newPage({
            viewport: MOBILE ? { width: 390, height: 844 } : { width: 960, height: 600 },
            hasTouch: MOBILE,
        });
        const ERRORS = [];
        PAGE.on('pageerror', (e) => ERRORS.push(e.message));
        if (process.env.SITE && !MOBILE) {
            await PAGE.route('**/gamekit-app/*', (route) => route.fulfill({ status: 404, body: 'missing' }));
            await PAGE.goto(process.env.SITE);
            await PAGE.waitForSelector('[data-gamekit-load-error]');
            await PAGE.unroute('**/gamekit-app/*');
            await PAGE.locator('[data-gamekit-load-error] button').click();
        } else await PAGE.goto(process.env.SITE || pathToFileURL('portable.html').href);
        await PAGE.locator('#practice-start')[MOBILE ? 'tap' : 'click']();
        await PAGE.waitForSelector('canvas[data-x]');
        for (const name of ['앞차기', '돌려차기', '옆차기', '내려차기']) {
            await PAGE.locator('#show')[MOBILE ? 'tap' : 'click']();
            await PAGE.waitForFunction((label) => document.querySelector('canvas').dataset.demo === label, name);
            await PAGE.waitForFunction(() => document.querySelector('canvas').dataset.demo === '');
        }
        assert.equal(await PAGE.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (MOBILE) {
            await PAGE.locator('#push').tap();
        } else {
            await PAGE.keyboard.press('q');
        }
        await PAGE.waitForSelector('canvas[data-push="true"]');
        if (MOBILE) {
            await PAGE.touchscreen.tap(252, 416);
        } else {
            await PAGE.mouse.click(561, 291);
        }
        await PAGE.waitForFunction(() => document.querySelector('#hits').textContent === '01');
        if (!MOBILE) {
            await PAGE.keyboard.down('w');
            await PAGE.keyboard.down('a');
            await PAGE.waitForFunction(() => {
                const D = document.querySelector('canvas').dataset;
                return +D.x < -0.7 && +D.z < -0.15;
            });
            await PAGE.keyboard.up('a');
            await PAGE.keyboard.up('w');
            await PAGE.keyboard.down('s');
            await PAGE.keyboard.down('d');
            await PAGE.waitForFunction(() => +document.querySelector('canvas').dataset.z > 0.05);
            await PAGE.keyboard.up('s');
            await PAGE.keyboard.up('d');
            await PAGE.keyboard.press('r');
            await PAGE.waitForSelector('canvas[data-x][data-jumps="0"]');
            await PAGE.waitForFunction(() => document.querySelector('#hits').textContent === '00');
            await PAGE.keyboard.press('Space');
            await PAGE.mouse.click(561, 232);
            await PAGE.waitForFunction(
                () =>
                    document.querySelector('#hits').textContent === '01' &&
                    document.querySelector('#result').textContent.includes('공중'),
            );
        } else {
            await PAGE.locator('#jump').tap();
        }
        await PAGE.waitForSelector('canvas[data-jumps="1"][data-height="0.000"]');
        if (!MOBILE) {
            await PAGE.keyboard.press('r');
            await PAGE.waitForSelector('canvas[data-jumps="0"]');
            await PAGE.keyboard.press('e');
            await PAGE.waitForSelector('canvas[data-down="true"]');
            await PAGE.waitForSelector('canvas[data-recovery=""]');
            const X = await PAGE.locator('canvas').evaluate((el) => Number(el.dataset.x));
            await PAGE.mouse.click(480 + ((0.58 - (X + 0.55) * 0.66) * 600) / 4.28, 291);
            await PAGE.waitForFunction(() => document.querySelector('#hits').textContent === '01');
        }
        // Main -> real sparring -> score -> pause/resume -> result -> retry -> home.
        const press = (selector) => PAGE.locator(selector)[MOBILE ? 'tap' : 'click']();
        await press('#home');
        await press('#match-start');
        await PAGE.waitForSelector('canvas[data-x]');
        await PAGE.waitForFunction(() => document.querySelector('#match-time').textContent !== '—');
        assert.equal(await PAGE.locator('#show').isVisible(), false);
        assert.equal(await PAGE.locator('#push').isVisible(), false);
        assert.equal(await PAGE.locator('#player-score').textContent(), '0');
        for (let score = 1; score <= 3; score++) {
            await PAGE.waitForSelector('canvas[data-phase="0"][data-opponent-x]');
            const [x, y] = await PAGE.locator('canvas').evaluate((el) => [
                Number(el.dataset.opponentX),
                Number(el.dataset.opponentY),
            ]);
            if (MOBILE) await PAGE.touchscreen.tap(x, y);
            else await PAGE.mouse.click(x, y);
            console.log('match strike', MOBILE, score, x, y);
            await PAGE.waitForFunction(
                (value) => Number(document.querySelector('#player-score').textContent) >= value,
                score,
            );
            if (score === 1) {
                await press('#pause');
                await PAGE.waitForTimeout(100);
                const time = await PAGE.locator('#match-time').textContent();
                await PAGE.waitForTimeout(1100);
                assert.equal(await PAGE.locator('#match-time').textContent(), time);
                await press('#resume');
            }
        }
        await PAGE.waitForSelector('#match-result:not([hidden])');
        assert.equal(await PAGE.locator('#final-player-score').textContent(), '3');
        await press('#restart-match');
        await PAGE.waitForSelector('canvas[data-x]');
        assert.equal(await PAGE.locator('#player-score').textContent(), '0');
        assert.equal(await PAGE.locator('#opponent-score').textContent(), '0');
        if (!MOBILE) {
            await PAGE.waitForSelector('#match-result:not([hidden])', { timeout: 60_000 });
            assert.equal(await PAGE.locator('#final-opponent-score').textContent(), '3');
            await press('#result-home');
            await PAGE.waitForSelector('#main-menu');
            await PAGE.goBack();
            await PAGE.waitForSelector('body[data-screen="match"] canvas[data-x]');
            assert.equal(await PAGE.locator('#player-score').textContent(), '0');
        } else {
            await press('#home');
            await PAGE.waitForSelector('#main-menu');
        }
        assert.deepEqual(ERRORS, []);
        console.log(MOBILE ? 'touch passed' : 'keyboard and mouse passed');
        await PAGE.close();
    }
} finally {
    await BROWSER.close();
}
