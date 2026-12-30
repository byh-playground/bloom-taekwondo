import assert from 'node:assert/strict';
import {
    FINISHERS,
    ATTACKS,
    ATTACK_BUFFER_SECONDS,
    AttackBuffer,
    Poise,
    CombatRules,
    POISE_MAX,
} from '../src/dojang/combat.js';
import { READY, HZ } from '../src/rig.js';
import { InputTiming } from '../src/dojang/input-timing.js';
import { Dojang } from '../src/dojang/simulation.js';
await READY;
const light = CombatRules.damageFor('light', 5),
    heavy = CombatRules.damageFor('heavy', 5);
assert.ok(light < heavy && ATTACKS.light.rate > ATTACKS.heavy.rate);
const meter = new Poise();
assert.equal(meter.hit(light), false);
assert.equal(meter.hit(heavy), light + heavy >= POISE_MAX);
assert.equal(meter.hit(POISE_MAX - light - heavy - 1), false);
assert.equal(meter.hit(1), true);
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

const command = (kind = 'light') => ({ kind, target: { x: 0.328, y: 1.29, z: 0 } });
const tick = 1 / 120;
const step = (g, attack = null, extra = {}) => g.advance({ dt: tick, x: 0, z: 0, attack, ...extra });

// UI and simulation share the same one-slot rule, including transit age.
const slot = new AttackBuffer();
slot.put(command('light'), 0);
slot.put(command('heavy'), 0.05);
const forwarded = slot.take(0.1);
assert.equal(forwarded.kind, 'heavy');
assert.equal(slot.take(0.1), null);
slot.put(forwarded, 1);
assert.equal(slot.peek(1.09).kind, 'heavy');
assert.equal(slot.peek(1.101), null);
slot.put(command(), 2);
assert.equal(slot.peek(2 + ATTACK_BUFFER_SECONDS + tick), null);
slot.put({ ...command(), age: 0.16 }, 3);
assert.equal(slot.peek(3), null);

