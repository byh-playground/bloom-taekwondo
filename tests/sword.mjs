import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { SwordLab, READY, HZ } from '../src/sword/sim.js';
await READY;
const lab = new SwordLab({ sparring: false });
function run(ticks = HZ) {
    for (let i = 0; i < ticks; i++) lab.step();
    return lab.snapshot();
}
run();
const guide = new Vector3(-0.23, 2.05, 0);
lab.place(guide);
const tip = run();
assert.equal(tip.ratio, 1);
assert.equal(tip.result, null);
lab.mode = 'center';
const center = run();
assert.ok(center.ratio > 0.5 && center.ratio < 0.6);
assert.ok(center.hand.distanceTo(tip.hand) > 0.04);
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
console.log('Sword pose, mode switch, single hit and out-of-range miss passed');
for (const mode of ['tip', 'center']) {
    const trial = new SwordLab({ sparring: false });
    trial.mode = mode;
    trial.place(guide);
    const gap = () => trial.actors[0].root.distanceTo(trial.actors[1].root);
    const initial = gap();
    for (let i = 0; i < 10 * HZ; i++) trial.step();
    console.log(mode, initial, gap());
    assert.ok(Math.abs(gap() - initial) < 0.07);
    trial.strike(trial.actors[1].bodies[2].translation());
    for (let i = 0; i < HZ; i++) trial.step();
    assert.ok(trial.result.pos);
    trial.world.free();
}

// At equal distance only a blade in the incoming path can stop the cut.
// Test each guard independently, including lateral sweeps in both directions.
const pose = (lane) => new Vector3(-0.3, lane ? 1.15 : 2.1, lane * 0.83);
for (const mode of ['tip', 'center']) {
    for (const [cycle, incoming] of [-1, 1, 0].entries()) {
        for (const guard of [-1, 0, 1]) {
            const duel = new SwordLab();
            duel.mode = mode;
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
            const label = [mode, incoming, guard].join('/');
            if (incoming === guard) {
                assert.equal(duel.result?.label, '막기', label);
                assert.ok(duel.result.impulse > 0 && deflection > 0.01, label);
                assert.deepEqual(duel.score, [0, 0]);
            } else assert.deepEqual(duel.score, [0, 1], label);
            duel.world.free();
        }
    }
    for (const lane of [-1, 1]) {
        const lab = new SwordLab({ sparring: false });
        lab.mode = mode;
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
        const duel = new SwordLab();
        duel.mode = mode;
        for (let i = 0; i < 310; i++) {
            if (i === 40) duel.place(pose(-1));
            if (i === (parry ? 203 : 245)) duel.strike(duel.actors[1].bodies[1].translation());
            duel.step();
        }
        if (parry) assert.equal(duel.result.label, '쳐내기');
        else assert.deepEqual(duel.score, [1, 0]);
        duel.world.free();
    }
    console.log(mode, 'directional guards, lateral cuts, parry and riposte passed');
}
