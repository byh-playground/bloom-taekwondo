// BLOOM Judo mockup verification: real taekwondo active ragdoll, grip
// springs, stepping, pivoting and foot aim. No scripted falls anywhere below;
// every outcome is read back from the physics state.
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { JudoMatch, READY, HZ } from '../src/judo/sim.js';

await READY;
const idle = {
    move: new Vector3(),
    kick: null,
    aim: {},
    turn: false,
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
// Same approach, then hold one movement key for 1.5 seconds. Both
// athletes must travel with the grip, even when circling sideways.
function clinch() {
    const m = new JudoMatch();
    for (let i = 0; i < HZ; i++) m.step({ ...idle, move: new Vector3(i < 56 ? 1.85 : 0, 0, 0) });
    assert.ok(m.gripped);
    return m;
}
for (const axis of ['x', 'z'])
    for (const sign of [-1, 1]) {
        const m = clinch();
        const start = [m.player.root[axis], m.opponent.root[axis]];
        const move = new Vector3();
        move[axis] = sign * 1.85;
        for (let i = 0; i < 1.5 * HZ; i++) assert.ok(m.step({ ...idle, move }).gripped);
        const player = (m.player.root[axis] - start[0]) * sign;
        const opponent = (m.opponent.root[axis] - start[1]) * sign;
        console.log('clinch', axis, sign, player.toFixed(2), opponent.toFixed(2));
        assert.ok(player > 0.7 && opponent > 0.25, 'each athlete should follow the step');
        assert.equal(m.player.falls + m.opponent.falls, 0);
    }
{
    const m = clinch();
    const facing = () =>
        new Vector3(1, 0, 0)
            .applyQuaternion(m.player.bodies[0].rotation())
            .dot(m.opponent.root.clone().sub(m.player.root).normalize());
    for (let i = 0; i < HZ; i++) assert.ok(m.step({ ...idle, turn: true }).gripped);
    assert.ok(facing() < -0.8, 'turn the physical pelvis away');
    for (let i = 0; i < HZ; i++) m.step(idle);
    assert.ok(facing() > 0.8, 'return to face the opponent');
    assert.equal(m.player.falls + m.opponent.falls, 0);
}
// A floor target moves the sole in X/Z, even if a caller supplies a
// spurious height. On release, a single kick finishes without a pointer.
for (const side of ['left', 'right']) {
    const m = new JudoMatch({ opponentMode: 'still' });
    const p = m.player;
    const point = p.root.clone().add(new Vector3(0.27, 0.9, side === 'left' ? -0.15 : 0.15));
    for (let i = 0; i < 45; i++) m.step({ ...idle, aim: { [side]: point } });
    const foot = new Vector3().copy(p.footPosition(side));
    assert.ok(foot.y < 0.12 && p.lift[side] === 0);
    assert.ok(foot.clone().setY(0).distanceTo(point.clone().setY(0)) < 0.1);
    m.step({ ...idle, kick: side });
    const other = side === 'right' ? 'left' : 'right';
    for (let i = 0; i < 32; i++) m.step({ ...idle, kick: i === 12 ? other : null });
    const peak = new Vector3().copy(p.footPosition(side));
    assert.ok(peak.y > 0.7 && p.lift[other] === 0);
    assert.ok(peak.setY(0).distanceTo(foot.setY(0)) < 0.15, 'rise from actual foot position');
    for (let i = 0; i < 65; i++) m.step(idle);
    assert.ok(p.footPosition(side).y < 0.17 && p.lift[side] === 0, 'plant after one sweep');
}
console.log('ground aim, one-shot kick and landing ok');

// Hold a single mat coordinate during the pivot. Repeat the same entry
// without each component to distinguish a sweep from an automatic throw.
for (const [omit, release] of [
    ['turn', 171],
    ['placement', 171],
    ['kick', 171],
    ['headFirst', 166],
    [null, 169],
    [null, 171],
    [null, 175],
    ['earlyReturn', 171],
]) {
    const m = new JudoMatch();
    let released = false;
    let scored = false;
    let clearance = 0;
    const clean = !omit || omit === 'earlyReturn';
    let point;
    for (let i = 0; i < 4 * HZ; i++) {
        const turn = omit !== 'turn' && i >= 125 && i < (omit === 'earlyReturn' ? release : 286);
        if (i === 145) {
            const dir = m.opponent.root.clone().sub(m.player.root).normalize();
            point = m.player.root.clone().addScaledVector(dir, 0.44);
        }
        const right = omit !== 'placement' && i >= 145 && i < release ? point : null;
        const move =
            i < 56 || (i >= 125 && i < 175)
                ? new Vector3(1.85, 0, 0)
                : i < 96
                  ? new Vector3()
                  : new Vector3(0, 0, 1.85);
        const snap = m.step({ move, turn, kick: omit !== 'kick' && i === release ? 'right' : null, aim: { right } });
        const opponent = m.opponent;
        if (i >= release) {
            clearance = Math.max(
                clearance,
                Math.min(opponent.footPosition('left').y, opponent.footPosition('right').y),
            );
            if (!scored && snap.ippons) {
                const torso = opponent.bodies[1];
                const face = new Vector3(1, 0, 0).applyQuaternion(torso.rotation());
                assert.ok(face.y > 0.64 && torso.translation().y < 0.3, 'land on the back');
                assert.ok(i - release < HZ && m.player.upright(), 'controlled landing in the same action');
                scored = true;
            }
        }
        if (m.opponent.falls && !m.gripped) released = true;
    }
    assert.equal(m.snapshot().ippons, clean ? 1 : 0, `landing: ${omit} at ${release}`);
    if (clean) {
        assert.ok(clearance > 0.6, 'both feet should leave the mat');
        assert.equal(m.opponent.falls, 1);
        assert.equal(m.player.falls, 0);
        assert.ok(released, 'release grip after the fall');
        m.reset();
        assert.equal(m.snapshot().ippons, 0);
    }
}
console.log('pivot, sweep and release ok');
// Neither rapidly dragging the ground target nor targeting both feet
// grants an upward kick.
for (const both of [false, true]) {
    const { m, maxLift } = run(6, (t, match) => ({
        ...idle,
        move: new Vector3(match.gripped ? 0.3 : 1.6, 0, 0),
        aim: {
            left: both ? match.player.root.clone().setY(0.55) : null,
            right: match.player.root
                .clone()
                .add(new Vector3(Math.sin(t * 14) * 0.8, 0.35 + 0.25 * Math.cos(t * 11), 0)),
        },
    }));
    assert.equal(maxLift, 0);
    assert.equal(m.opponent.falls, 0, 'shaking should not throw a defending opponent');
}
console.log('shake spam ok');
// Defence from the same verbs: step away from the threat, or counter-swing.
{
    const still = run(30, () => idle);
    const stepped = run(30, (t, match) => {
        const threat = Math.max(match.opponent.lift.left, match.opponent.lift.right) > 0.5;
        const away = new Vector3().copy(match.player.root).sub(match.opponent.root).setY(0).normalize();
        return { ...idle, move: threat ? away.multiplyScalar(1.6) : new Vector3() };
    });
    assert.ok(stepped.m.player.falls <= still.m.player.falls, 'stepping away should not hurt');
    console.log('defensive step ok');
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
