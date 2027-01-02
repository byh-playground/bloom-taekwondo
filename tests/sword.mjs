import { Rival } from '../src/sword/ai/rival.js';
import { Stroke } from '../src/sword/simulation/stroke.js';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { SwordLab, READY, HZ, GUARD, LENGTH } from '../src/sword/simulation/world.js';
import { EdgeSweep } from '../src/sword/simulation/contact.js';
await READY;
function pass(speed, depth, flat = false, follow = false) {
    const center = new Vector3(0.5, 0, 0);
    const collider = {
        radius: () => 0.1,
        halfHeight: () => 0.35,
        translation: () => center,
        rotation: () => ({ x: 0, y: 0, z: 0, w: 1 }),
        isEnabled: () => true,
    };
    const hand = new Vector3(0, 0, -0.2);
    const blade = {
        body: { translation: () => hand },
        direction: () => new Vector3(1, 0, 0),
        attack: { center: new Vector3(1, 0, 0), axis: flat ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1) },
        foe: { bodies: [{ isEnabled: () => true, collider: () => collider }] },
    };
    const sweep = new EdgeSweep(0.1, 1, HZ);
    sweep.sample(blade, false);
    while (hand.z < depth - 0.1) {
        hand.z = Math.min(depth - 0.1, hand.z + speed / HZ);
        if (follow) center.z = hand.z + 0.2;
        const hit = sweep.sample(blade, true);
        if (hit) return hit;
    }
    return null;
}
assert.ok(pass(14, 0.1));
assert.equal(pass(3, 0.1), null);
assert.equal(pass(14, 0.03), null);
assert.equal(pass(14, 0.1, true), null);
assert.equal(pass(14, 0.1, false, true), null);
const lab = new SwordLab({ sparring: false });
function run(ticks = HZ) {
    for (let i = 0; i < ticks; i++) lab.step();
    return lab.snapshot();
}
run();
const guide = new Vector3(-0.23, 2.05, 0);
lab.place(guide);
const center = run();
assert.equal(center.result, null);
assert.equal(center.ratio * LENGTH, (GUARD + LENGTH) / 2);
assert.ok(!('mode' in center));
assert.ok(Math.abs(run().hand.y - center.hand.y) < 0.08);
const target = new Vector3(0.735, 1.55, 0);
lab.strike(target);
lab.strike(guide);
assert.deepEqual(lab.snapshot().target, target);
const hit = run();
assert.ok(hit.result.pos);
assert.equal(hit.result.id, 1);
assert.equal(hit.target, undefined);
assert.equal(run().result.id, 1);
lab.world.free();
const far = new SwordLab({ sparring: false });
for (let i = 0; i < HZ; i++) far.step(new Vector3(0, 0, 1));
far.strike(target);
for (let i = 0; i < HZ; i++) far.step();
assert.equal(far.result.label, '빗나감');
far.world.free();
console.log('Sword pose, fixed blade center, single hit and out-of-range miss passed');
{
    const trial = new SwordLab({ sparring: false });
    trial.place(guide);
    const gap = () => trial.actors[0].root.distanceTo(trial.actors[1].root);
    const initial = gap();
    for (let i = 0; i < 10 * HZ; i++) trial.step();
    console.log(initial, gap());
    assert.ok(Math.abs(gap() - initial) < 0.07);
    trial.strike(trial.actors[1].bodies[2].translation());
    for (let i = 0; i < HZ; i++) trial.step();
    assert.ok(trial.result.pos);
    trial.world.free();
}

// Isolate the original eight outgoing strokes from the tactical choice.
// Movement, reach, timing, physical contact and defence still use the game.
class ReferenceRival extends Rival {
    index = 0;
    choose() {
        const [x, y, kind] = [
            [-1, 0, 'light'],
            [1, 0, 'light'],
            [0, 1, 'heavy'],
            [0, -1, 'light'],
            [-1, 0, 'heavy'],
            [0, 1, 'light'],
            [1, 0, 'heavy'],
            [0, -1, 'heavy'],
        ][this.index++ % 8];
        return { x, y, kind };
    }
}
class DirectionFixture extends SwordLab {
    rival = new ReferenceRival(HZ);
}

