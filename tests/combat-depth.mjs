import assert from 'node:assert/strict';
import { READY } from '../src/rig.js';
import { CombatRules, FINISHERS, TECHNIQUES } from '../src/dojang/combat.js';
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

function flick(x, reverse = false, held = 10) {
    const duel = new Dojang({ mode: 'online' });
    try {
        const start = duel.snapshot().root[0];
        const tick = (i) =>
            duel.advance({ dt: 1 / 120, x: i < held ? x : reverse && i >= 14 && i < 24 ? -x : 0, z: 0 });
        for (let i = 0; i < 13; i++) tick(i);
        const checkpoint = duel.checkpoint();
        function finish() {
            let frame;
            for (let i = 13; i < 42; i++) frame = tick(i);
            return { travel: frame.root[0] - start, stamina: frame.stamina };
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
assert.equal(forward.stamina, 90);
assert.equal(back.stamina, 88);
assert.equal(flick(1, false, 30).stamina, 100);
assert.ok(forward.travel > 0.2 && back.travel < -0.2 && feint.travel < forward.travel / 2);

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
assert.equal(ai.plan(style).evade, undefined);
console.log('Combat depth: footwork, rollback, kick roles, counter windows, spacing and rival memory passed.');
