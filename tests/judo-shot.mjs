import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const root = process.cwd();
const types = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.json': 'application/json',
    '.css': 'text/css',
};
const server = createServer(async (req, res) => {
    try {
        const path = join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
        const data = await readFile(path);
        res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' });
        res.end(data);
    } catch {
        res.writeHead(404);
        res.end();
    }
});
await new Promise((r) => server.listen(0, r));
const port = server.address().port;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
page.on('console', (m) => {
    if (m.type() === 'error') console.log('CONSOLE', m.text());
});
await page.goto(`http://localhost:${port}/judo.html`);
await page.waitForFunction(() => globalThis.__judo, null, { timeout: 20000 });
await page.waitForTimeout(600);
await page.screenshot({ path: '/tmp/judo-1-start.png' });
// Walk toward opponent (D = +x) until grip, then lift right foot + whip.
await page.keyboard.down('KeyD');
await page.waitForFunction(() => globalThis.__judo.match.gripped, null, { timeout: 8000 });
await page.keyboard.up('KeyD');
await page.waitForTimeout(400);
await page.screenshot({ path: '/tmp/judo-2-grip.png' });
await page.mouse.move(640, 420);
await page.mouse.down({ button: 'right' });
await page.waitForTimeout(450);
await page.screenshot({ path: '/tmp/judo-3-lift.png' });
for (let i = 0; i < 6; i++) {
    await page.mouse.move(640 + (i % 2 ? -260 : 260), 520, { steps: 4 });
    await page.waitForTimeout(120);
}
await page.screenshot({ path: '/tmp/judo-4-swing.png' });
await page.mouse.up({ button: 'right' });
await page.waitForTimeout(900);
await page.screenshot({ path: '/tmp/judo-5-after.png' });
const state = await page.evaluate(() => {
    const m = globalThis.__judo.match;
    return {
        gripped: m.gripped,
        pHip: m.player.hipHeight(),
        oHip: m.opponent.hipHeight(),
        pFalls: m.player.falls,
        oFalls: m.opponent.falls,
        dist: m.player.root.distanceTo(m.opponent.root),
    };
});
console.log(JSON.stringify(state));
// Mobile viewport + touch buttons.
const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
});
await mobile.goto(`http://localhost:${port}/judo.html`);
await mobile.waitForFunction(() => globalThis.__judo, null, { timeout: 20000 });
await mobile.waitForTimeout(800);
await mobile.screenshot({ path: '/tmp/judo-6-mobile.png' });
await browser.close();
server.close();
console.log('done');