// Replay fixed close-range inputs for the fracture and rebound fixtures.
// These tests require the same strike times independent of AI decisions.
class ContactFixture extends SwordLab {
    clock = 0;
    constructor() {
        super({ separation: 1.34 });
    }
    opponent() {
        const [player, enemy] = this.actors;
        const rival = this.blades[1];
        const tick = this.clock % (HZ * 2);
        const cycle = Math.floor(this.clock++ / (HZ * 2));
        const move = new Vector3();
        if (rival.stun || rival.attack || !enemy.upright()) return move;
        const gap = player.root.clone().sub(enemy.root);
        if (tick < HZ && (gap.length() > 1.4 || gap.length() < 1.18))
            move.copy(gap)
                .normalize()
                .multiplyScalar(gap.length() > 1.4 ? 0.64 : -0.42);
        if (tick === HZ) {
            rival.lane = [-1, 1, 0][cycle];
            this.warning = Stroke.directions[rival.lane + 1];
            rival.height = rival.lane ? 0 : 0.86;
        }
        if (tick === Math.round(1.48 * HZ) && this.warning)
            rival.strike(player.bodies[rival.lane ? 1 : 2].translation());
        return move;
    }
}

// At equal distance only a blade in the incoming path can stop the cut.
// Test each guard independently, including lateral sweeps in both directions.
const pose = (lane) => new Vector3(-0.3, lane ? 1.15 : 2.1, lane * 0.83);
{
    for (const [cycle, incoming] of [-1, 1, 0].entries()) {
        for (const guard of [-1, 0, 1]) {
            const duel = new ContactFixture();
            duel.clock = cycle * HZ * 2;
            const [self, rival] = duel.blades;
            assert.ok(
                self.body.isDynamic() &&
                    rival.body.isDynamic() &&
                    self.body.isCcdEnabled() &&
                    rival.body.isCcdEnabled(),
            );
            let frozen = null,
                deflection = 0;
            for (let t = 0; t < 240; t++) {
                if (t === 40) duel.place(pose(guard));
                duel.step();
                if (duel.pause) {
                    frozen ??= rival.direction();
                    assert.ok(frozen.distanceTo(rival.direction()) < 1e-6);
                } else if (frozen) deflection = Math.max(deflection, frozen.distanceTo(rival.direction()));
            }
            const label = [incoming, guard].join('/');
            if (incoming === guard) {
                assert.equal(duel.result?.label, '막기', label);
                assert.ok(!duel.cut && !duel.wounds[0]);
                assert.ok(duel.result.impulse > 0 && deflection > 0.01, label);
                assert.deepEqual(duel.score, [0, 0]);
            } else {
                assert.deepEqual(duel.score, [0, 1], label);
                assert.equal((duel.cut ?? duel.wounds[0]).victim, 0);
            }
            duel.world.free();
        }
    }
    for (const lane of [-1, 1]) {
        const lab = new SwordLab({ sparring: false });
        lab.place(pose(lane));
        const lateral = [];
        for (let i = 0; i < 200; i++) {
            if (i === 120) lab.strike(lab.actors[1].bodies[1].translation());
            lab.step();
            if (lab.blades[0].attack) lateral.push(lab.snapshot().tip.z * lane);
        }
        assert.ok(Math.max(...lateral) > 1 && Math.min(...lateral) < -1);
        assert.ok(lateral.indexOf(Math.max(...lateral)) < lateral.indexOf(Math.min(...lateral)));
        assert.deepEqual(lab.score, [1, 0]);
        lab.world.free();
    }
    for (const parry of [true, false]) {
        const duel = new ContactFixture();
        for (let i = 0; i < 310; i++) {
            if (i === 40) duel.place(pose(-1));
            if (i === (parry ? 203 : 245)) duel.strike(duel.actors[1].bodies[1].translation());
            duel.step();
        }
        if (parry) assert.equal(duel.result.label, '쳐내기');
        else assert.deepEqual(duel.score, [1, 0]);
        duel.world.free();
    }
    console.log('directional guards, lateral cuts, parry and riposte passed');
}

