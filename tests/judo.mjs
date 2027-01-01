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
// Low targets stay planted and a press launches one kick.
for (const side of ['left', 'right']) {
    const m = new JudoMatch({ opponentMode: 'still' });
    const p = m.player;
    const point = p.root.clone().add(new Vector3(0.27, 0, side === 'left' ? -0.15 : 0.15));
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

// Raising the target extends the leg before any kick. Kicking must
// start at the actual elevated foot, not pull it down to the mat first.
for (const side of ['left', 'right']) {
    const m = new JudoMatch({ opponentMode: 'still' });
    const p = m.player;
    const point = p.root.clone().add(new Vector3(0.81, 0.65, side === 'left' ? -0.14 : 0.14));
    for (let i = 0; i < 42; i++) m.step({ ...idle, aim: { [side]: point } });
    const foot = p.footPosition(side);
    assert.ok(foot.y > 0.5 && foot.x - p.root.x > 0.62, 'manual placement reaches beyond a grounded step');
    assert.equal(p.lift[side], 0);
    let highest = 0;
    for (let i = 0; i < 35; i++) {
        m.step({ ...idle, kick: i === 0 ? side : null });
        const y = p.footPosition(side).y;
        if (i < 8) assert.ok(y >= foot.y - 0.05, 'no dip before the upswing');
        highest = Math.max(highest, y);
    }
    assert.ok(highest > foot.y + 0.28);
    for (let i = 0; i < 70; i++) m.step(idle);
    assert.ok(p.footPosition(side).y < 0.18);
}
console.log('raised placement and immediate upswing ok');
// Reap the same ankle from the inside and outside without turning.
// Compare continued pressure, a miss, a held placement, and a low kick.
for (const offset of [-0.14, 0.17]) {
    for (const action of ['drag', 'kick', 'hold', 'miss', 'noDrive']) {
        const m = new JudoMatch();
        let target, stroke;
        let nearest = Infinity;
        let highest = 0;
        for (let i = 0; i < 300; i++) {
            if (i === 130) {
                const forward = m.opponent.root.clone().sub(m.player.root).normalize();
                const across = new Vector3(-forward.z, 0, forward.x);
                target = new Vector3()
                    .copy(m.opponent.footPosition('left'))
                    .setY(0)
                    .addScaledVector(forward, action === 'miss' ? -0.6 : 0.12)
                    .addScaledVector(across, offset);
                target.sub(m.player.root).clampLength(0, 0.48).add(m.player.root);
                stroke = forward.multiplyScalar(-0.49).addScaledVector(across, -Math.sign(offset) * 0.45);
            }
            const t = i - 153;
            const drag = action === 'hold' ? 0 : Math.max(0, Math.min(1, t / 18));
            const right =
                i >= 130 && !(action === 'kick' && t >= 0) ? target.clone().addScaledVector(stroke, drag) : null;
            m.step({
                ...idle,
                move: new Vector3(i >= 130 && action === 'noDrive' ? 0 : 1.85, 0, 0),
                aim: { right },
                kick: action === 'kick' && t === 0 ? 'right' : null,
            });
            if (t >= -4 && t < 18) {
                const foot = m.player.bodies[5].collider(0);
                const contact = foot.contactCollider(m.opponent.bodies[8].collider(0), 0.2);
                if (contact) nearest = Math.min(nearest, contact.distance);
                highest = Math.max(highest, m.player.footPosition('right').y);
            }
        }
        const success = action === 'drag' || action === 'kick';
        assert.equal(m.opponent.falls, success ? 1 : 0, `reap ${offset} ${action}`);
        if (success) {
            assert.ok(nearest < 0.018 && highest < 0.32, 'the foot must sweep low through contact');
            assert.ok(!m.player.falls && m.player.upright(), 'recover the attacking leg after the sweep');
        }
        if (action === 'miss') assert.ok(nearest > 0.018);
    }
}
console.log('inside and outside reaps ok');
// Hold a single mat coordinate during the pivot. Repeat the same entry
// without each component to distinguish a sweep from an automatic throw.
for (const [omit, release] of [
    ['turn', 171],
    ['placement', 171],
    ['kick', 171],
    ['early', 166],
    [null, 169],
    [null, 171],
    [null, 172],
    ['late', 175],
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
// Same white entry and release at tick 171. Blue can brace, draw the
// jacket backwards, or catch the support foot and answer nine ticks later.
for (const response of ['brace', 'pull', 'hook', 'push']) {
    const m = new JudoMatch();
    let point, plant;
    let whiteAir = 0,
        blueAir = 0;
    for (let i = 0; i < 350; i++) {
        if (i === 145)
            point = m.player.root.clone().addScaledVector(m.opponent.root.clone().sub(m.player.root).normalize(), 0.44);
        if (i === 159) plant = new Vector3().copy(m.player.footPosition('left')).setY(0);
        const white = {
            move:
                i < 56 || (i >= 125 && i < 175)
                    ? new Vector3(1.85, 0, 0)
                    : i < 96
                      ? new Vector3()
                      : new Vector3(0, 0, 1.85),
            turn: i >= 125 && i < 286,
            aim: { right: i >= 145 && i < 171 ? point : null },
            kick: i === 171 ? 'right' : null,
        };
        const blue =
            i < 159
                ? undefined
                : {
                      move: new Vector3(response === 'pull' ? 1.85 : response === 'push' ? -1.85 : 0, 0, 0),
                      aim: { left: response === 'hook' && i < 180 ? plant : null },
                      kick: response === 'hook' && i === 180 ? 'left' : null,
                  };
        m.step(white, blue);
        if (i >= 171) {
            const clearance = (f) => Math.min(f.footPosition('left').y, f.footPosition('right').y);
            whiteAir = Math.max(whiteAir, clearance(m.player));
            blueAir = Math.max(blueAir, clearance(m.opponent));
        }
    }
    const snap = m.snapshot();
    console.log('response', response, snap.player.falls, snap.opponent.falls, whiteAir.toFixed(2), blueAir.toFixed(2));
    if (response === 'push') {
        assert.ok(
            blueAir > 0.6 && snap.opponent.falls === 1,
            'moving into the hip should still allow a powerful throw',
        );
    } else {
        assert.equal(snap.opponent.falls, 0);
        assert.equal(snap.ippons, 0);
        assert.equal(snap.player.falls, response === 'brace' ? 0 : 1);
        if (response === 'hook') assert.ok(whiteAir > 0.3, 'the later foot sweep should unseat the first attacker');
    }
}
// Reverse the roles with two explicit command streams. The blue seat
// must be able to finish a throw and must own the point independently.
{
    const m = new JudoMatch();
    let target;
    for (let i = 0; i < 355; i++) {
        const dir = m.opponent.root.clone().sub(m.player.root).normalize();
        if (i === 145) target = m.opponent.root.clone().addScaledVector(dir, -0.44);
        const white = { ...idle, move: dir.clone().multiplyScalar(i < 50 ? 1.57 : i < 125 ? 0.55 : -1.3) };
        const blue = {
            move:
                i < 56 || (i >= 125 && i < 175)
                    ? new Vector3(-1.85, 0, 0)
                    : i < 96
                      ? new Vector3()
                      : new Vector3(0, 0, -1.85),
            turn: i >= 125 && i < 286,
            aim: { right: i >= 145 && i < 171 ? target : null },
            kick: i === 171 ? 'right' : null,
        };
        m.step(white, blue);
    }
    assert.equal(m.snapshot().ippons, 0);
    assert.equal(m.snapshot().opponentIppons, 1);
    assert.equal(m.player.falls, 1);
    assert.equal(m.opponent.falls, 0);
    m.reset();
    assert.equal(m.snapshot().opponentIppons, 0);
}
// The same response must work in the playable practice match, not
// just when a test supplies blue's input. Read the turn before attacking.
for (const hook of [false, true]) {
    const m = new JudoMatch();
    let read, plant, blueRelease;
    for (let i = 0; i < 900; i++) {
        const blue = m.opponent;
        if (read === undefined && blue.turnProgress > 0.45) {
            read = i;
            plant = new Vector3().copy(blue.footPosition(blue.plantSide)).setY(0);
        }
        const react = read !== undefined && i >= read + 12;
        m.step({
            move: new Vector3(react ? 0 : 1.85, 0, 0),
            aim: { left: react && hook && i < read + 34 ? plant : null },
            kick: react && hook && i === read + 34 ? 'left' : null,
        });
        if (blue.throwing) blueRelease ??= i;
        if (read !== undefined && i > read + 235) break;
    }
    assert.ok(blueRelease > read && blueRelease < read + 34, 'AI must commit before our counter');
    assert.equal(m.player.falls, 0);
    assert.equal(m.opponent.falls, hook ? 1 : 0);
}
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
// Both judoka used to stop accepting input at the mat edge. Their hips
// settled below 0.87 m, and the automatic grip reattached during the rise.
{
    const m = new JudoMatch();
    const { player, opponent } = m;
    const push = { ...idle, move: new Vector3(1.85, 0, 0) };
    let bothFell = false;
    for (let i = 0; i < 996; i++) {
        m.step(push);
        bothFell ||= player.recovering && opponent.recovering;
        if (player.recovering || opponent.recovering) assert.ok(!m.gripped, 'do not grip during get-up');
    }
    assert.ok(bothFell && player.falls === 1 && opponent.falls === 1);
    assert.ok(m.player === player && m.opponent === opponent, 'recover without resetting the match');
    assert.ok(!player.recovering && !opponent.recovering && m.gripped, 'both regain control and grip');
    const start = player.root.z;
    for (let i = 0; i < 60; i++) m.step({ ...idle, move: new Vector3(0, 0, -1.85) });
    assert.ok(player.root.z < start - 0.15, 'step away after rising');
    for (let i = 0; i < 25; i++) m.step({ ...idle, move: new Vector3(0, 0, -1.85), kick: i === 0 ? 'right' : null });
    assert.ok(player.footPosition('right').y > 0.45, 'kick after rising');
    console.log('double fall, regrip, walk and kick ok');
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
