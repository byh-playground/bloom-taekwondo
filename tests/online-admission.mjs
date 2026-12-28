import assert from 'node:assert/strict';
import { OnlineDuel } from '../src/dojang/online-room.js';
import { PeerPoseView } from '../src/dojang/online-pose.js';
import { Dojang } from '../src/dojang/simulation.js';
import { READY } from '../src/rig.js';

class WorkerPort {
    static current;
    sent = [];
    constructor() {
        WorkerPort.current = this;
    }
    postMessage(data) {
        this.sent.push(data);
    }
    emit(data) {
        this.onmessage({ data });
    }
    terminate() {}
}

await READY;
const game = new Dojang({ mode: 'online' });
const frame = { ...game.snapshot(), net: { tick: 0, confirmed: 0, rollbacks: 0 } };
const nativeWorker = globalThis.Worker;
globalThis.Worker = WorkerPort;
try {
    for (const guest of [false, true]) {
        const events = [];
        let pose;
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
            async () => ({ room, matchId: 'admission' }),
        );
        try {
            await duel.join('test');
            const port = WorkerPort.current;
            port.emit({ booted: true });
            port.emit({ ready: true });
            const attack = { kind: 'light', target: { x: 0.4, y: 1.2, z: 0.1 }, age: 0 };
            const command = { x: 0, z: 0, attack };
            assert.equal(duel.active, false, 'WebRTC/Worker ready is not an interactive physical frame');
            assert.equal(duel.sendInput(command), false);
            assert.deepEqual(events, []);
            assert.equal(port.sent.length, 1, 'loading input cannot be queued into the new match');
            port.emit({ frame });
            assert.equal(duel.active, true);
            assert.deepEqual(events, ['start', 'frame']);
            assert.ok(pose.presented);
            assert.equal(duel.sendInput(command), true);
            assert.equal(port.sent.length, 2);
            assert.equal(port.sent[1].command.attack.target.x, guest ? -0.4 : 0.4);
            assert.equal(port.sent[1].command.attack.target.z, guest ? -0.1 : 0.1);
            port.emit({ frame });
            assert.deepEqual(events, ['start', 'frame', 'frame']);
            duel.leave();
            port.emit({ frame });
            assert.equal(duel.active, false);
            assert.equal(duel.sendInput(command), false);
            assert.deepEqual(events, ['start', 'frame', 'frame'], 'closed Worker cannot re-admit stale input');
        } finally {
            duel.leave();
        }
    }
    console.log('Both seats admit exactly once at the first physical frame; fresh input only, no loading replay.');
} finally {
    globalThis.Worker = nativeWorker;
    game.free();
}
