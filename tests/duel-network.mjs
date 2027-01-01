import assert from 'node:assert/strict';
import { localRelay } from './online-fixture.mjs';
const relay = localRelay();
const joins = [],
    waiting = new Map();
const send = (ws, frame) => ws.send(JSON.stringify(frame));
export function signal(ws) {
    if (new URL(ws.url()).pathname !== '/matchmaking') return relay(ws);
    let assignment;
    const cancel = () => waiting.delete(ws);
    ws.onClose(cancel);
    ws.onMessage((payload) => {
        const msg = JSON.parse(payload);
        if (msg.type === 'cancel') return cancel();
        if (msg.type === 'accept') {
            assert.equal(assignment.id, msg.matchId);
            assignment.accepted.add(ws);
            if (assignment.accepted.size === 2)
                for (const socket of assignment.accepted) send(socket, { type: 'start', matchId: assignment.id });
            return;
        }
        assert.equal(msg.type, 'join');
        assert.equal(msg.gameCode, 'taekwondo');
        assert.ok(['sword', 'sparring'].includes(msg.mode));
        joins.push(msg.mode);
        send(ws, { type: 'queued' });
        const key = JSON.stringify([msg.gameCode, msg.version, msg.mode]);
        const peer = [...waiting.values()].find((entry) => entry.key === key);
        const pair = (match, role) => {
            assignment = match;
            send(ws, {
                type: 'matched',
                matchId: match.id,
                roomCode: '7421',
                namespace: msg.gameCode + ':match:' + match.id,
                role,
            });
        };
        if (!peer) return waiting.set(ws, { key, pair, ws });
        waiting.delete(peer.ws);
        const match = { id: 'test-' + joins.length, accepted: new Set() };
        peer.pair(match, 'host');
        pair(match, 'join');
    });
}

// Apply the same delay to transfers on the window and in the worker.
// Probe/ack traffic stays on the same ordered path as simulation packets.
export function delayNetwork(rtt) {
    function install(ms) {
        if (globalThis.delayInstalled) return;
        globalThis.delayInstalled = true;
        if (!globalThis.RTCDataChannel) return;
        if (!globalThis.document) {
            const post = globalThis.postMessage.bind(globalThis);
            globalThis.postMessage = function (data, ...args) {
                const net = (data?.local ?? data?.event?.metadata)?.net;
                if (net) {
                    net.simulationPackets = globalThis.directPackets || 0;
                    net.posted = performance.timeOrigin + performance.now();
                }
                return post(data, ...args);
            };
        }
        const original = RTCDataChannel.prototype.send;
        RTCDataChannel.prototype.send = function (bytes) {
            if (this.label.startsWith('simulation-') && typeof bytes !== 'string')
                globalThis.directPackets = (globalThis.directPackets || 0) + 1;
            if (!ms) return original.call(this, bytes);
            const copy = bytes.slice(0);
            setTimeout(() => {
                if (this.readyState === 'open') original.call(this, copy);
            }, ms / 2);
        };
    }
    install(rtt);
    const prelude = '(' + install.toString() + ')(' + rtt + ');\n';
    const Original = Blob;
    window.Blob = class extends Original {
        constructor(parts, opts) {
            super(opts?.type === 'text/javascript' ? [prelude, ...parts] : parts, opts);
        }
    };
}
