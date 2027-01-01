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
assert.ok(center.hand.y > tip.hand.y + 0.15);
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
for (let i = 0; i < HZ; i++) far.step(new Vector3(-1, 0, 0));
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

// The two athletes use the same solver. Starting from an identical upper guard,
// compare holding, actively meeting the swing, and guarding the wrong line.
for (const mode of ['tip', 'center']) {
    for (const maneuver of ['hold', 'parry', 'open']) {
        const duel = new SwordLab();
        duel.mode = mode;
        const [self, rival] = duel.blades;
        assert.ok(
            self.body.isDynamic() && rival.body.isDynamic() && self.body.isCcdEnabled() && rival.body.isCcdEnabled(),
        );
        let contact = null,
            angle = null,
            deflection = 0;
        for (let t = 0; t < 240; t++) {
            if (t === 60) duel.place(new Vector3(0.1, maneuver === 'open' ? 0.35 : 2, 0));
            if (t === 190 && maneuver === 'parry') duel.strike(duel.actors[1].bodies[2].translation());
            duel.step();
            if (duel.result?.impulse && !contact) {
                contact = duel.result;
                angle = rival.actualAngle();
            }
            if (contact) deflection = Math.max(deflection, Math.abs(rival.actualAngle() - angle));
        }
        console.log(mode, maneuver, duel.score, contact?.label, contact?.impulse, deflection);
        if (maneuver === 'open') assert.equal(duel.score[1], 1);
        else {
            assert.ok(contact?.impulse > 0);
            assert.equal(contact.label, maneuver === 'hold' ? '막기' : '쳐내기');
            assert.deepEqual(duel.score, [0, 0]);
            assert.ok(deflection > 0.01);
        }
        duel.world.free();
    }
}
const riposte = new SwordLab();
for (let t = 0; t < 300; t++) {
    if (t === 60) riposte.place(new Vector3(0.1, 2, 0));
    if (t === 226) riposte.strike(riposte.actors[1].bodies[2].translation());
    riposte.step();
}
assert.deepEqual(riposte.score, [1, 0]);
riposte.world.free();
