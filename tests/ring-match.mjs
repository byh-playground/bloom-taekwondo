import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { RingScene } from '../src/dojang/ring-scene.js';
import { READY } from '../src/rig.js';
import { Dojang } from '../src/dojang/simulation.js';
import { RingMatch } from '../src/dojang/ring-match.js';

const fighter = (x, z, hipHeight = 0.95) => ({ root: { x, z }, hipHeight });
const safe = fighter(0, 0);
const out = fighter(0, -3, -0.1);
const ring = new RingMatch();
ring.resolve(fighter(2.4, 0, 0.1), safe, 1, false, false);
ring.resolve(fighter(0, -2.7, 0.2), safe, 2, false, false);
assert.equal(ring.loss, null, 'A knockdown on the platform or flight above the lip is safe.');
ring.resolve(out, safe, 3, false, false);
assert.equal(ring.loss, 'player');
assert.deepEqual(ring.snapshot(out.root, safe.root).point, { x: 0, z: -3 });
for (const other of [true, false]) {
    const draw = new RingMatch();
    draw.resolve(out, other ? out : safe, 5, false, !other);
    assert.equal(draw.loss, 'both', 'Simultaneous exits or mixed KO and ring-out draw.');
}
const evasion = new RingMatch();
const move = { x: 0.65, z: 0 };
evasion.steer(move, { x: 2.08, z: 0 }, { x: -1, z: 0 }, 1.1, true);
assert.ok(move.x < 0 && Math.abs(move.z) > 0.5, 'Cut across the edge when a direct return is blocked.');
await READY;

function replay(test, mode = 'ring') {
    const game = new Dojang({ mode, tourStage: 1 });
    try {
        return test(game.snapshot(), (x, z, attack) => game.advance({ dt: 1 / 60, x, z, attack }));
    } finally {
        game.free();
    }
}
const radius = (who) => Math.hypot(who.root[0], who.root[2]);
const chestKick = (f, kind, x = 1, z = 0) => {
    const p = f.opponent.parts[1][0];
    return { kind, target: { x: p.x - 0.14 * x, y: p.y, z: p.z - 0.14 * z } };
};

replay((f, step) => {
    assert.equal(f.match.maxHealth, 200);
    assert.equal(f.match.duration, 60);
    assert.equal(f.match.ring.radius, 2.55);
    let warned = false;
    for (let t = 0; t < 90; t++) {
        f = step(t < 36 ? -1 : t < 66 ? 1 : 0, 0);
        warned ||= f.match.ring.playerOutside;
        assert.ok(!f.match.ring.playerFalling);
    }
    assert.ok(warned && !f.match.ring.playerOutside && f.match.phase === 'fighting');
});

for (const [x, z] of [
    [-1, 0],
    [0, 1],
    [-0.7, -0.7],
]) {
    replay((f, step) => {
        let airborne = false,
            below = false;
        for (let i = 0; i < 220 && f.match.phase !== 'result'; i++) {
            f = step(x, z);
            const { playerFalling, loss, radius: edge } = f.match.ring;
            if (playerFalling && !loss) {
                assert.ok(radius(f) > edge && f.parts[0][0].y >= 0);
                airborne = true;
            }
            if (loss) {
                assert.ok(f.parts[0][0].y < 0);
                below = true;
            }
        }
        assert.ok(airborne && below && f.parts[0][0].y < -3, 'Gravity carries the body below the edge.');
        assert.equal(f.match.winner, 'opponent');
        assert.equal(f.match.reason, 'ring');
        assert.equal(f.match.playerHealth, 200);
    });
}
replay((f, step) => {
    for (let i = 0; i < 100; i++) f = step(-1, 0);
    assert.ok(!f.match.ring && f.parts[0][0].y > 0 && radius(f) > ring.radius);
}, 'match');

function displacement(kind) {
    return replay((f, step) => {
        let atContact,
            farthest = 0;
        for (let i = 0; i < 85; i++) {
            f = step(0, 0, i === 12 ? chestKick(f, kind) : undefined);
            if (!f.hits) continue;
            atContact ??= radius(f.opponent);
            farthest = Math.max(farthest, radius(f.opponent));
            assert.ok(!f.opponent.recovery && !f.match.ring.opponentFalling);
        }
        assert.equal(f.hits, 1);
        return farthest - atContact;
    });
}
const light = displacement('light'),
    heavy = displacement('heavy');
assert.ok(light > 0.25 && heavy > light + 0.2, 'Even a balanced target travels farther on a heavy kick.');

replay((f, step) => {
    for (let t = 0; t < 450 && f.match.phase !== 'result'; t++) {
        const dx = f.opponent.root[0] - f.root[0],
            dz = f.opponent.root[2] - f.root[2];
        const d = Math.hypot(dx, dz),
            x = dx / d,
            z = dz / d;
        const ready = !f.phase && !f.recovery && !f.opponent.recovery && d <= 1.15;
        f = step(0.7 * x, 0.7 * z, ready ? chestKick(f, 'heavy', x, z) : undefined);
        if (f.match.ring.opponentFalling) continue;
        const focus = new Vector3(),
            offset = new Vector3(0, 5.3, 10);
        const height = RingScene.frame(f, focus, 844 / 390, offset);
        const head = f.opponent.parts[2][0];
        const above = ((head.y - focus.y) * offset.z - (head.z - focus.z) * offset.y) / offset.length();
        assert.ok(above / height < 0.31, 'Keep an airborne opponent below the HUD');
    }
    assert.ok(f.hits >= 2 && f.match.opponentHealth > 0);
    assert.equal(f.match.winner, 'player');
    assert.equal(f.match.reason, 'ring');
    assert.equal(f.match.ring.loss, 'opponent');
    assert.ok(Math.hypot(f.match.ring.point.x, f.match.ring.point.z) > f.match.ring.radius);
    console.log('Cliff duel', { light, heavy, hits: f.hits, loss: f.match.ring.loss });
});
