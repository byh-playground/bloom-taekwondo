import assert from 'node:assert/strict';
import { launch, localRelay, peerPage, site } from './online-fixture.mjs';

const browser = await launch();
const errors = [],
    relay = localRelay();
let matchmaking = 0,
    sockets = 0;
function signal(ws) {
    if (new URL(ws.url()).pathname === '/matchmaking') {
        matchmaking++;
        return ws.close();
    }
    sockets++;
    relay(ws);
}

async function open(mobile, url, expired = false) {
    const p = await peerPage(browser, mobile, signal, errors);
    // No external clipboard, OS share sheet or recipient is used.
    await p.addInitScript((touch) => {
        window.copies = [];
        window.shares = [];
        Object.defineProperties(navigator, {
            clipboard: { value: { writeText: async (value) => window.copies.push(value) } },
            canShare: { value: () => touch },
            share: {
                value: touch
                    ? async (data) => {
                          window.shares.push(data);
                          if (window.holdShare) await new Promise((resolve) => (window.dismissShare = resolve));
                      }
                    : undefined,
            },
        });
    }, mobile);
    // Only the expired invite page has a simulated clock. The two duel
    // clocks and the Nostr relay handshake use real time.
    if (expired) await p.clock.setFixedTime(new Date(Date.now() + 6 * 60 * 1000));
    await p.goto(url);
    return p;
}
// Emulate the visibility edge, not elapsed game time or the RTC handshake.
async function visibility(page, hidden) {
    await page.evaluate((value) => {
        Object.defineProperty(document, 'hidden', { configurable: true, value });
        document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
}
async function invite(page, mobile, mode) {
    const press = (selector) => page.locator(selector)[mobile ? 'tap' : 'click']();
    await press('#online-start');
    await page.waitForSelector('#online-select[open]');
    const friends = page.locator('#invite-friends');
    assert.equal(await friends.getAttribute('aria-pressed'), 'false');
    await press('#invite-friends');
    assert.equal(await friends.getAttribute('aria-pressed'), 'true');
    await press('#online-' + mode);
    await page.waitForSelector('#invite-room[open]');
    await page.waitForFunction(() => document.querySelector('#invite-url').value.includes('#invite='));
    const field = page.locator('#invite-url');
    assert.ok(await field.evaluate((e) => e.readOnly));
    const link = await field.inputValue();
    assert.equal(new URL(link).origin, new URL(site).origin);
    assert.equal(new URL(link).pathname, new URL(site).pathname);
    assert.ok((await page.locator('#invite-title').innerText()).includes(mode === 'ring' ? '장외전' : '기본 겨루기'));
    assert.match(new URL(link).hash, /^#invite=.+/);
    if (mobile) {
        await page.waitForFunction(() => window.shares.length > 0);
        assert.equal(await page.evaluate(() => window.shares.at(-1).url), link);
        await press('#invite-share');
        await page.waitForFunction(() => window.shares.length === 2);
        assert.equal(await page.evaluate(() => window.shares[1].url), link);
    } else {
        await page.waitForFunction((url) => window.copies.at(-1) === url, link);
    }
    const count = await page.evaluate(() => window.copies.length);
    await press('#invite-copy');
    await page.waitForFunction((n) => window.copies.length === n + 1, count);
    assert.equal(await page.evaluate(() => window.copies.at(-1)), link);
    assert.ok(await page.locator('#invite-status').innerText());
    return link;
}
async function badLink(link, expired = false) {
    const before = sockets;
    const p = await open(false, link, expired);
    await p.waitForSelector('#invite-room[open] #invite-status');
    assert.match(await p.locator('#invite-status').innerText(), expired ? /만료/ : /올바른 초대 링크/);
    assert.ok(await p.locator('#invite-tools').isHidden());
    assert.equal(sockets, before, 'reject an invalid invite before contacting any relay');
    await p.click('#invite-cancel');
    await p.waitForSelector('#online-start:enabled');
    assert.ok(await p.locator('#invite-room').isHidden());
    assert.equal(await p.locator('body[data-seat]').count(), 0);
    await p.close();
}
async function start(players, ring, wins) {
    return Promise.all(
        players.map(async (p, i) => {
            await p.waitForSelector(
                'body[data-seat] #arena[data-match-phase="fighting"][data-player-health="200"][data-opponent-health="200"]',
                { timeout: 30000 },
            );
            await p.waitForFunction(() => document.querySelector('#arena').dataset.netConfirmed > 0);
            assert.ok(await p.locator('#invite-room').isHidden());
            assert.equal(await p.locator('body').getAttribute('data-seat'), i === 0 ? 'blue' : 'red');
            assert.equal(await p.locator('body[data-ring]').count(), Number(ring));
            assert.equal(await p.locator('#opponent-name').textContent(), ring ? '장외전 · 상대' : '상대');
            assert.equal(await p.locator('#player-wins').textContent(), (i === 0 ? 0 : wins) + '승');
            const peer = await p.evaluate(() => window.connectedPeer());
            assert.ok(peer >= 0);
            return peer;
        }),
    );
}
try {
    const host = await open(false, site);
    const cancelled = await invite(host, false, 'sparring');
    await host.click('#invite-cancel');
    await host.waitForSelector('#online-start:enabled');
    assert.ok(await host.locator('#invite-room').isHidden());
    assert.equal(await host.locator('#invite-url').inputValue(), '');
    await host.reload();
    await host.waitForSelector('#online-start:enabled');
    assert.ok(await host.locator('#invite-room').isHidden(), 'cancelled invitation stays cancelled');
    await badLink(new URL('#invite=notvalid', site).href);
    await badLink(cancelled, true);

    const ring = await invite(host, false, 'ring');
    assert.notEqual(ring, cancelled);
    // Deliberately wait for room advertisement before a fresh context follows
    // the link. No clicks/keyboard input are sent on the guest until the result.
    await host.waitForTimeout(1800);
    assert.ok(await host.locator('#invite-room').isVisible());
    const guest = await open(true, ring);
    const players = [host, guest];
    const peers = await start(players, true, 0);
    await host.keyboard.down('a');
    try {
        await Promise.all(players.map((p) => p.waitForSelector('#match-result[open]')));
    } finally {
        await host.keyboard.up('a');
    }
    for (const [i, p] of players.entries()) {
        assert.equal(await p.locator('#arena').getAttribute('data-match-reason'), 'ring');
        assert.equal(await p.locator('#series-player').innerText(), String(i));
        assert.equal(await p.locator('#series-opponent').innerText(), String(1 - i));
    }
    await host.click('#restart-match');
    await guest.waitForSelector('#rematch-status[data-state="offered"]');
    await guest.tap('#restart-match');
    assert.deepEqual(await start(players, true, 1), peers);
    await Promise.all(players.map((p) => p.close()));

    const phone = await open(true, site);
    const sparring = await invite(phone, true, 'sparring');
    await phone.evaluate(() => (window.holdShare = true));
    await phone.tap('#invite-share');
    await phone.waitForFunction(() => !!window.dismissShare);
    // Opening a link while this game is already loaded may only change
    // the fragment. The game must see it before navigation normalizes it.
    const desktop = await open(false, site);
    await desktop.waitForSelector('#arena[data-simulation-mode]');
    await desktop.goto(sparring);
    await desktop.waitForSelector('#invite-room[open]');
    assert.ok(await phone.locator('#invite-room').isVisible());
    assert.equal(await desktop.evaluate(() => window.connectedPeer()), -1);
    await visibility(phone, true);
    await phone.evaluate(() => window.dismissShare());
    await desktop.reload();
    await desktop.waitForSelector('#invite-room[open]');
    assert.ok(await desktop.locator('#invite-tools').isHidden(), 'restored guest keeps its seat');
    await visibility(desktop, true);
    await phone.reload();
    await phone.waitForSelector('#invite-room[open]');
    assert.equal(await phone.locator('#invite-url').inputValue(), sparring);
    assert.deepEqual(await phone.evaluate(() => [window.shares.length, window.copies.length]), [0, 0]);
    assert.ok(await phone.locator('#invite-time').isVisible());
    await desktop.evaluate(() => {
        Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
        window.dispatchEvent(new Event('offline'));
    });
    await visibility(desktop, false);
    assert.match(await desktop.locator('#invite-status').innerText(), /인터넷/);
    await desktop.evaluate(() => {
        delete navigator.onLine;
        window.dispatchEvent(new Event('online'));
    });
    await start([phone, desktop], false, 0);
    await Promise.all(
        [phone, desktop].map(async (p) => {
            assert.equal(
                await p.evaluate(() => Object.values(sessionStorage).some((v) => v.includes('#invite='))),
                false,
            );
        }),
    );
    assert.equal(matchmaking, 0, 'friend invitations must never open the public queue');
    assert.deepEqual(errors, []);
    console.log('Direct invites: share sheet, app return, host/guest reload, cancel, expiry and rematch passed.');
} finally {
    await browser.close();
}