// Exercise real blade contacts. The fragment planes and transforms must
// come from that contact, including when only a sleeve is intersected.
for (const [lane, height, area] of [
    [-1, 0.5, '다리'],
    [1, 1.14, '팔'],
    [0, 1.5, '몸통'],
    [1, 1.5, '머리'],
]) {
    const duel = new SwordLab({ sparring: false });
    duel.place(pose(lane));
    for (let i = 0; i < 220 && !duel.cut && !duel.wounds[1]; i++) {
        if (i === 120) duel.strike(new Vector3(0.67, height, 0));
        duel.step();
    }
    const cut = duel.cut ?? duel.wounds[1];
    assert.ok(duel.result.label.includes(area));
    assert.equal(cut.victim, 1);
    assert.ok(Math.abs(cut.normal.dot(cut.drive)) < 1e-5);
    assert.ok(cut.point.distanceTo(duel.result.pos) < 0.1);
    for (const [side, surfaces] of cut.surfaces.entries()) {
        const cap = surfaces.find((s) => s.material === -1);
        assert.ok(cap?.data.length >= 18);
        for (const surface of surfaces) {
            assert.ok(surface.data.every(Number.isFinite));
            for (let i = 0; i < surface.ids.length; i += 3)
                assert.ok(surface.ids[i] < cut.fragments[side].bones.length);
        }
    }
    if (cut.part >= 3)
        assert.ok(cut.fragments[1].bones.every((b) => Math.floor(b.part / 3) === Math.floor(cut.part / 3)));
    for (const half of structuredClone(cut.snapshot()).transforms)
        for (const [, q] of half) assert.ok(Math.abs(Math.hypot(q.x, q.y, q.z, q.w) - 1) < 0.001);
    const initial = cut.fragments.map((f) => f.bones[0].center);
    for (let tick = 0; tick < 2 * HZ && !cut.finished; tick++) duel.step();
    assert.deepEqual(duel.score, [1, 0]);
    for (const [i, f] of cut.fragments.entries()) {
        if (cut.live && i === 0) continue;
        assert.ok(initial[i].distanceTo(f.bones[0].body.translation()) > 0.035);
        for (const { body } of f.bones) {
            const pos = body.translation();
            assert.ok(new Vector3().copy(pos).length() < 8 && pos.y > -0.2);
        }
    }
    duel.world.free();
}
console.log('Contact plane, capped surfaces, retained joints, free fall and score passed.');
{
    const duel = new SwordLab({ sparring: false });
    duel.place(pose(0));
    for (let i = 0; i < 240; i++) {
        if (i === 120) duel.strike(new Vector3(0.67, 1.14, 0));
        duel.step();
    }
    assert.match(duel.result.label, /스침/);
    assert.ok(!duel.cut && !duel.wounds[1]);
    assert.ok(duel.result.metrics.depth < 0.64 * duel.result.metrics.radius);
    duel.world.free();
}
for (const lane of [-1, 0, 1]) {
    const duel = new ContactFixture();
    for (let i = 0; i < 740 && !duel.cut; i++) {
        if (i === 40) duel.place(pose(lane));
        if (duel.wounds[0]?.age === 100) duel.strike(duel.actors[1].bodies[1].translation());
        duel.step();
    }
    assert.ok(duel.wounds.every(Boolean));
    for (const wound of duel.wounds) {
        const end = wound.arm === 'right' ? 11 : 14;
        if (wound.part < end) {
            assert.ok(!wound.fragments[0].bones.some((b) => b.part === end));
            assert.ok(wound.fragments[1].bones.some((b) => b.part === end));
        }
    }
    assert.equal(duel.blades[0].side, lane < 0 ? 'left' : 'right');
    assert.equal(duel.blades[1].side, lane < 0 ? 'left' : 'right');
    for (const [i, wound] of duel.wounds.entries()) {
        assert.ok(!duel.actors[i].bodies[wound.arm === 'right' ? 11 : 14].isEnabled());
    }
    if (lane === 1) {
        assert.equal(duel.cut.victim, 0);
        assert.ok(!duel.snapshot().wounds[0]);
    } else {
        assert.deepEqual(duel.score, [1, 1]);
        assert.ok(!duel.cut);
        if (!lane) assert.equal(duel.result.label, '막기');
    }
    duel.world.free();
}
console.log('Shallow contact, hand switching, counter, guard and subsequent cut passed.');

