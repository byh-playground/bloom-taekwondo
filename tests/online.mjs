import assert from 'node:assert/strict';
import { RemoteSeat, OnlineDuel } from '../src/dojang/online.js';
import { DuelFrame } from '../src/dojang/online-frame.js';
import { PeerPoseView } from '../src/dojang/online-pose.js';
import { READY } from '../src/rig.js';
import { createDojang } from '../src/dojang/simulation.js';
const seat = new RemoteSeat();
const msg = {
    seq: 1,
    anchor: 2,
    offset: 45,
    x: -1,
    z: 0,
    jump: true,
    attack: { kind: 'light', age: 0.012, target: { x: 0, y: 1.2, z: 0 } },
};
seat.record(2, 1000);
assert.equal(seat.accept({ ...msg, attack: { ...msg.attack, age: -0.02 } }, 1090), false);
assert.equal(seat.accept({ ...msg, attack: { ...msg.attack, target: { x: 4000, y: 1, z: 0 } } }, 1090), false);
assert.equal(seat.accept({ ...msg, anchor: 11 }, 1090), false);
assert.ok(seat.accept(msg, 1090));
assert.equal(seat.accept(msg, 1091), false);
assert.ok(Math.abs(seat.read(1100).attack.age - 0.067) < 1e-7);
assert.equal(seat.read(1100).attack, null);
assert.ok(seat.accept({ ...msg, seq: 2, offset: 5 }, 1180)); // movement lease valid; stale attack and jump rejected
assert.equal(seat.read(1180).attack, null);
assert.equal(seat.read(1480).x, 0);
await READY;
const sim = createDojang({ mode: 'online' });
try {
    let f;
    for (let t = 0; t < 75; t++) f = sim.advance({ dt: 1 / 60, x: 0, z: 0, remote: { x: 0, z: 0 } });
    assert.equal(f.match.playerHealth, 100);
    assert.equal(f.match.opponentHealth, 100);
    assert.equal(f.opponent.hits, 0);
    const target = f.parts[1][0];
    for (let i = 0; i < 80; i++)
        f = sim.advance({
            dt: 1 / 60,
            x: 0,
            z: 0,
            remote: { x: 0, z: 0, attack: i === 0 ? { kind: 'light', target, age: 0 } : null },
        });
    assert.ok(f.match.playerHealth < 100, 'guest contact must damage host');
    assert.equal(f.opponent.last.id, 1);
    const raw = DuelFrame.pack(14, f),
        decoded = DuelFrame.unpack(raw);
    assert.equal(decoded.seq, 14);
    assert.ok(OnlineDuel.validFrame(decoded.f));
    assert.equal(OnlineDuel.validFrame({ ...decoded.f, parts: [] }), false);
    assert.equal(OnlineDuel.validFrame({ ...decoded.f, match: { ...decoded.f.match, playerHealth: 101 } }), false);
    const guest = OnlineDuel.forGuest(decoded.f);
    assert.equal(guest.match.playerHealth, f.match.opponentHealth);
    assert.deepEqual(guest.root, f.opponent.root);
    const render = new PeerPoseView();
    render.capture(guest, 1000);
    assert.ok(render.sample(1000).parts.length);
    console.log(
        'Two physical player slots; remote hit, source age, duplicate and stale rejection. One snapshot:',
        raw.length,
        'bytes',
    );
} finally {
    sim.free();
}
