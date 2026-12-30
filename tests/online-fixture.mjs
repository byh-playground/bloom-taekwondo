import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

export const site = process.env.SITE || 'http://127.0.0.1/';

// Route Nostr discovery and ICE messages only between local Playwright contexts.
// The SDK still signs, verifies and exchanges real WebRTC offers and answers.
export function localRelay() {
    const subscriptions = new Map();
    const send = (ws, frame) => ws.send(JSON.stringify(frame));
    return (ws) => {
        const url = ws.url();
        ws.onClose(() => subscriptions.delete(ws));
        ws.onMessage((payload) => {
            const [type, id, filter] = JSON.parse(payload);
            if (type === 'REQ') {
                subscriptions.set(ws, { id, tag: filter['#d'][0] });
                send(ws, ['EOSE', id]);
            } else if (type === 'EVENT') {
                const event = id;
                send(ws, ['OK', event.id, true, '']);
                for (const [other, sub] of subscriptions)
                    if (
                        other !== ws &&
                        other.url() === url &&
                        event.tags.some(([key, value]) => key === 'd' && value === sub.tag)
                    )
                        send(other, ['EVENT', sub.id, event]);
            } else if (type === 'CLOSE') subscriptions.delete(ws);
        });
    };
}
export const launch = () =>
    chromium.launch({
        executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
        args: [
            '--disable-webgl',
            '--disable-background-timer-throttling',
            '--disable-renderer-backgrounding',
            '--disable-backgrounding-occluded-windows',
        ],
    });

export async function peerPage(browser, mobile, signal, errors) {
    const page = await browser.newPage({
        viewport: mobile ? { width: 844, height: 390 } : { width: 960, height: 600 },
        isMobile: mobile,
        hasTouch: mobile,
        serviceWorkers: 'block',
    });
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(15000);
    await page.routeWebSocket(/.*/, signal);
    await page.addInitScript(() => {
        const Peer = window.RTCPeerConnection;
        const peers = [];
        window.connectedPeer = () => peers.findIndex((pc) => pc.connectionState === 'connected');
        window.RTCPeerConnection = class extends Peer {
            constructor(config) {
                super({ ...config, iceServers: [] });
                peers.push(this);
            }
        };
    });
    if (!process.env.SITE)
        await page.route('http://127.0.0.1/**', async (route) => {
            const file = new URL(route.request().url()).pathname.slice(1) || 'index.html';
            if (file !== 'index.html' && !/^gamekit-app\/[\w.-]+\.js$/.test(file)) return route.abort();
            await route.fulfill({
                body: await readFile('site/' + file),
                contentType: file.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8',
            });
        });
    return page;
}