// Repeated clicks early in the first kick cannot survive until recovery.
for (const mode of ['practice', 'match']) {
    const game = new Dojang({ mode });
    try {
        let f = step(game, command());
        for (let i = 0; i < 12; i++) f = step(game, command(i % 2 ? 'heavy' : 'light'));
        assert.ok(f.queued);
        for (let i = 0; i < 240; i++) f = step(game);
        assert.equal(f.last.id, 1, mode + ': burst must not autoplay');
        assert.equal(f.phase, 0);
        assert.equal(f.queued, false);
        assert.equal(f.combo, '');
    } finally {
        game.free();
    }
}
// Explicitly deliver several commands without advancing physics. The latest
// one wins, and no additional command remains after it starts.
{
    const game = new Dojang();
    try {
        const target = { x: 0.328, y: 1.29, z: 0 };
        for (const kind of ['light', 'heavy', 'light', 'heavy']) {
            game.advance({ dt: 0, x: 0, z: 0, attack: { kind, target } });
        }
        let f = step(game);
        assert.equal(f.last.kind, 'heavy');
        for (let i = 0; i < 160; i++) f = step(game);
        assert.equal(f.last.id, 1);
        assert.equal(f.queued, false);
    } finally {
        game.free();
    }
}
// An expired intent is discarded despite physics catch-up capping.
// Explicit cancellation covers pause, blur and reset coordination.
for (const extra of [{ dt: 0.3 }, { clearAttack: true }, { push: { x: -4.4, z: 0 } }]) {
    const game = new Dojang();
    try {
        step(game, command());
        const pending = step(game, command('heavy'));
        assert.ok(pending.queued);
        let f = step(game, null, extra);
        assert.equal(f.queued, false);
        for (let i = 0; i < 720; i++) f = step(game);
        assert.equal(f.last.id, 1);
        assert.equal(f.queued, false);
    } finally {
        game.free();
    }
}
{
    const game = new Dojang();
    try {
        const f = step(game, { ...command(), age: 0.16 });
        assert.equal(f.last, null);
        assert.equal(f.queued, false);
    } finally {
        game.free();
    }
}
// The production send clock identity holds across arbitrary valid delay
// changes, including a shorter next delay. Reset starts a fresh timing epoch.
{
    const timing = new InputTiming(0.016);
    let consumedBefore = null;
    for (const [sentAtMs, consumedAtMs] of [
        [1000, 1020],
        [1040, 1140],
        [1150, 1155],
        [1170, 1195],
    ]) {
        const frame = InputTiming.arrive({ sentAtMs, attack: { ...command(), age: 0.02 } }, consumedAtMs);
        const expected = consumedBefore === null ? 0.016 : (consumedAtMs - consumedBefore) / 1000;
        assert.ok(Math.abs(timing.elapsed(consumedAtMs) - expected) < 1e-9);
        assert.ok(Math.abs(frame.attack.age - (0.02 + (consumedAtMs - sentAtMs) / 1000)) < 1e-9);
        consumedBefore = consumedAtMs;
    }
    timing.reset();
    assert.equal(timing.elapsed(2100), 0.016);
}
// A valid late follow-up that spent 90ms in transport must not expire
// again on the next 95ms send-to-send frame, received only 5ms later.
{
    const game = new Dojang();
    const timing = new InputTiming(0);
    try {
        let f = step(game, command());
        for (let i = 0; i < 120 && f.phase < 0.85; i++) f = step(game);
        assert.ok(f.phase >= 0.85);
        f = game.advance({
            ...InputTiming.arrive({ dt: 0, x: 0, z: 0, attack: command('heavy'), sentAtMs: 1000 }, 1090),
            inputElapsed: timing.elapsed(1090),
        });
        assert.ok(f.queued);
        f = game.advance({ dt: 0.095, x: 0, z: 0, inputElapsed: timing.elapsed(1095) });
        assert.equal(f.last.id, 2);
        assert.equal(f.last.kind, 'heavy');
        assert.equal(f.queued, false);
    } finally {
        game.free();
    }
}
// Conversely, a delayed non-attack frame must age the previous command by
// the actual worker interval, even if its physics/send interval was short.
{
    const game = new Dojang();
    const timing = new InputTiming(0);
    try {
        step(game, command());
        let f = game.advance({
            ...InputTiming.arrive({ dt: 0, x: 0, z: 0, attack: command('heavy'), sentAtMs: 1000 }, 1000),
            inputElapsed: timing.elapsed(1000),
        });
        assert.ok(f.queued);
        f = game.advance({ dt: 0.01, x: 0, z: 0, inputElapsed: timing.elapsed(1170) });
        assert.equal(f.queued, false);
        for (let i = 0; i < 240; i++) f = step(game);
        assert.equal(f.last.id, 1);
    } finally {
        game.free();
    }
}
// Ordinary sparring contact clears the buffered follow-up even when the
// posture meter has not broken and the active kick is still completing.
{
    const game = new Dojang({ mode: 'match' });
    try {
        let f,
            hit = false;
        for (let i = 0; i < 500; i++) {
            const before = f;
            // Start on the quick opponent's three-second opening beat.
            f = step(game, i >= 3 * HZ ? { kind: 'light', target: { x: 4, y: 1.29, z: 0 } } : null);
            if (before && f.match.playerHealth < before.match.playerHealth) {
                assert.ok(before.queued);
                assert.equal(f.recovery, '');
                assert.ok(f.phase > 0);
                assert.equal(f.queued, false);
                hit = true;
                break;
            }
        }
        assert.ok(hit);
        const id = f.last.id;
        for (let i = 0; i < 120; i++) f = step(game);
        assert.equal(f.last.id, id);
        assert.equal(f.queued, false);
    } finally {
        game.free();
    }
}
const sequences = [
    '평강',
    '평강강',
    '평평강',
    '평평강 강',
    '평평평 강강',
    '강평강 평',
    '강강',
    '평평평 평',
    '평강강 평',
    '평강강 강강평',
];
for (const exchange of sequences) {
    // Spaces mark expected command boundaries, without an idle gap.
    const groups = exchange.split(' ');
    const chain = groups.join('');
    const prefixes = groups.flatMap((group) => Array.from(group, (_, i) => group.slice(0, i + 1)));
    const game = new Dojang();
    try {
        const seen = [];
        let f,
            sent = 0;
        for (let i = 0; i < 800; i++) {
            // Simulate deliberate new clicks near recovery, not a preloaded list.
            let attack = null;
            if (sent < chain.length && (!f || (f.last?.id === sent && (f.phase >= 0.85 || !f.phase)))) {
                const letter = chain[sent++];
                attack = {
                    kind: letter === '평' ? 'light' : 'heavy',
                    target: { x: 0.328, y: letter === '평' || chain.length > 3 ? 1.29 : 1.65, z: 0 },
                };
            }
            f = step(game, attack);
            if (f.last && f.last.id > seen.length) {
                seen.push(f.last.kind === 'light' ? '평' : '강');
                const command = prefixes[seen.length - 1];
                assert.equal(f.combo, command, chain);
                assert.equal(f.last.technique, FINISHERS[command]?.id ?? null, chain);
            }
            if (seen.length === chain.length && !f.phase) break;
        }
        assert.equal(seen.join(''), chain);
        assert.equal(f.combo, groups.at(-1));
        assert.ok(f.hits <= chain.length);
        console.log('sequence', chain, 'contacts', f.hits, 'target poise', f.targetPoise.value);
    } finally {
        game.free();
    }
}
const single = {};
for (const kind of ['light', 'heavy']) {
    const game = new Dojang();
    try {
        let f, hitTick;
        for (let i = 0; i < 150; i++) {
            f = game.advance({
                dt: 1 / 120,
                x: 0,
                z: 0,
                attack: i === 0 ? command(kind) : null,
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

// Run every command both on the bag and facing away from it.
function verifyCommand(sequence, expected, miss) {
    const game = new Dojang();
    try {
        let f,
            sent = 0,
            air = 0,
            start,
            takeoff,
            hit,
            landing;
        const heights = [];
        for (let i = 0; i < 420; i++) {
            let attack = null;
            if (sent < sequence.length && (!f || (f.last?.id === sent && (!f.phase || f.phase >= 0.85)))) {
                attack = {
                    kind: sequence[sent] === '평' ? 'light' : 'heavy',
                    target: { x: miss ? -3 : 0.328, y: 1.29, z: 0 },
                };
                sent++;
            }
            f = game.advance({ dt: 1 / 120, x: 0, z: 0, attack });
            if (f.last?.id === sequence.length) {
                start ??= i;
                if (f.airborne) {
                    takeoff ??= i;
                    // Same 15-body mass distribution as PhysicalRig, not just pelvis height.
                    heights.push(f.parts.reduce((total, [p], index) => total + p.y * (index < 2 ? 8 : 2), 0) / 42);
                } else if (takeoff !== undefined) landing ??= i;
                if (f.last.hit) hit ??= i;
                if (Math.min(f.parts[5][0].y, f.parts[8][0].y) > 0.15) air++;
                if (!f.phase) break;
            }
        }
        assert.equal(f.last.id, sequence.length);
        assert.equal(f.last.technique, expected.id, sequence);
        assert.equal(f.combo, sequence);
        assert.equal(f.chain, sequence.length === 3 ? '' : sequence);
        if (!miss) {
            assert.equal(f.hits, sequence.length, sequence);
            assert.ok(f.last.impulse > 0);
            if (['tornado', 'hook', 'narae'].includes(expected.id)) {
                const peak = heights.indexOf(Math.max(...heights));
                const acceleration = (heights[3] + heights[23] - 2 * heights[13]) * (HZ / 10) ** 2;
                assert.ok(Math.abs(acceleration + 9.81) < 2, sequence + ' must follow gravity before impact');
                assert.ok(
                    takeoff - start >= 0.18 * HZ && landing - takeoff > 0.4 * HZ,
                    sequence + ' must show windup and flight',
                );
                assert.ok(
                    Math.abs(hit - takeoff - peak) < 0.11 * HZ && landing - hit > 0.08 * HZ,
                    sequence + ' must strike near apex',
                );
                assert.ok(heights[peak] - heights[0] > 0.18, sequence + ' must leave the floor');
                assert.ok(air > 5);
                assert.equal(f.airCount, 1);
            }
        } else {
            assert.equal(f.hits, 0, sequence);
            assert.equal(f.last.hit, false);
            assert.equal(f.last.damage, undefined);
            assert.equal(f.targetPoise.value, 0);
        }
    } finally {
        game.free();
    }
}
for (const [sequence, expected] of Object.entries(FINISHERS)) {
    verifyCommand(sequence, expected, false);
    verifyCommand(sequence, expected, true);
}

// A follow-up reserved before the first miss and a third kick reserved
// during the second kick survive without a hit, also in both duel modes.
for (const mode of ['practice', 'match', 'online']) {
    const game = new Dojang({ mode });
    try {
        let f;
        for (let i = 0; i < 190; i++) {
            const kind = i === 0 ? 'light' : i === 43 || i === 86 ? 'heavy' : null;
            f = step(game, kind ? { kind, target: { x: -3, y: 1.29, z: 0 } } : null);
            if (i === 0) assert.equal(f.chain, '평');
            if (f.last?.id === 3) break;
        }
        assert.equal(f.last?.technique, 'tornado', mode);
        assert.equal(f.chain, '');
        assert.equal(f.combo, '평강강');
        if (mode !== 'match') {
            while (f.phase && f.phase < 0.85) f = step(game);
            f = step(game, { kind: 'light', target: { x: -3, y: 1.29, z: 0 } });
            for (let i = 0; i < 60 && f.last.id === 3; i++) f = step(game);
            assert.equal(f.last.id, 4);
            assert.equal(f.last.technique, null);
            assert.equal(f.combo, '평');
            assert.equal(f.chain, '평');
        }
        assert.equal(f.hits, 0);
        if (mode !== 'practice') assert.equal(f.match.opponentHealth, 200);
    } finally {
        game.free();
    }
}

// A real opening hit followed by an intentional miss keeps the three-key
// technique. Only actual contacts count, and the next window starts fresh.
{
    const game = new Dojang();
    try {
        let f,
            sent = 0;
        for (let i = 0; i < 400; i++) {
            let attack = null;
            if (sent < 3 && (!f || (!f.phase && f.last.id === sent))) {
                attack = {
                    kind: sent === 2 ? 'heavy' : 'light',
                    target: { x: sent === 0 ? 0.328 : -3, y: 1.29, z: 0 },
                };
                sent++;
            }
            f = step(game, attack);
            if (f.last?.id === 3 && !f.phase) break;
        }
        assert.equal(f.last.technique, 'pair');
        assert.equal(f.hits, 1);
        for (let i = 0; i < HZ; i++) f = step(game);
        assert.equal(f.chain, '');
        assert.equal(step(game, command('heavy')).last.technique, null);
    } finally {
        game.free();
    }
}
assert.equal(CombatRules.healthDamage(20, true), 26);
assert.equal(CombatRules.healthDamage(20, false), 20);
assert.ok(CombatRules.damageFor('heavy', 8) * 2 < POISE_MAX);

const headMatch = new Dojang({ mode: 'match' });
try {
    let f = headMatch.snapshot();
    const target = { x: f.opponent.parts[2][0].x - 0.12, y: 1.65, z: 0 };
    for (let tick = 0; tick < 95 && !f.last?.hit; tick++)
        f = headMatch.advance({ dt: 1 / 120, x: 0, z: 0, attack: tick ? null : { kind: 'heavy', target } });
    assert.equal(f.last.head, true);
    assert.equal(f.stamina, 70);
    assert.equal(f.last.damage, Math.round(f.opponent.poise.value * 1.3));
    assert.equal(f.match.opponentHealth, 200 - f.last.damage);
} finally {
    headMatch.free();
}

assert.deepEqual(
    ['light', 'heavy'].flatMap((k) => [1.29, 1.65].map((y) => CombatRules.cost(k, y))),
    [10, 15, 20, 30],
);
const tired = new Dojang();
try {
    const high = command('heavy');
    high.target.y = 1.65;
    let f;
    for (let i = 0; i <= 270; i++) {
        f = step(tired, i % 90 === 0 ? high : null);
        if (i === 60) assert.equal(f.stamina, 70);
        if (i === 120) assert.equal(f.stamina, 45);
        if (i === 180) assert.equal(f.last.id, 3);
    }
    assert.equal(f.exhausted, true);
    assert.equal(f.last.id, 3);
    assert.ok(f.stamina < 30);
    for (let i = 0; i < 450; i++) f = step(tired);
    assert.equal(f.stamina, 100);
    assert.equal(f.last.id, 3);
} finally {
    tired.free();
}

// Aim anew at the moving opponent. A quick third input must still come out,
// even when the defender has moved out of the original striking line.
for (const sequence of ['평강평', '평강강', '강강평']) {
    const duel = new Dojang({ mode: 'match' });
    try {
        let f = duel.snapshot(),
            sent = 0;
        for (let i = 0; i < 240; i++) {
            let attack = null;
            if (sent < 3 && i === sent * 43) {
                const chest = f.opponent.parts[1][0];
                attack = {
                    kind: sequence[sent++] === '평' ? 'light' : 'heavy',
                    target: { x: chest.x - 0.145, y: chest.y, z: chest.z },
                };
            }
            f = step(duel, attack);
            if (f.last?.id === 3) break;
        }
        assert.equal(f.last?.technique, FINISHERS[sequence].id, sequence);
        assert.equal(f.combo, sequence);
    } finally {
        duel.free();
    }
}

// Same 30 s at high aim. A brief reset between three-kick exchanges
// should clear the cost of even light-heavy-heavy; relentless attacks should not.
for (const [name, gaps, shouldBlock] of [
    ['paced', [0.75, 0.75, 1.75], false],
    ['continuous', [0.75], true],
]) {
    const game = new Dojang();
    try {
        let next = 0,
            attempts = 0,
            blocked = 0,
            f;
        for (let i = 0; i < 30 / tick; i++) {
            let attack = null;
            if (i === next) {
                attack = command(attempts % 3 === 0 ? 'light' : 'heavy');
                attack.target.y = 1.65;
                next += Math.round(gaps[attempts % gaps.length] / tick);
                attempts++;
            }
            const previous = f;
            f = step(game, attack);
            if (!previous?.exhausted && f.exhausted) blocked++;
        }
        console.log(name, { attempts, started: f.last.id, blocked });
        assert.equal(blocked > 0, shouldBlock);
        if (!shouldBlock) assert.equal(f.last.id, attempts);
    } finally {
        game.free();
    }
}

// Reservations preserve the latest exact aim, expire and cannot be revived.
slot.put(command(), 0);
slot.holdForChain(0.12);
assert.equal(slot.peek(0.4).kind, 'light');
slot.put(command('heavy'), 0.4);
slot.holdForChain(0.4);
assert.equal(slot.peek(0.65).kind, 'heavy');
slot.endChain(0.65);
assert.equal(slot.peek(0.65), null);
slot.put(command(), 1);
slot.holdForChain(1.2);
assert.equal(slot.peek(1.2), null);
assert.equal(CombatRules.staminaGain(0, 1), 10);
assert.equal(CombatRules.staminaGain(1, 1), 80);
