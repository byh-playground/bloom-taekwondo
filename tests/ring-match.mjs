import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { RingScene } from '../src/dojang/ring-scene.js';
import { READY } from '../src/rig.js';
import { Dojang } from '../src/dojang/simulation.js';
import { RingMatch } from '../src/dojang/ring-match.js';

const fighter = (x, z, down = false) => ({ root: { x, z }, groundedFall: down });
const safe = fighter(0, 0);
const out = fighter(0, -2.3, true);
const ring = new RingMatch();
ring.resolve(fighter(2.2, 0, true), safe, 1, false, false);
ring.resolve(out, safe, 2, false, false);
assert.equal(ring.loss, null, 'Sliding out after falling inside is safe.');
ring.resolve(fighter(0, -2.3), safe, 3, false, false);
assert.equal(ring.loss, null, 'Standing outside does not stop the match.');
ring.resolve(out, safe, 4, false, false);
assert.equal(ring.loss, 'player');
assert.deepEqual(ring.snapshot(out.root, safe.root).point, { x: 0, z: -2.3 });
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

function replay(opening) {
    const game = new Dojang({ mode: 'ring', tourStage: 1 });
    try {
        let f = game.snapshot(),
            next = 0,
            crossed = false,
            returned = false;
        assert.equal(f.match.ring.radius, 2.2);
        for (let t = 0; t < 62 * 60 && f.match.phase !== 'result'; t++) {
            const dx = f.opponent.root[0] - f.root[0],
                dz = f.opponent.root[2] - f.root[2],
                d = Math.hypot(dx, dz);
            const x = dx / Math.max(d, 0.001),
                z = dz / Math.max(d, 0.001);
            const ready = !f.phase && !f.recovery && !f.opponent.recovery;
            // Once the exit and return are verified, concede a real health
            // deficit and press toward the opponent for a ring-out comeback.
            const comeback = t >= 210;
            const speed = comeback ? 0.8 : !ready ? 0 : d > 1.1 ? 0.65 : d < 0.9 ? -0.5 : 0;
            const cmd = { dt: 1 / 60, x: x * speed, z: z * speed };
            if (t < 54) Object.assign(cmd, opening);
            else if (t < 105) {
                const r = Math.hypot(f.root[0], f.root[2]);
                cmd.x = -f.root[0] / r;
                cmd.z = -f.root[2] / r;
            } else if (comeback && f.match.playerHealth + 40 > f.match.opponentHealth) {
                cmd.x = cmd.z = 0;
            } else if (ready && d <= 1.15 && d >= 0.8 && t >= next) {
                next = t + 50;
                const p = f.opponent.parts[1][0];
                cmd.attack = {
                    kind: f.stamina >= 40 ? 'heavy' : 'light',
                    target: { x: p.x - 0.14 * x, y: p.y, z: p.z - 0.14 * z },
                };
            }
            f = game.advance(cmd);
            if (f.opponent.recovery && f.opponent.parts[2][0].y > 1.9) {
                const focus = new Vector3(),
                    offset = new Vector3(0, 5.3, 10);
                const height = RingScene.frame(f, focus, 844 / 390, offset);
                const head = f.opponent.parts[2][0];
                const above = ((head.y - focus.y) * offset.z - (head.z - focus.z) * offset.y) / offset.length();
                assert.ok(above / height < 0.31, 'Keep an airborne opponent below the HUD');
            }
            crossed ||= f.match.ring.playerOutside;
            returned ||= crossed && !f.match.ring.playerOutside;
            if (t === (opening.x === -1 ? 104 : 209)) {
                assert.ok(crossed && returned && f.match.phase === 'fighting');
                assert.equal(f.match.playerHealth, 200);
                if (opening.x === -1) assert.equal(f.match.opponentHealth, 200);
                if (opening.x === -1) return;
            }
        }
        assert.equal(f.match.phase, 'result');
        assert.equal(f.match.reason, 'ring');
        assert.equal(f.match.ring.loss, 'opponent');
        assert.equal(f.match.winner, 'player');
        assert.ok(f.match.playerHealth < f.match.opponentHealth);
        assert.ok(Math.hypot(f.match.ring.point.x, f.match.ring.point.z) > f.match.ring.radius);
        console.log('Ring reversal', f.match);
    } finally {
        game.free();
    }
}
replay({ x: -1, z: 0 });
replay({ x: 0, z: -1 });
