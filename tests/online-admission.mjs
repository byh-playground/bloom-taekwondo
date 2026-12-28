import assert from 'node:assert/strict';
import { OnlineDuel } from '../src/dojang/online-room.js';
import { PeerPoseView } from '../src/dojang/online-pose.js';
import { Dojang } from '../src/dojang/simulation.js';
import { READY } from '../src/rig.js';

class HostPort {
    sent = [];
    async start() {}
    send(command) {
        this.sent.push(command);
        return true;
    }
    get inputs() {
        return this.sent.filter((m) => m.type === 'online-input');
    }
}
await READY;
const game = new Dojang({ mode: 'online' });
const frame = { ...game.snapshot(), net: { tick: 0, confirmed: 0, rollbacks: 0 } };
try {
    for (const guest of [false, true]) {
        const events = [],
            host = new HostPort();
        let pose;
        const reliable = [];
        const room = {
            role: guest ? 'join' : 'host',
            opened: Promise.resolve(),
            subscribe() {},
            app: { subscribe() {}, send() {} },
            transport: { subscribe() {}, send() {} },
            close() {},
        };
        const duel = new OnlineDuel(
            () => {},
            () => {
                events.push('start');
                pose = new PeerPoseView();
            },
            (f) => {
                events.push('frame');
                pose.capture(f, 100);
                if (!pose.presented) pose.sample(100);
            },
            host,
            async () => ({ room, matchId: 'admission' }),
            (stable, confirmed) => reliable.push({ stable, confirmed }),
        );
        try {
            await duel.join('test');
            const generation = host.sent.find((m) => m.type === 'online-start').connectionId;
            const attack = { kind: 'light', target: { x: 0.4, y: 1.2, z: 0.1 }, age: 0 };
            const command = { x: 0, z: 0, attack };
            assert.equal(duel.active, false, 'WebRTC/host ready is not an interactive physical frame');
            assert.equal(duel.sendInput(command), false);
            assert.deepEqual(events, []);
            assert.equal(host.inputs.length, 0, 'loading input cannot be queued');
            duel.frame(frame, 'wrong generation');
            assert.equal(duel.active, false);
            duel.frame(frame, generation);
            assert.equal(duel.active, true);
            assert.deepEqual(events, ['start', 'frame']);
            assert.ok(pose.presented);
            assert.equal(duel.sendInput(command), true);
            assert.equal(host.inputs.length, 1);
            assert.equal(host.inputs[0].command.attack.target.x, guest ? -0.4 : 0.4);
            assert.equal(host.inputs[0].command.attack.target.z, guest ? -0.1 : 0.1);
            const confirmed = {
                last: frame.last,
                hits: frame.hits,
                poise: frame.poise,
                opponent: { last: frame.opponent.last, hits: frame.opponent.hits, poise: frame.opponent.poise },
                match: { ...frame.match, opponentHealth: 80 },
            };
            duel.event({ type: 'duel-confirmed', generation, confirmed: 1, stable: confirmed });
            duel.event({ type: 'duel-confirmed', generation, confirmed: 1, stable: confirmed });
            assert.equal(
                reliable.length,
                1,
                'confirmed health/contact survives missing visual sample without duplication',
            );
            assert.equal(reliable[0].stable.match[guest ? 'playerHealth' : 'opponentHealth'], 80);
            duel.frame(frame, generation);
            assert.deepEqual(events, ['start', 'frame', 'frame']);
            duel.event({
                type: 'duel-confirmed',
                generation,
                confirmed: 2,
                stable: { ...confirmed, match: { ...confirmed.match, phase: 'result', winner: 'player' } },
            });
            assert.equal(reliable.length, 2, 'result arrives independently of a visual sample');
            assert.equal(reliable[1].stable.match.winner, guest ? 'opponent' : 'player');
            assert.equal(duel.sendInput(command), false);
            duel.leave();
            duel.frame(frame, generation);
            assert.equal(duel.active, false);
            assert.equal(duel.sendInput(command), false);
            assert.deepEqual(events, ['start', 'frame', 'frame'], 'closed generation cannot re-admit stale input');
        } finally {
            duel.leave();
        }
    }
    console.log('Both seats admit exactly once at the first physical frame; fresh input only, no loading replay.');
} finally {
    game.free();
}
