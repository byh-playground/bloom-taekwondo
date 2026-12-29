import assert from 'node:assert/strict';
import { READY } from '../src/rig.js';
import { CombatRules, FINISHERS, TECHNIQUES } from '../src/dojang/combat.js';
import { Footwork } from '../src/dojang/footwork.js';
import { Tactics } from '../src/dojang/tactics.js';
import { Dojang } from '../src/dojang/simulation.js';
await READY;

for (const { id } of Object.values(FINISHERS)) {
    const spec = TECHNIQUES[id];
    assert.ok(spec.close < spec.far && spec.advance >= 0 && spec.balance > 0 && spec.push > 0);
    assert.equal(CombatRules.contactQuality(spec, spec.close).balance, 1);
    assert.ok(CombatRules.contactQuality(spec, spec.close - 0.2).balance < 1);
    assert.ok(CombatRules.contactQuality(spec, spec.far + 0.2).push < 1);
}
assert.deepEqual([19, 20, 35, 45, 50].map(CombatRules.stagger), [0, 1, 2, 3, 0]);
const kick = { kind: 'heavy', technique: 'back', clip: { contact: 0.55 }, hit: false };
assert.equal(CombatRules.missDelay(kick), 0.16);
assert.equal(CombatRules.missDelay({ ...kick, hit: true }), 0);
assert.equal(CombatRules.missDelay({ ...kick, air: true }), 0);
assert.deepEqual(
    [0.2, 0.5, 0.76].map((phase) => CombatRules.counter({ ...kick, phase })),
    ['선제', '맞받기', '회피'],
);
assert.equal(CombatRules.counter({ ...kick, hit: true }), null);

// The second press, not its release, triggers the step.
for (const [gap, dir, expected] of [
    [149, 1, 10],
    [150, 1, 10],
    [151, 1, 0],
    [100, -1, 0],
    [250, 1, 0],
]) {
    const steps = new Footwork();
    let spent = 0;
    const move = (ms, x) =>
        steps.update(ms / 1000, { x, z: 0 }, { x: 1, z: 0 }, true, {
            spend(cost) {
                spent += cost;
                return true;
            },
        });
    move(0, 1);
    move(60, 0);
    assert.equal(spent, 0);
    move(60 + gap, dir);
    assert.equal(spent, expected);
    move(61 + gap, dir);
    move(82 + gap, 0);
    assert.equal(spent, expected);
}

function flick(x, reverse = false, held = 10) {
    const duel = new Dojang({ mode: 'online' });
    try {
        let start;
        const tick = (i) =>
            duel.advance({
                dt: 1 / 120,
                x: i < held || (i >= 16 && i < 19) ? x : reverse && i >= 19 && i < 29 ? -x : 0,
                z: 0,
            });
        for (let i = 0; i < 16; i++) start = tick(i).root[0];
        const checkpoint = duel.checkpoint();
        function finish() {
            let frame;
            for (let i = 16; i < 48; i++) frame = tick(i);
            return { travel: frame.root[0] - start, stamina: frame.stamina, stepId: frame.stepId };
        }
        const result = finish();
        duel.restore(checkpoint);
        assert.deepEqual(finish(), result);
        return result;
    } finally {
        duel.free();
    }
}
const forward = flick(1),
    back = flick(-1),
    feint = flick(1, true);
assert.equal(forward.stepId, 1);
assert.equal(back.stepId, 1);
assert.equal(feint.stepId, 1);
assert.equal(forward.stamina, 90);
assert.equal(back.stamina, 88);
assert.equal(flick(1, false, 30).stamina, 100);
assert.ok(forward.travel > 0.2 && back.travel < -0.2 && feint.travel < forward.travel / 2);

// Start the ruler on the second press, excluding the preparation step.
// Far enough away, either direction should cover roughly a metre in 300 ms.
function dashTravel(direction, lead, gap = 6, tap = 10, idle = 60) {
    const game = new Dojang({ mode: 'online' });
    try {
        let frame = game.snapshot(),
            start,
            travel;
        for (let i = -lead - idle - tap - gap; i < 90; i++) {
            if (i === 0) start = frame.root[0];
            const x =
                i < -idle - tap - gap
                    ? -1
                    : i < -tap - gap
                      ? 0
                      : i < -gap
                        ? direction
                        : i < 0
                          ? 0
                          : i < 8
                            ? direction
                            : 0;
            frame = game.advance({ dt: 1 / 120, x, z: 0 });
            assert.ok(!frame.recovery && !frame.opponent.recovery, 'Dash should not knock either athlete down');
            if (i >= 35) {
                const hip = frame.parts[0][0],
                    chest = frame.parts[1][0];
                assert.ok(chest.y - hip.y > 0.12, 'Keep the torso above the hips while braking');
            }
            if (i === 35) travel = (frame.root[0] - start) * direction;
        }
        assert.equal(frame.stepId, 1);
        return travel;
    } finally {
        game.free();
    }
}
for (const direction of [1, -1]) {
    const distance = dashTravel(direction, 44);
    assert.ok(distance > 0.8 && distance < 1.3, 'Open dash distance ' + distance);
}
assert.ok(dashTravel(1, 0, 10, 5, 12) < 0.55, 'Brake before the defender');