// Player attacks use only the held pose. A press locks one attack
// through draw, reversal, forward travel and recovery.
{
    for (const [x, y] of [
        [-1, 0],
        [1, 0],
        [0, 1],
        [0, -1],
        [-0.8, 0.8],
    ]) {
        const timings = [];
        for (const kind of ['light', 'heavy']) {
            const duel = new SwordLab({ sparring: false });
            duel.input('hover', { x, y });
            for (let t = 0; t < 90; t++) duel.step();
            assert.equal(duel.result, null);
            duel.input(kind);
            const blade = duel.blades[0],
                attack = blade.attack;
            duel.input('hover', { x: -x, y: -y });
            let ticks = 0,
                firstActive = 0;
            while (blade.attack && ticks < 160) {
                duel.input('light');
                assert.equal(blade.attack, attack);
                duel.step();
                ticks++;
                if (attack.stroke.active) firstActive ||= ticks;
                if (!firstActive) assert.equal(duel.result, null);
            }
            assert.ok(firstActive > attack.stroke.draw && ticks < 160);
            assert.equal(blade.attack, null);
            timings.push([firstActive, ticks]);
            assert.deepEqual(duel.score, [1, 0]);
            const { drive, runup } = duel.result.metrics;
            assert.ok(-x * drive.z - y * drive.y > 0.65);
            assert.ok(runup > 0);
            duel.world.free();
        }
        assert.ok(timings[1][0] > timings[0][0] && timings[1][1] > timings[0][1]);
    }
    for (const x of [0, 0.08, 0.15, 0.25, 0.35]) {
        const duel = new SwordLab({ sparring: false });
        duel.input('hover', { x, y: 0 });
        for (let t = 0; t < 90; t++) duel.step();
        duel.input('light');
        for (let t = 0; t < 100; t++) duel.step();
        assert.ok(!duel.cut && !duel.wounds[1]);
        assert.equal(duel.result, null);
        duel.world.free();
    }
    for (const [cycle, side] of [-1, 1, 0].entries()) {
        const duel = new DirectionFixture();
        duel.rival.index = cycle;
        for (let t = 0; t < 265; t++) {
            if (t === 42) duel.input('hover', { x: side * 0.68, y: side ? 0 : 0.68 });
            duel.step();
        }
        assert.equal(duel.result.label, '막기');
        duel.world.free();
    }
}
for (const kind of ['light', 'heavy']) {
    const duel = new ContactFixture();
    duel.input('hover', { x: -1, y: 0 });
    for (let t = 0; t < 90; t++) duel.step();
    duel.input(kind);
    for (let t = 0; t < 118; t++) duel.step();
    assert.equal(duel.result.label, '상대 방어');
    assert.deepEqual(duel.score, [0, 0]);
    duel.world.free();
}
console.log('Pose-locked clicks, windup, recovery, compact guard, blocks and heavy cuts passed.');

for (const [mark, [x, y]] of [
    [-1, 0],
    [0, 1],
    [1, 0],
    [0, -1],
].entries()) {
    const v = new Vector3(x, y, 0);
    assert.equal(Stroke.mark(v), mark);
    assert.equal(Stroke.outside(v.clone().multiplyScalar(Stroke.reach)), false);
    assert.equal(Stroke.outside(v.clone().multiplyScalar(Stroke.reach + 0.001)), true);
    for (const kind of ['light', 'heavy']) {
        const lab = new SwordLab({ sparring: false });
        lab.input('hover', v.clone().multiplyScalar(Stroke.reach - 0.001));
        for (let t = 0; t < 90; t++) lab.step();
        const blade = lab.blades[0];
        assert.equal(blade.snapshot().outside, false);
        lab.input(kind);
        lab.input('hover', v);
        assert.equal(blade.attack, null);
        for (let t = 0; t < 10; t++) lab.step();
        assert.equal(blade.attack, null, 'moving outside cannot release a rejected click');
        assert.equal(lab.result, null);
        assert.deepEqual(lab.score, [0, 0]);
        lab.input('hover', v.clone().multiplyScalar(Stroke.reach));
        lab.input(kind);
        assert.equal(blade.attack, null, 'instant return to the guard boundary');
        lab.input('hover', v.clone().multiplyScalar(Stroke.reach + 0.001));
        lab.input(kind);
        assert.equal(blade.attack.stroke.phase, 'draw');
        lab.world.free();
    }
}

// Staying extended in the correct lane cannot passively block.
for (const [cycle, side] of [-1, 1, 0].entries()) {
    const duel = new DirectionFixture();
    assert.equal(duel.blades[0].snapshot().outside, false);
    duel.rival.index = cycle;
    for (let t = 0; t < 265; t++) {
        if (t === 42) duel.input('hover', { x: side * 1.2, y: side ? 0 : 1.2 });
        duel.step();
    }
    assert.deepEqual(duel.score, [0, 1]);
    duel.world.free();
}
console.log('Four guard boundaries, locked swing origins and extended guard vulnerability passed.');

