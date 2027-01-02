import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: ['--enable-unsafe-swiftshader'],
});
try {
    for (const game of ['judo', 'sword']) {
        const page = await browser.newPage({
            viewport: { width: 844, height: 390 },
            isMobile: true,
            hasTouch: true,
            reducedMotion: 'no-preference',
        });
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        const url = 'http://127.0.0.1/' + game + '/';
        await page.route(url, (r) =>
            r.fulfill({ path: 'site/' + game + '/index.html', contentType: 'text/html; charset=utf-8' }),
        );
        await page.addInitScript((game) => {
            const demo = (window.demo = {});
            const Native = Worker;
            window.Worker = class extends Native {
                constructor(...args) {
                    super(...args);
                    this.addEventListener('message', ({ data }) => {
                        const f = data.local;
                        if (!f) return;
                        if (demo.finished && f.tick < demo.tick) demo.repeated = true;
                        demo.tick = f.tick;
                        demo.finished ||= f.ended;
                        demo.contact ||= game === 'judo' ? f.ippons + f.opponentIppons > 0 : !!f.result?.impulse;
                        demo.finish ||= game === 'judo' ? f.ended && demo.contact : !!f.cut && !f.ended;
                    });
                }
            };
            // A worker result alone does not prove the home screen presented it.
            // Observe the instanced particle draw, excluding indexed scenery.
            const gl = WebGL2RenderingContext.prototype;
            const draw = gl.drawArraysInstanced;
            gl.drawArraysInstanced = function (...args) {
                if (demo.contact && args[3] > 1 && document.body.dataset.screen === 'home') demo.particles = true;
                return draw.apply(this, args);
            };
        }, game);
        await page.goto(url);
        await page.waitForFunction(() => window.demo.repeated, null, { timeout: 35000 });
        const demo = await page.evaluate(() => window.demo);
        assert.ok(demo.contact && demo.particles && demo.finish, game + ' ' + JSON.stringify(demo));
        await page.locator('#practice').tap();
        await page.waitForFunction(() => document.body.dataset.mode === 'practice');
        assert.deepEqual(errors, []);
        console.log(game, 'home contact, particle draw, finish, restart and practice passed');
        await page.close();
    }
} finally {
    await browser.close();
}
