import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { READY, RigPose, NeckPoseProjection } from '../src/rig.js';
import { Dojang } from '../src/dojang/simulation.js';
await READY;

// Published neck poses stay inside the ball-joint cone and keep the torso joint pivot.
{
    const neck = new NeckPoseProjection();
    const raw = (q) => ({ x: q.x, y: q.y, z: q.z, w: q.w });
    const torsoQ = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.3),
        torso = [{ x: 0.1, y: 1.2, z: -0.05 }, raw(torsoQ)],
        rest = [
            { x: 0, y: 0, z: 0 },
            { x: 0, y: 0, z: 0, w: 1 },
        ];
    const bent = [
        rest,
        torso,
        [
            { x: 9, y: 9, z: 9 },
            raw(torsoQ.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 2.2))),
        ],
    ];
    neck.project(bent);
    const headQ = new Quaternion().copy(bent[2][1]),
        rel = torsoQ.clone().invert().multiply(headQ);
    assert.ok(Math.abs(rel.w - Math.cos(0.35)) < 1e-9 && Math.abs(rel.x - Math.sin(0.35)) < 1e-9);
    const pivot = new Vector3(0, 0.24, 0).applyQuaternion(torsoQ).add(new Vector3(0.1, 1.2, -0.05)),
        head = new Vector3(0, 0.135, 0).applyQuaternion(headQ).add(pivot);
    assert.ok(
        Math.abs(bent[2][0].x - head.x) + Math.abs(bent[2][0].y - head.y) + Math.abs(bent[2][0].z - head.z) < 1e-9,
    );
    const turned = [
        rest,
        torso,
        [
            { x: 9, y: 9, z: 9 },
            raw(torsoQ.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 2))),
        ],
    ];
    neck.project(turned);
    const twist = torsoQ.clone().invert().multiply(new Quaternion().copy(turned[2][1]));
    assert.ok(Math.abs(twist.y - Math.sin(0.5)) < 1e-9 && Math.abs(twist.w - Math.cos(0.5)) < 1e-9);
    const free = [{ x: 0.2, y: 1.2, z: 0 }, raw(torsoQ)],
        idle = [rest, torso, free];
    neck.project(idle);
    assert.equal(idle[2], free);
}
function strike(steps, y, jump = false, strafe = false) {
    const GAME = new Dojang();
    try {
        let frame;
        for (let i = 0; i < Math.abs(steps); i++) {
            GAME.advance({ dt: 1 / 60, x: Math.sign(steps), z: 0 });
        }
        for (let i = 0; i < 90; i++) {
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
const STANCE = new Dojang({ mode: 'match' });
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
const DUEL = new Dojang({ mode: 'match' });
try {
    const opening = DUEL.snapshot().match;
    assert.equal(opening.maxHealth, 200);
    assert.equal(opening.playerHealth, opening.maxHealth);
    assert.equal(opening.opponentHealth, opening.maxHealth);
    assert.equal(opening.remaining, 60);
    let f = DUEL.advance({ dt: 1 / 120, x: 0, z: 0 });
    let next = 0,
        impact = null,
        displaced = 0,
        downAt = null,
        riseAt = null,
        recovered = false,
        koClock = null;
    // Contacts and recovery timing vary with the learned gait. Play the full
    // regulation match plus the KO presentation, still requiring a player KO.
    const maxTicks = (opening.duration + 2) * 120;
    for (let i = 0; i < maxTicks && f.match.phase !== 'result'; i++) {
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
            assert.equal(f.opponent.poise.broken, false);
            assert.ok(f.opponent.poise.value > 0);
            impact = f.opponent.root;
        }
        if (impact && !recovered) {
            displaced = Math.max(displaced, Math.hypot(f.opponent.root[0] - impact[0], f.opponent.root[2] - impact[2]));
            if (f.opponent.groundedFall) {
                assert.ok(f.opponent.poise.broken || f.opponent.recovery === 'rise');
                downAt ??= f.clock;
            }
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

// In the absence of contact, mode selection must not change the learned motion.
// Use independent worlds and a repeatable sequence short enough to avoid AI attacks.
{
    // A bounding sphere for each capsule certifies that the two fighters did not touch.
    const bounds = RigPose.fromChannels([0.18, -0.89, 0.155, 0.04, 0, 0, 0, 0, 0, 0.6], 1).map(
        (p) => Math.max(0.001, p.length / 2 - p.radius * 0.55) + p.radius,
    );
    const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    const relative = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
    // q and -q represent the same rotation. Account for tiny solver normalization errors.
    function angle(a, b) {
        const dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
        const norm = Math.hypot(a.x, a.y, a.z, a.w) * Math.hypot(b.x, b.y, b.z, b.w);
        return 2 * Math.acos(Math.min(1, Math.abs(dot) / norm));
    }
    const scenarios = [
        { name: 'retreat', frames: 120, retreat: 120 },
        { name: 'jump', frames: 220, retreat: 100, jump: 120 },
        { name: 'ground kick miss', frames: 204, retreat: 114, kick: 119 },
        { name: 'jump kick miss', frames: 225, retreat: 100, jump: 116, kick: 128 },
    ];
    for (const scenario of scenarios) {
        const practice = new Dojang();
        const match = new Dojang({ mode: 'match' });
        try {
            const initial = practice.advance({ dt: 0, x: 0, z: 0 });
            const opponentInitial = match.advance({ dt: 0, x: 0, z: 0 });
            assert.deepEqual(initial.root, opponentInitial.root);
            assert.deepEqual(initial.parts, opponentInitial.parts);
            const start = initial.parts[0][0];
            const sampleFrom = scenario.jump ?? scenario.kick ?? 0;
            const position = bounds.map(() => 0);
            const rotation = bounds.map(() => 0);
            let root = 0,
                samples = 0,
                clearance = Infinity,
                phaseError = 0,
                peakPhase = 0,
                peakRise = 0,
                retreat = 0;
            let a, b;
            for (let i = 0; i < scenario.frames; i++) {
                const input = {
                    dt: 1 / 120,
                    x: i < scenario.retreat ? -1 : 0,
                    z: 0,
                    jump: i === scenario.jump,
                    // Deliberately far from the retreating athlete, identical in both worlds.
                    target: i === scenario.kick ? { x: 0.328, y: 1.75, z: 0 } : null,
                };
                a = practice.advance(input);
                b = match.advance(input);
                assert.ok(!a.recovery && !b.recovery && !b.opponent.recovery, scenario.name);
                assert.equal(a.airCount, b.airCount, scenario.name);
                assert.equal(a.hits + b.hits + b.opponent.hits, 0, scenario.name);
                assert.equal(b.match.playerHealth, b.match.maxHealth, scenario.name);
                assert.equal(b.match.opponentHealth, b.match.maxHealth, scenario.name);
                const p = a.parts[0][0],
                    q = b.parts[0][0];
                retreat = Math.max(retreat, start.x - p.x);
                peakRise = Math.max(peakRise, p.y - start.y);
                peakPhase = Math.max(peakPhase, a.phase);
                phaseError = Math.max(phaseError, Math.abs(a.phase - b.phase));
                for (let j = 0; j < bounds.length; j++) {
                    const center = a.parts[j][0];
                    // Horizontal separation is sufficient to exclude contact with the practice cylinder.
                    clearance = Math.min(
                        clearance,
                        Math.hypot(center.x - a.bag.x, center.z - a.bag.z) - bounds[j] - 0.26,
                    );
                    for (let k = 0; k < bounds.length; k++) {
                        clearance = Math.min(
                            clearance,
                            distance(b.parts[j][0], b.opponent.parts[k][0]) - bounds[j] - bounds[k],
                        );
                    }
                    if (i >= sampleFrom) {
                        position[j] += distance(relative(center, p), relative(b.parts[j][0], q)) ** 2;
                        rotation[j] += angle(a.parts[j][1], b.parts[j][1]) ** 2;
                    }
                }
                if (i >= sampleFrom) {
                    root += distance(p, q) ** 2;
                    samples++;
                }
            }
            const rootRms = Math.sqrt(root / samples);
            const partRms = Math.sqrt(Math.max(...position) / samples);
            const jointRms = Math.sqrt(Math.max(...rotation) / samples);
            console.log(
                `mode parity ${scenario.name}: pelvis ${rootRms.toFixed(3)}m / worst part ${partRms.toFixed(3)}m / worst rotation ${jointRms.toFixed(3)}rad / clearance ${clearance.toFixed(3)}m`,
            );
            assert.ok(clearance > 0, `${scenario.name}: non-contact test must not touch either target`);
            assert.ok(retreat > 0.8, `${scenario.name}: retreat must actually move the athlete`);
            if (scenario.jump !== undefined) {
                assert.equal(a.airCount, 1, scenario.name);
                assert.ok(peakRise > 0.35, `${scenario.name}: jump must leave the ground`);
            }
            if (scenario.kick !== undefined) {
                assert.ok(peakPhase > 0.5 && a.last && b.last, `${scenario.name}: kick must actually execute`);
                assert.equal(a.last.label, b.last.label, scenario.name);
                assert.equal(a.last.side, b.last.side, scenario.name);
                assert.equal(a.last.air, scenario.jump !== undefined, scenario.name);
                assert.equal(a.last.air, b.last.air, scenario.name);
                assert.ok(!a.last.hit && !b.last.hit, scenario.name);
            }
            assert.ok(phaseError < 0.04, `${scenario.name}: action phase mismatch`);
            // Allow small target-facing differences due to the moving opponent and solver variation.
            // Check the worst individual body, rather than averaging away a divergent arm or foot.
            assert.ok(rootRms < 0.04, `${scenario.name}: pelvis trajectory mismatch`);
            assert.ok(partRms < 0.055, `${scenario.name}: body position mismatch`);
            assert.ok(jointRms < 0.3, `${scenario.name}: body rotation mismatch`);
        } finally {
            practice.free();
            match.free();
        }
    }
}