// Measure the simulated edge in the same plane as the pointer, including
// camera depth. The opponent stays idle and supplies no attack direction.
{
    const duel = new SwordLab({ sparring: false });
    const blade = duel.blades[0];
    const rayX = 0.61,
        rayY = 0.5;
    for (let i = 0; i < 16; i++) {
        const angle = (i * Math.PI) / 8;
        const x = Math.cos(angle),
            y = Math.sin(angle);
        duel.input('hover', { x: x * 0.5, y: y * 0.5, rayX, rayY });
        for (let t = 0; t < 80; t++) duel.step();
        const edge = blade.direction(),
            depth = edge.dot(blade.forward);
        const u = edge.dot(blade.lateral) + depth * rayX,
            v = edge.y + depth * rayY;
        assert.ok(Math.abs(u * x + v * y) < Math.sin(Math.PI / 90) * Math.hypot(u, v), 'guard tangent ' + i);
    }
    const held = blade.desired();
    duel.input('hover', { x: 0, y: 0, rayX, rayY });
    duel.step();
    assert.ok(held.angleTo(blade.desired()) < 1e-6);
    duel.world.free();
}

// A level low guard must intercept a rising heavy cut before the leg.
{
    const duel = new DirectionFixture();
    duel.rival.index = 7;
    let respond;
    for (let tick = 0; tick < 340 && !duel.result; tick++) {
        duel.step();
        if (duel.warning) respond ??= tick + 12;
        if (tick === respond) duel.input('hover', { x: 0, y: -0.5, rayX: 0.61, rayY: 0.5 });
    }
    assert.ok(duel.result?.impulse > 0);
    assert.deepEqual(duel.score, [0, 0]);
    duel.world.free();
}

// The same guard also lets a recovered opponent catch a late riposte.
for (const kind of ['light', 'heavy'])
    for (const [extend, delay] of [
        [false, 20],
        [true, 20],
        [false, 24],
        [true, 24],
    ]) {
        const duel = new DirectionFixture();
        let block;
        for (let t = 0; t < 375; t++) {
            if (t === 42) duel.input('hover', { x: -0.68, y: 0 });
            if (extend && t === block + 2) duel.input('hover', { x: -1.24, y: 0 });
            if (t === block + delay) {
                duel.input(kind);
                assert.equal(!!duel.blades[0].attack, extend);
                if (!extend) break;
            }
            duel.step();
            if (duel.result?.label === '막기') block ??= t;
            if (duel.result?.id === 2) break;
        }
        assert.ok(block);
        assert.deepEqual(duel.score, [Number(extend && delay === 20), 0]);
        if (extend && delay === 24) assert.ok(duel.result.id === 2 && duel.result.impulse > 0);
        if (!extend) assert.equal(duel.result.label, '막기');
        duel.world.free();
    }

// Follow the warning through the eight reference cuts without resetting.
const angles = { 왼쪽: Math.PI, 오른쪽: 0, 상단: Math.PI / 2, 하단: -Math.PI / 2 };
for (const delta of [-0.41, 0, 0.41]) {
    const duel = new DirectionFixture();
    const [self, rival] = duel.blades;
    assert.ok(self.owner.root.distanceTo(rival.owner.root) >= 3);
    const blocked = new Set();
    let cue,
        respond,
        kind,
        previous = 0,
        last = 0;
    for (let tick = 0; tick < HZ * 13 && blocked.size < 8; tick++) {
        duel.step();
        if (duel.warning && !cue) {
            assert.ok(self.owner.root.distanceTo(rival.owner.root) < 1.6);
            cue = duel.warning;
            respond = tick + Math.round(HZ * 0.1);
        }
        if (tick === respond) {
            const angle = angles[cue] + delta;
            const r = Stroke.reach - Stroke.markWidth / 2;
            duel.input('hover', { x: r * Math.cos(angle), y: r * Math.sin(angle), rayX: 0.61, rayY: 0.5 });
        }
        if (rival.attack) {
            const stroke = rival.attack.stroke;
            assert.ok(stroke instanceof Stroke && stroke.outside);
            assert.equal(Stroke.directions[Stroke.mark(stroke.pose)], cue);
            if (stroke.phase === 'swing') kind = stroke.kind;
        }
        if (duel.result && duel.result.id !== previous) {
            previous = duel.result.id;
            assert.ok(kind && duel.result.impulse > 0);
            assert.match(duel.result.label, /^(막기|쳐내기)$/);
            assert.ok(!duel.cut && !duel.wounds[0]);
            assert.deepEqual(duel.score, [0, 0]);
            assert.ok(tick - last < HZ * (last ? 1.6 : 2.5));
            last = tick;
            blocked.add(cue + kind);
            cue = kind = null;
        }
    }
    assert.equal(blocked.size, 8);
    duel.world.free();
}
for (const next of [3, 7]) {
    const duel = new DirectionFixture();
    duel.rival.index = next;
    duel.input('hover', { x: 1.3, y: 0 });
    for (let t = 0; t < 3 * HZ && !duel.result; t++) duel.step();
    assert.deepEqual(duel.score, [0, 1]);
    assert.ok(duel.result.metrics.drive.y > 0.5);
    duel.world.free();
}
console.log('Continuous sparring, four directions, both cuts and upward contact passed.');

