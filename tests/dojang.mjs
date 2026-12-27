import assert from 'node:assert/strict';
import { READY } from '../src/rig.js';
import { createDojang } from '../src/dojang/simulation.js';
await READY;
function strike(steps, y, jump = false, strafe = false) {
    const GAME = createDojang();
    try {
        let frame;
        for (let i = 0; i < Math.abs(steps); i++) {
            GAME.advance({ dt: 1 / 60, x: Math.sign(steps), z: 0 });
        }
        for (let i = 0; i < 60; i++) {
            frame = GAME.advance({
                dt: 1 / 60,
                x: 0,
                z: strafe && i < 17 ? 1 : 0,
                jump: jump && i === 0,
                target: i === 0 ? { x: 0.328, y, z: 0 } : null,
            });
        }
        assert.equal(frame.root[1], 0);
        assert.equal(frame.hits, Number(frame.last.hit));
        return frame.last;
    } finally {
        GAME.free();
    }
}
const LABELS = new Set(),
    ERRORS = [];
for (const STEPS of [0, 4, 8, 11]) {
    for (const Y of [0.83, 1.29, 1.75]) {
        const LAST = strike(STEPS, Y);
        assert.ok(LAST.hit);
        LABELS.add(LAST.label);
        ERRORS.push(Math.abs(LAST.impact.y - Y));
    }
}
assert.equal(LABELS.size, 4);
assert.ok(Math.max(...ERRORS) < 0.21);
console.log(
    'mean / max vertical foot error (m)',
    ERRORS.reduce((a, b) => a + b, 0) / ERRORS.length,
    Math.max(...ERRORS),
);
assert.equal(strike(-26, 1.29).hit, false);
assert.equal(strike(0, 1.29, false, true).hit, true);
const AIR = strike(0, 1.75, true);
assert.ok(AIR.air && AIR.hit);

// Relative hand motion must survive even when the pelvis is stationary.
const STANCE = createDojang({ mode: 'match' });
try {
    const reach = [];
    for (let i = 0; i < 300; i++) {
        const f = STANCE.advance({ dt: 1 / 120, x: 0, z: 0 });
        if (i > 40) reach.push(f.parts[11][0].x - f.parts[1][0].x);
        assert.ok(f.parts[0][0].y > 0.75 && !f.recovery);
    }
    const sway = Math.max(...reach) - Math.min(...reach);
    assert.ok(sway > 0.08 && sway < 0.4);
    console.log('idle hand travel relative to chest (m)', sway.toFixed(3));
} finally {
    STANCE.free();
}

// A fixed sparring playthrough: the same control path is used by both athletes.
const DUEL = createDojang({ mode: 'match' });
try {
    let f = DUEL.advance({ dt: 1 / 120, x: 0, z: 0 });
    let next = 0,
        impact = null,
        displaced = 0,
        downAt = null,
        riseAt = null,
        recovered = false,
        koClock = null;
    for (let i = 0; i < 3800 && f.match.phase !== 'result'; i++) {
        const p = f.root,
            o = f.opponent.root;
        const distance = Math.hypot(o[0] - p[0], o[2] - p[2]);
        const dx = (o[0] - p[0]) / Math.max(0.001, distance),
            dz = (o[2] - p[2]) / Math.max(0.001, distance);
        const ready = !f.recovery && !f.phase && !f.opponent.recovery;
        const move = ready ? (distance > 1.1 ? 0.65 : distance < 0.9 ? -0.5 : 0) : 0;
        const attack = ready && distance <= 1.15 && distance >= 0.8 && i >= next;
        if (attack) next = i + 100;
        const chest = f.opponent.parts[1][0];
        const previous = f;
        f = DUEL.advance({
            dt: 1 / 120,
            x: move * dx,
            z: move * dz,
            target: attack ? { x: chest.x - dx * 0.14, y: chest.y, z: chest.z - dz * 0.14 } : null,
        });
        assert.ok(Math.abs(f.root[0] - f.parts[0][0].x) < 1e-6 && Math.abs(f.root[2] - f.parts[0][0].z) < 1e-6);
        if (!impact && f.match.opponentHealth < previous.match.opponentHealth) {
            assert.ok(f.last.impulse > 0);
            impact = f.opponent.root;
        }
        if (impact && !recovered) {
            displaced = Math.max(displaced, Math.hypot(f.opponent.root[0] - impact[0], f.opponent.root[2] - impact[2]));
            if (f.opponent.groundedFall) downAt ??= f.clock;
            if (f.opponent.recovery === 'rise') riseAt ??= f.clock;
            recovered = downAt !== null && !f.opponent.recovery;
            if (recovered) {
                assert.ok(riseAt - downAt >= 0.9 && f.clock - riseAt >= 1.25);
                console.log('grounded / rising seconds', riseAt - downAt, f.clock - riseAt);
            }
        }
        if (f.match.phase === 'ending') {
            koClock ??= f.clock;
            assert.equal(f.match.winner, null);
            assert.equal(f.match.opponentHealth, 0);
        }
    }
    assert.ok(recovered && displaced > 0.2);
    assert.equal(f.match.winner, 'player');
    assert.equal(f.match.reason, 'ko');
    assert.ok(koClock !== null && f.clock - koClock >= 1.4);
    assert.ok(f.opponent.groundedFall);
    assert.deepEqual(DUEL.advance({ dt: 0.1, x: 1, z: 0 }), f);
    console.log('sparring: first-hit displacement (m)', displaced.toFixed(3), 'KO', f.match);
} finally {
    DUEL.free();
}
