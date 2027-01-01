// BLOOM Judo mockup verification: real taekwondo active ragdoll, grip
// springs, foot lift + mouse swing. No scripted falls anywhere below;
// every outcome is read back from the physics state.
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { JudoMatch, READY, HZ } from '../src/judo/sim.js';

await READY;
const idle = {
    move: new Vector3(),
    lift: { left: false, right: false },
    swing: { x: 0, y: 0 },
};
function run(seconds, commandAt, opts) {
    const m = new JudoMatch(opts);
    let minP = 9,
        minO = 9,
        gripTime = 0,
        maxLift = 0;
    for (let t = 0; t < seconds * HZ; t++) {
        const snap = m.step(commandAt(t / HZ, m));
        if (snap.gripped) gripTime += 1 / HZ;
        minP = Math.min(minP, m.player.hipHeight());
        minO = Math.min(minO, m.opponent.hipHeight());
        maxLift = Math.max(maxLift, m.player.lift.left, m.player.lift.right);
    }
    return { m, minP, minO, gripTime, maxLift };
}

// Approach: hands reach and the grip engages by itself, nobody falls.
{
    const { m, gripTime } = run(8, () => idle);
    assert.ok(gripTime > 4, `auto grip should engage and hold, got ${gripTime}s`);
    assert.equal(m.player.falls + m.opponent.falls, 0, 'standing grip should not topple anyone');
    console.log('auto-grip ok', gripTime.toFixed(1) + 's');
}
// Push/pull while gripped transmits force but is not a free throw.
{
    const { m, minO } = run(12, (t) => ({
        ...idle,
        move: new Vector3(t < 1 ? 1.6 : Math.sin(t * 1.4) * 1.4, 0, Math.cos(t * 0.9) * 0.8),
    }));
    assert.ok(minO < 0.82, 'push/pull should visibly disturb the opponent');
    assert.equal(m.opponent.falls, 0, 'push/pull alone should not guarantee a fall');
    console.log('push-pull ok, opponent min hip', minO.toFixed(2));
}
// Foot lift + whip swing hooks the leg and topples the opponent.
{
    const { m, maxLift } = run(14, (t, match) => {
        const cycle = t % 2.2;
        return {
            ...idle,
            move: new Vector3(match.gripped ? 0.55 : 1.6, 0, 0),
            lift: { left: false, right: match.gripped && cycle > 0.4 && cycle < 1.5 },
            swing: match.gripped && cycle > 0.75 && cycle < 1.1 ? { x: 2600, y: 700 } : { x: 0, y: 0 },
        };
    });
    assert.ok(maxLift > 0.9, 'click should lift the foot fully');
    assert.ok(m.opponent.falls >= 1, `swing sweep should topple opponent, falls=${m.opponent.falls}`);
    assert.equal(m.player.falls, 0, 'attacker should stay up on a clean sweep');
    console.log('lift+swing throw ok');
}
// Guide the right foot between the legs, then drive forward and sweep up.
for (const speed of [0, 0.55]) {
    const { m } = run(2, (t, match) => {
        const held = match.gripped && t > 0.4 && t < 1.5;
        const progress = (t - 0.75) / 0.21;
        const arc = Math.max(0, Math.min(1, progress));
        const target = match.player.root.clone().add(new Vector3(0.52 + 0.84 * arc, 0.12 + 0.77 * arc, 0));
        return {
            move: new Vector3(match.gripped ? speed : 1.6, 0, 0),
            lift: { left: false, right: held },
            aim: { left: null, right: held ? target : null },
            swing: held && progress >= 0 && progress < 1 ? { x: 800, y: -160 / 0.21 } : idle.swing,
        };
    });
    assert.equal(m.player.falls, 0);
    assert.equal(m.opponent.falls, speed ? 1 : 0, 'the same arc needs the right entry distance');
}
console.log('aimed rising sweep ok');
// Mouse-shake spam is not a dominant strategy.
{
    const { m } = run(12, (t, match) => ({
        ...idle,
        move: new Vector3(match.gripped ? 0.3 : 1.6, 0, 0),
        lift: { left: false, right: match.gripped },
        swing: match.gripped ? { x: Math.sin(t * 14) * 3000, y: Math.cos(t * 11) * 1200 } : { x: 0, y: 0 },
    }));
    assert.equal(m.opponent.falls, 0, 'shaking should not throw a defending opponent');
    console.log('shake spam ok');
}
// Both feet up wins nothing and endangers the attacker.
{
    const { m, minP } = run(10, (t, match) => ({
        ...idle,
        move: new Vector3(match.gripped ? 0 : 1.6, 0, 0),
        lift: { left: match.gripped, right: match.gripped },
        swing: match.gripped ? { x: Math.sin(t * 9) * 2600, y: 600 } : { x: 0, y: 0 },
    }));
    assert.equal(m.opponent.falls, 0, 'both-feet-up should not throw the opponent');
    assert.ok(minP < 0.72, 'both-feet-up should destabilise the attacker');
    console.log('both-lift tradeoff ok');
}
// Grip releases when the opponent goes down.
{
    const m = new JudoMatch();
    let releasedAfterFall = false;
    for (let t = 0; t < 16 * HZ; t++) {
        const cycle = (t / HZ) % 2.2;
        m.step({
            ...idle,
            move: new Vector3(m.gripped ? 0.55 : 1.6, 0, 0),
            lift: { left: false, right: m.gripped && cycle > 0.4 && cycle < 1.5 },
            swing: m.gripped && cycle > 0.75 && cycle < 1.1 ? { x: 2600, y: 700 } : { x: 0, y: 0 },
        });
        if (m.opponent.falls > 0 && !m.gripped) releasedAfterFall = true;
    }
    assert.ok(m.opponent.falls >= 1 && releasedAfterFall, 'grip should release on a fall');
    console.log('grip release on fall ok');
}
// Defence from the same verbs: step away from the threat, or counter-swing.
{
    const still = run(30, () => idle);
    const stepped = run(30, (t, match) => {
        const threat = Math.max(match.opponent.lift.left, match.opponent.lift.right) > 0.5;
        const away = new Vector3().copy(match.player.root).sub(match.opponent.root).setY(0).normalize();
        return { ...idle, move: threat ? away.multiplyScalar(1.6) : new Vector3() };
    });
    assert.ok(stepped.m.player.falls <= still.m.player.falls, 'stepping away should not hurt');
    const counter = run(40, (t, match) => {
        const threat = Math.max(match.opponent.lift.left, match.opponent.lift.right) > 0.5;
        return {
            ...idle,
            move: new Vector3(threat ? -1.2 : 0, 0, threat ? 0.8 : 0),
            lift: { left: false, right: threat },
            swing: threat ? { x: -2600, y: 800 } : { x: 0, y: 0 },
        };
    });
    assert.ok(counter.m.opponent.falls >= 1, 'counter-swing should be able to throw the attacker');
    console.log('defence/counter ok');
}
// Quick reset restores a clean exchange.
{
    const m = new JudoMatch();
    for (let t = 0; t < 2 * HZ; t++) m.step({ ...idle, move: new Vector3(1.6, 0, 0) });
    m.reset();
    const snap = m.step(idle);
    assert.ok(snap.player.root.x < -0.5 && snap.opponent.root.x > 0.5, 'reset should restore start positions');
    console.log('reset ok');
}
console.log('judo mockup tests passed');