// Change only the measured edge location or range. Adjacent oblique lines
// must not collapse into a single cardinal or diagonal preset.
{
    const ai = new Rival(HZ);
    const near = ai.choose(0.65, 0.3, 1.2, false),
        far = ai.choose(0.65, 0.3, 1.42, false);
    assert.equal(near.kind, 'light');
    assert.equal(far.kind, 'heavy');
    assert.ok(near.x < 0 && near.y < 0 && far.y < near.y);
    assert.ok(ai.choose(-0.65, 0.3, 1.42, false).x > 0);
    assert.equal(ai.choose(0.05, 0.01, 1.42, false).kind, 'light');
    assert.equal(new Set(Array.from({ length: 30 }, (_, i) => ai.choose(0.65, 0.1 + i * 0.01, 1.4, false).y)).size, 30);
}
// Follow the adaptive rival's actual angles, including non-cardinal swings.
{
    const duel = new SwordLab();
    let tick,
        angle,
        previous = 0;
    const lines = new Set(),
        kinds = new Set();
    for (let t = 0; t < 1600 && previous < 8; t++) {
        duel.step();
        if (duel.warning && tick === undefined) {
            tick = t;
            angle = duel.snapshot().warningAngle;
            lines.add(Math.round(angle * 10));
        }
        if (t === tick + 12)
            duel.input('hover', { x: 0.73 * Math.cos(angle), y: 0.73 * Math.sin(angle), rayX: 0.61, rayY: 0.5 });
        const stroke = duel.blades[1].attack?.stroke;
        if (stroke) {
            kinds.add(stroke.kind);
            assert.ok(stroke.pose.x * Math.cos(angle) + stroke.pose.y * Math.sin(angle) > 0.999);
        }
        if (duel.result && previous !== duel.result.id) {
            previous = duel.result.id;
            assert.ok(duel.result.impulse > 0);
            tick = undefined;
        }
    }
    assert.ok(lines.size >= 5 && previous === 8 && kinds.size === 2);
    assert.deepEqual(duel.score, [0, 0]);
    duel.world.free();
}
// Same opening, different timing. An available defender can parry and
// counter, while one already committed to its own cut cannot auto-block.
for (const kind of ['light', 'heavy'])
    for (const scenario of ['exposed', 'defended', 'committed']) {
        const duel = new SwordLab();
        const start = scenario === 'committed' ? 160 : 135;
        let counter = false;
        for (let t = 0; t < 360; t++) {
            if (t === 70) duel.input('hover', { x: -1, y: 0, rayX: 0.61, rayY: 0.5 });
            if (t === start) duel.input(kind);
            duel.step();
            if (t < start + Math.round(0.155 * HZ)) assert.ok(!duel.rival.covering);
            if (duel.result?.id === 1 && duel.warning && !counter) {
                assert.ok(duel.result.impulse > 0);
                const cue = duel.incoming();
                assert.ok(Stroke.outside(new Vector3(cue.x, cue.y, 0)));
                counter = true;
                if (scenario === 'defended')
                    duel.input('hover', { x: cue.x * 0.71, y: cue.y * 0.71, rayX: 0.61, rayY: 0.5 });
            }
            if (duel.score.some(Boolean) || duel.result?.id === 2) break;
        }
        assert.equal(counter, scenario !== 'committed');
        if (scenario === 'defended') assert.ok(duel.result.id === 2 && duel.result.impulse > 0);
        assert.deepEqual(duel.score, scenario === 'committed' ? [1, 0] : scenario === 'exposed' ? [0, 1] : [0, 0]);
        duel.world.free();
    }
console.log('Adaptive range, free-angle cues, parry, counter and punishable commitment passed.');
