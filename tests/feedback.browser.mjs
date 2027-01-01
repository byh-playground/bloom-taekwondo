import { build } from 'esbuild';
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
    await page.waitForSelector('#strike-fx:visible');
    await page.waitForFunction(() => {
        const fx = document.getElementById('strike-fx');
        const rect = fx.getBoundingClientRect();
        return rect.width > 0 && fx.getContext('2d').getImageData(0, 0, fx.width, fx.height).data.some(Boolean);
    });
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
    // The initial splash clears quickly, but the last fragments can bounce
    // for almost a second. Wait for the actual overlay to settle.
    await page.waitForFunction(
        () => {
            const c = document.querySelector('#strike-fx');
            return !c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(Boolean);
        },
        null,
        { timeout: 3000, polling: 80 },
    );
    const { bySound, lastError } = await state();
    assert.equal(bySound.bagHeavy, 1, 'One confirmed contact through both delivery paths');
    assert.equal(lastError, null);
    assert.equal(await page.innerText('#hits'), '01');
    await page.click('#game-menu');
    await page.click('#pause-home');
    await page.click('#practice-start');
    await page.waitForSelector('#arena[data-last-id="0"]');
    await page.mouse.click(154, 245);
    await page.waitForSelector('#arena[data-last-id="1"]');
    await page.waitForFunction(() => document.querySelector('#arena').dataset.phase === '0');
    assert.equal(await page.innerText('#hits'), '00');
    const miss = (await state()).bySound;
    assert(!miss.bag && !miss.pad && !miss.crack && miss.bagHeavy === 1);
    await page.click('#game-menu');
    await page.click('#sound-details > summary');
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
    // Compare identical contact samples on a real canvas without relying on GPU readback timing.
    const fxPage = await browser.newPage();
    const bundle = await build({
        entryPoints: ['src/dojang/strike-effects.js'],
        bundle: true,
        write: false,
        format: 'iife',
        globalName: 'TestFX',
    });
    await fxPage.addScriptTag({ content: bundle.outputFiles[0].text });
    const samples = await fxPage.evaluate(() => {
        const canvas = document.createElement('canvas');
        let lowest;
        const scene = {
            width: 512,
            height: 288,
            worldToScreenInto(x, y, z, out) {
                lowest = Math.min(lowest, y);
                out.x = 256 + x * 90;
                out.y = 144 - (y - 1.2) * 90;
                return out;
            },
        };
        const fx = new window.TestFX.StrikeEffects(canvas, scene);
        const frame = { clock: 0, root: [0, 0, 0] };
        const measure = (flags, age, reduced = false, ring = false) => {
            fx.reset();
            lowest = 0;
            frame.match = ring ? { ring: { radius: 2.55 } } : undefined;
            frame.opponent = ring ? { root: [0, 0, 0] } : undefined;
            fx.hit({
                point: { x: 0, y: 1.2, z: 0 },
                clock: 0,
                speed: 7,
                kind: 'heavy',
                incoming: { x: 1, y: 0, z: 0 },
                ...flags,
            });
            frame.clock = age;
            fx.paint(frame, reduced);
            const pixels = canvas.getContext('2d').getImageData(0, 0, 512, 288).data;
            let ink = 0,
                drops = 0,
                core = 0;
            for (let i = 3; i < pixels.length; i += 4)
                if (pixels[i] > 48) {
                    ink++;
                    // Cool, low-saturation droplets are specific to head contact.
                    if (pixels[i - 1] > pixels[i - 3] + 14 && pixels[i - 3] > 160) drops++;
                    const n = i >> 2;
                    if (Math.hypot((n % 512) - 256, (n >> 9) - 144) < 12) core++;
                }
            return { ink, core, lowest, drops };
        };
        return {
            main: measure({ kind: 'light' }, 0.016),
            follow: measure({ kind: 'light' }, 0.1),
            // Compare the spray itself, without counting the KO vignette.
            light: measure({ kind: 'light' }, 0.05),
            heavy: measure({}, 0.05),
            knockout: measure({ kind: 'light', ko: true, secondary: true }, 0.05),
            ringWinner: measure({ kind: 'light', decisive: true }, 0.05),
            head: measure({ head: true }, 0),
            sweat: measure({ head: true }, 0.18),
            body: measure({}, 0.18),
            push: measure({ technique: 'short' }, 0),
            secondary: measure({ counter: true, secondary: true }, 0.016),
            break: measure({ broken: true }, 0.016),
            late: measure({ broken: true }, 0.15),
            counter: measure({ counter: true }, 0.016),
            finish: measure({ ko: true }, 0.05),
            ko: measure({ ko: true }, 0.2),
            reduced: measure({}, 0.016, true),
            reducedKO: measure({ ko: true }, 0.016, true),
            embers: measure({}, 0.56),
            edge: measure({ point: { x: 2.5, y: 1.2, z: 0 } }, 0.56, false, true),
            clear: measure({ ko: true }, 1),
        };
    });
    assert.ok(samples.main.ink > samples.reduced.ink && samples.reduced.ink > 0);
    assert.ok(samples.main.ink < 2000, 'ordinary strike stays close to the point of contact');
    assert.ok(samples.follow.ink > 1400 && samples.follow.ink < 4500, 'visible follow-through without a full burst');
    assert.ok(samples.heavy.ink > 1.5 * samples.light.ink, 'heavy contact has a distinct burst');
    assert.ok(samples.knockout.ink > 1.5 * samples.heavy.ink, 'a deciding light kick gets the strongest burst');
    assert.deepEqual(samples.ringWinner, samples.knockout, 'confirmed ring winner uses the same particle tier');
    assert.ok(samples.sweat.drops > 0 && samples.body.drops === 0, 'only a head strike scatters droplets');
    assert.ok(samples.break.ink > samples.main.ink && samples.counter.ink > samples.main.ink);
    for (const [name, sample] of Object.entries(samples)) {
        if (['reduced', 'reducedKO', 'clear'].includes(name))
            assert.equal(sample.core, 0, name + ' must keep the contact point clear');
        else if (['main', 'head', 'push', 'break', 'counter'].includes(name))
            assert.ok(sample.core > 0, name + ' must have a brief contact flash');
        if (name !== 'clear' && name !== 'edge') assert.ok(sample.ink > 0, name + ' must show contact');
    }
    assert.equal(samples.embers.lowest, 0, 'fallen fragments stay on the mat');
    assert.ok(samples.edge.lowest < -0.1, 'fragments fly past the cliff edge and below the mat');
    assert.ok(samples.secondary.ink < samples.counter.ink, 'no second focus on simultaneous hits');
    assert.ok(
        samples.late.core < samples.main.core && samples.embers.ink < samples.main.ink,
        'particles disperse and cool',
    );
    assert.ok(samples.ko.ink > 0 && samples.clear.ink === 0);
    console.log('Impact coverage and clear centre', samples);
} finally {
    await browser.close();
}