// Normalized stick input and keyboard chords share the same 150ms window.
// Checkpoint between taps to cover a rollback across the change of direction.
for (const [dx, dz] of [
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
]) {
    const duel = new Dojang({ mode: 'online' });
    try {
        const tick = (x = 0, z = 0) => duel.advance({ dt: 1 / 20, x, z });
        for (let i = 0; i < 10; i++) tick();
        tick(dx, dz);
        const start = tick().root;
        const cp = duel.checkpoint();
        const move = () => {
            tick(dx, dz);
            let f;
            for (let i = 0; i < 5; i++) f = tick();
            return { id: f.stepId, dx: f.root[0] - start[0], dz: f.root[2] - start[2], recovery: f.recovery };
        };
        const result = move();
        assert.equal(result.id, 1);
        assert.ok(!result.recovery && result.dz * dz > 0.55 && (!dx || result.dx * dx > 0.55), JSON.stringify(result));
        duel.restore(cp);
        assert.deepEqual(move(), result);
    } finally {
        duel.free();
    }
}
{
    const steps = new Footwork();
    const press = (ms, x, z) => steps.update(ms / 1000, { x, z }, { x: 1, z: 0 }, true, { spend: () => true });
    press(0, 0, -1);
    press(16, 1, -1);
    press(48, 0, -1);
    press(64, 0, 0);
    assert.equal(press(110, 1, 0), null);
    const combo = press(126, 1, -1);
    assert.ok(combo.x > 0.7 && combo.z < -0.7);
    steps.cancel();
    press(700, 0, 0);
    press(715, 0, 1);
    press(770, 0, 0);
    assert.equal(press(840, 1, 0), null);
}

function third(kind, retreat) {
    const duel = new Dojang({ mode: 'online' });
    try {
        let frame = duel.snapshot(),
            start;
        for (let t = -10; t < 42; t++) {
            const attack = [0, 9, 19].includes(t)
                ? { kind: t === 19 ? kind : 'light', target: { x: frame.bag.x - 0.14, y: 1.2, z: 0 } }
                : null;
            const before = frame;
            frame = duel.advance({
                dt: 1 / 20,
                x: 0,
                z: 0,
                attack,
                remote: { x: start && t <= start.tick + 4 ? retreat : 0, z: 0 },
            });
            if (frame.last?.id === 3) {
                start ??= { tick: t, root: before.root[0], other: before.opponent.root[0] };
                if (t === start.tick + 14)
                    return {
                        technique: frame.last.technique,
                        forward: frame.root[0] - start.root,
                        push: frame.opponent.root[0] - start.other,
                    };
            }
        }
        assert.fail('Missing third kick');
    } finally {
        duel.free();
    }
}
const push = third('light', 0),
    follow = third('heavy', 1);
assert.equal(push.technique, 'double');
assert.equal(follow.technique, 'pair');
assert.ok(push.push > 0 && follow.forward > push.forward);

const ai = new Tactics(),
    style = { adapt: true };
for (let i = 0; i < 4; i++) ai.observe(i * 0.3, { x: 0, z: 0 }, { x: 1, z: 0 }, { id: i + 1, kind: 'heavy' });
assert.ok(ai.plan(style).evade);
assert.equal(ai.plan({ adapt: false }).evade, undefined);
for (let i = 4; i < 10; i++) ai.observe(i * 0.7, { x: i, z: 0 }, { x: 1, z: 0 }, null);
assert.equal(ai.plan(style).press, 1);
assert.equal(ai.plan(style).evade, 1);
for (let i = 0; i < 3; i++) ai.observe(8 + i, { x: 10, z: 0 }, { x: 1, z: 0 }, { id: 5 + i, kind: 'light' });
assert.equal(ai.plan(style).evade, 0.8);
const rival = new Dojang({ mode: 'match', tourStage: 3 });
try {
    for (let i = 0; i < 420; i++)
        rival.advance({
            dt: 1 / 120,
            x: 0,
            z: 0,
            attack: i % 9 === 0 ? { kind: 'light', target: { x: -1.5, y: 1.27, z: 0 } } : null,
        });
    const checkpoint = rival.checkpoint();
    const size = new DataView(checkpoint.buffer, checkpoint.byteOffset).getUint32(0, true);
    const { tactics } = JSON.parse(new TextDecoder().decode(checkpoint.subarray(4, 4 + size)));
    assert.ok(tactics.kicks.length >= 3 && tactics.kicks.length <= 5);
    assert.ok(tactics.kicks.every((kind) => kind === 'light'));
} finally {
    rival.free();
}

const clash = new Dojang({ mode: 'online' });
try {
    let f = clash.snapshot();
    for (let i = 0; i < 100; i++) {
        f = clash.advance({
            dt: 1 / 120,
            x: 0,
            z: 0,
            attack: i === 0 ? { kind: 'light', target: { x: f.bag.x - 0.14, y: 1.29, z: 0 } } : null,
            remote: {
                x: 0,
                z: 0,
                attack: i === 34 ? { kind: 'heavy', target: { x: f.opponent.bag.x + 0.14, y: 1.29, z: 0 } } : null,
            },
        });
    }
    assert.equal(f.last.counter, '선제');
    assert.equal(f.opponent.hits, 0);
    assert.equal(f.match.playerHealth, 200);
} finally {
    clash.free();
}
console.log('Combat depth: footwork, rollback, kick roles, counter windows, spacing and rival memory passed.');
