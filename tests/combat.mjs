import assert from 'node:assert/strict';
import { ATTACKS, createPoise, damageFor, POISE_MAX } from '../src/dojang/combat.js';
import { READY } from '../src/rig.js';
import { createDojang } from '../src/dojang/simulation.js';
await READY;
const light = damageFor('light', 5),
    heavy = damageFor('heavy', 5);
assert.ok(light < heavy && ATTACKS.light.rate > ATTACKS.heavy.rate);
const meter = createPoise();
assert.equal(meter.hit(light), false);
assert.equal(meter.hit(heavy), light + heavy >= POISE_MAX);
if (!meter.snapshot().broken) assert.equal(meter.hit(light), true);
assert.equal(meter.snapshot().value, POISE_MAX);
meter.tick(1, true);
assert.equal(meter.snapshot().broken, true);
meter.restored();
assert.equal(meter.snapshot().value, 0);
meter.hit(light);
meter.tick(2);
assert.equal(meter.snapshot().value, light);
meter.tick(2);
assert.ok(meter.snapshot().value < light);

const sequences = ['평강', '평강강', '평평강', '평평강강', '평평평강강', '강평강평', '강강', '평평평평'];
for (const chain of sequences) {
    const game = createDojang();
    try {
        const attacks = [...chain].map((letter) => ({
            kind: letter === '평' ? 'light' : 'heavy',
            target: { x: 0.328, y: letter === '평' ? 1.29 : 1.65, z: 0 },
        }));
        const seen = [];
        let f;
        for (let i = 0; i < 600; i++) {
            f = game.advance({ dt: 1 / 120, x: 0, z: 0, attacks: i === 0 ? attacks : [] });
            if (f.last && f.last.id > seen.length) seen.push(f.last.kind === 'light' ? '평' : '강');
            if (seen.length === chain.length && !f.phase) break;
        }
        assert.equal(seen.join(''), chain);
        assert.equal(f.combo, chain);
        assert.ok(f.hits <= chain.length);
        console.log('sequence', chain, 'contacts', f.hits, 'target poise', f.targetPoise.value);
    } finally {
        game.free();
    }
}
const single = {};
for (const kind of ['light', 'heavy']) {
    const game = createDojang();
    try {
        let f, hitTick;
        for (let i = 0; i < 150; i++) {
            f = game.advance({
                dt: 1 / 120,
                x: 0,
                z: 0,
                attacks: i === 0 ? [{ kind, target: { x: 0.328, y: 1.29, z: 0 } }] : [],
            });
            if (f.hits) hitTick ??= i;
            if (f.last && !f.phase) {
                single[kind] = { hitTick, duration: i, damage: f.last.damage };
                break;
            }
        }
        assert.equal(f.hits, 1);
        assert.equal(f.targetPoise.value, f.last.damage);
        assert.equal(f.targetPoise.broken, false);
    } finally {
        game.free();
    }
}
assert.ok(single.light.hitTick < single.heavy.hitTick);
assert.ok(single.light.duration < single.heavy.duration);
assert.ok(single.light.damage < single.heavy.damage);
console.log('single attack timings at 120 Hz', single);
