// BLOOM Judo verification: real taekwondo active ragdoll, grip
// springs, stepping, pivoting and foot aim. No scripted falls anywhere below;
// every outcome is read back from the physics state.
import assert from 'node:assert/strict';
import { placementAt, updateEntry, liftEntry } from '../src/judo/simulation/foot-aim.js';
import { RigPose } from '../src/rig.js';
import { Vector3, Quaternion } from 'three';
import { JudoMatch, READY, HZ, TUNING } from '../src/judo/simulation/world.js';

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
function clinch(forwardTicks = 56) {
    const m = new JudoMatch();
    for (let i = 0; i < HZ; i++) m.step({ ...idle, move: new Vector3(i < forwardTicks ? 1.85 : 0, 0, 0) });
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

// Compare the same clinch with and without a drag. A stationary player
// can steer the cloth with their hands without issuing a walking command.
function dragCloth(pull) {
    const m = clinch();
    for (let i = 0; i < 0.3 * HZ; i++) m.step({ ...idle, pull });
    assert.ok(m.snapshot().playerGrip);
    return {
        hands: new Vector3()
            .copy(m.player.handPosition('left'))
            .lerp(m.player.handPosition('right'), 0.5)
            .sub(m.player.root),
        chest: new Vector3().copy(m.opponent.bodies[1].translation()),
    };
}
const neutral = dragCloth();
for (const direction of [new Vector3(1, 0, 0), new Vector3(-1, 0, 0), new Vector3(0, 0, 1), new Vector3(0, 0, -1)]) {
    const { hands, chest } = dragCloth(direction);
    assert.ok(hands.sub(neutral.hands).dot(direction) > 0.15, 'hands move relative to the pelvis');
    assert.ok(chest.sub(neutral.chest).dot(direction) > 0.05, 'cloth moves the opponent in the drag direction');
}
{
    const free = new JudoMatch();
    const drag = new JudoMatch();
    for (let i = 0; i < 0.2 * HZ; i++) {
        free.step(idle);
        assert.ok(!drag.step({ ...idle, pull: new Vector3(-1, 0, 0) }).gripped);
    }
    assert.deepEqual(drag.opponent.bodies[1].translation(), free.opponent.bodies[1].translation());
}
console.log('directional cloth control and ungripped drag ok');

{
    const m = clinch(57);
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
        assert.equal(m.snapshot().ippons, 0, 'mere ankle contact cannot award a point');
        if (action === 'miss') assert.ok(nearest > 0.018);
        if (action === 'drag') {
            assert.ok(nearest < 0.008 && highest < 0.2, 'a low drag can catch an actual ankle');
            assert.equal(m.opponent.falls, 0, 'brushing the leg must not trip a balanced opponent automatically');
        }
        if (action === 'kick') assert.ok(highest > 0.4, 'a click must not be replaced with an automatic low arc');
    }
}
console.log('low contact and free kick ok');

// Approaching the ankle from either side still allows a physical sweep.
// Drag from inside before lifting or catch from outside as the foot rises.
// Keep the same drag and footwork in the no-kick control.
for (const inside of [true, false])
    for (const lift of [false, true]) {
        const m = new JudoMatch();
        const placeAt = 130;
        const kickAt = inside ? 175 : 165;
        let point, stroke;
        let touch = 0,
            footImpulse = 0;
        for (let i = 0; i < 365; i++) {
            if (i === placeAt) {
                const axis = m.opponent.root.clone().sub(m.player.root).normalize();
                const across = new Vector3(-axis.z, 0, axis.x);
                point = new Vector3()
                    .copy(m.opponent.footPosition('left'))
                    .setY(0)
                    .addScaledVector(axis, 0.1)
                    .addScaledVector(across, inside ? -0.1 : 0.1);
                point.sub(m.player.root).clampLength(0, 0.48).add(m.player.root);
                stroke = axis.multiplyScalar(-0.48).addScaledVector(across, inside ? 0.45 : -0.45);
            }
            const t = i - kickAt;
            const move =
                t < (inside ? 0 : 32)
                    ? new Vector3(1.85, 0, 0)
                    : new Vector3(-1, 0, 1).normalize().multiplyScalar(1.85);
            const drag = inside ? (t + 15) / 15 : t / 10;
            const right =
                i < placeAt || (lift && t >= 0)
                    ? null
                    : point.clone().addScaledVector(stroke, Math.min(1, Math.max(0, drag)));
            const snap = m.step({ move, aim: { right }, kick: lift && t === 0 ? 'right' : null });
            if (t >= -6 && t <= 22) {
                if (m.player.bodies[5].collider(0).contactCollider(m.opponent.bodies[8].collider(0), 0.008)) touch++;
                footImpulse += snap.footImpulse;
            }
        }
        assert.ok(touch && footImpulse > 0);
        assert.equal(m.opponent.falls, Number(lift));
        if (lift) assert.equal(m.player.falls, 0);
    }
// Replay the same approach with and without the kick. Measure the actual
// wrist motion relative to the pelvis and the load on the two cloth joints.
function drawTest(press, approach) {
    const m = new JudoMatch();
    const p = m.player,
        o = m.opponent;
    const hands = () => new Vector3().copy(p.handPosition('left')).lerp(p.handPosition('right'), 0.5).sub(p.root);
    let point,
        axis,
        start,
        draw = 0,
        load = 0,
        speed = 0;
    for (let i = 0; i < 172; i++) {
        const dir = o.root.clone().sub(p.root).normalize();
        if (i === 82)
            point = p.root
                .clone()
                .addScaledVector(dir, 0.4)
                .addScaledVector(new Vector3(-dir.z, 0, dir.x), 0.14);
        if (i === 112) {
            assert.equal(m.snapshot().gripCount, 4);
            axis = dir.clone();
            start = hands();
        }
        const snap = m.step(
            {
                move: new Vector3(i < 55 ? 1.85 : 0, 0, 0),
                aim: { right: i >= 82 && i < 112 ? point : null },
                kick: press && i === 112 ? 'right' : null,
            },
            {
                move: i < 55 ? new Vector3(-1.85, 0, 0) : i < 97 ? new Vector3() : dir.multiplyScalar(-approach * 1.85),
                aim: {},
            },
        );
        if (i < 112) continue;
        draw = Math.max(draw, start.clone().sub(hands()).dot(axis));
        load = Math.max(load, ...snap.tensions.slice(0, 2));
        speed = Math.max(speed, -o.speedAlong(axis));
    }
    return { draw, load, speed, falls: o.falls };
}
const walkIn = drawTest(false, 1);
const pulled = drawTest(true, 1);
const retreat = drawTest(true, -1);
assert.ok(pulled.draw > walkIn.draw + 0.05 && pulled.load > walkIn.load);
assert.ok(pulled.speed > walkIn.speed && retreat.speed < pulled.speed);
assert.equal(retreat.falls, 0);
console.log('kick draw', walkIn, pulled, retreat);

// A mid-air leg extension and pivot can redistribute momentum but cannot
// launch either body. Initial conditions are set before the first tick.
for (const turn of [false, true]) {
    const m = new JudoMatch();
    for (const [athlete, dx] of [
        [m.player, -1],
        [m.opponent, 1],
    ]) {
        for (const b of athlete.bodies) {
            const pos = b.translation();
            pos.x += dx;
            pos.y += 2;
            b.setTranslation(pos, true);
        }
    }
    for (let i = 0; i < 30; i++) {
        const snap = m.step({ ...idle, move: new Vector3(0, 0, 1.85), turn, kick: i === 0 ? 'right' : null }, idle);
        assert.equal(snap.contactImpulse, 0);
        assert.equal(snap.gripCount, 0);
        assert.deepEqual(snap.support, [0, 0]);
    }
    for (const athlete of [m.player, m.opponent]) {
        assert.ok(athlete.momentum().length() < 0.001);
        const mass = athlete.bodies.reduce((t, b) => t + b.mass(), 0);
        const vy = athlete.bodies.reduce((t, b) => t + b.linvel().y * b.mass(), 0) / mass;
        assert.ok(Math.abs(vy + (9.81 * 30) / HZ) < 0.001, 'only gravity may change free-fall momentum');
    }
}

// Compare the same approach and aim. A change of timing changes the
// physical contacts. Track the individual hands and measured back landing.
// Compare equal defender input, then repeat the scoring attempt with
// the AI in control throughout. The latter lands with a smaller impact.
for (const [kickAt, ai] of [
    [135, false],
    [140, false],
    [143, false],
    [150, false],
    [140, true],
]) {
    const m = new JudoMatch();
    let placement,
        maxImpact = 0,
        air = 0,
        scoreTick = null;
    let previous = [false, false, false, false];
    const releaseTicks = new Set();
    for (let i = 0; i < 386; i++) {
        // Mat coordinate sampled by the 1280x800 browser test at (688, 531).
        if (i === 110) placement = placementAt(m, new Vector3(0.30969039114470276, 0, -0.08966909251280608), 'left');
        const aiming = i >= 110 && i < kickAt;
        if (aiming) updateEntry(m, placement);
        const white = {
            move: new Vector3(i < 136 ? 1.85 : 0, 0, 0),
            turn: i >= 110 && i < 165,
            aim: { left: aiming ? placement.point : null },
            entry: aiming ? placement.entry : i === kickAt ? liftEntry(m, placement.entry) : null,
            kick: i === kickAt ? 'left' : null,
        };
        const blue =
            !ai && i >= 190 ? { move: new Vector3(-1, 0, -1).normalize().multiplyScalar(1.85), aim: {} } : undefined;
        const snap = m.step(white, blue);
        assert.ok(snap.tensions.every(Number.isFinite));
        assert.equal(snap.gripCount, snap.grips.filter(Boolean).length);
        for (const [hand, held] of snap.grips.entries()) {
            if (previous[hand] && !held) releaseTicks.add(i);
            if (!held) assert.equal(snap.tensions[hand], 0);
        }
        previous = snap.grips;
        if (i < kickAt) continue;
        const o = m.opponent;
        air = Math.max(air, Math.min(o.footPosition('left').y, o.footPosition('right').y));
        maxImpact = Math.max(maxImpact, snap.impact[1]);
        if (snap.ippons && scoreTick === null) {
            assert.ok(snap.impact[1] > 0 && m.player.upright());
            assert.ok(new Vector3(1, 0, 0).applyQuaternion(o.bodies[1].rotation()).y > 0.6);
            scoreTick = i;
        }
    }
    assert.ok(releaseTicks.size >= 3, 'hands let go individually under load');
    assert.equal(m.player.falls, 0);
    if (kickAt === 135) {
        assert.ok(air > 0.35 && maxImpact === 0);
        assert.equal(m.opponent.falls, 1);
        assert.equal(m.snapshot().ippons, 0);
    } else if (ai || kickAt === 143) {
        assert.ok(air > 0.35 && maxImpact > 0 && maxImpact < TUNING.ipponImpulse);
        assert.equal(m.opponent.falls, 1);
        assert.equal(m.snapshot().ippons, 0);
    } else if (kickAt === 140) {
        assert.ok(air > 0.16 && maxImpact > TUNING.ipponImpulse);
        assert.equal(m.opponent.falls, 1);
        assert.equal(m.snapshot().ippons, 1);
    } else {
        assert.ok(air < 0.16 && maxImpact === 0);
        assert.equal(m.opponent.falls + m.snapshot().ippons, 0);
    }
    console.log('timing, max torso impulse, score tick', kickAt, ai ? 'AI' : 'step', maxImpact.toFixed(2), scoreTick);
}
// Same white entry and release at tick 180. Blue can brace, draw the
// jacket backwards, or catch the support foot and answer 35 ticks later.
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
            aim: { right: i >= 145 && i < 180 ? point : null },
            kick: i === 180 ? 'right' : null,
        };
        const blue =
            i < (response === 'push' ? 120 : 125)
                ? undefined
                : {
                      move: new Vector3(response === 'pull' ? 1.85 : response === 'push' ? -1.85 : 0, 0, 0),
                      aim: { left: response === 'hook' && i < 215 ? plant : null },
                      kick: response === 'hook' && i === 215 ? 'left' : null,
                  };
        m.step(white, blue);
        if (i >= 180) {
            const clearance = (f) => Math.min(f.footPosition('left').y, f.footPosition('right').y);
            whiteAir = Math.max(whiteAir, clearance(m.player));
            blueAir = Math.max(blueAir, clearance(m.opponent));
        }
    }
    const snap = m.snapshot();
    console.log('response', response, snap.player.falls, snap.opponent.falls, whiteAir.toFixed(2), blueAir.toFixed(2));
    assert.equal(snap.ippons + snap.opponentIppons, 0, 'no clean back impact in this exchange');
    if (response === 'brace') assert.equal(snap.player.falls + snap.opponent.falls, 0);
    if (response === 'pull') assert.equal(snap.player.falls, 1, 'a withdrawing step can topple the initiator');
    if (response === 'hook') assert.ok(snap.player.falls && whiteAir > 0.3, 'the later sweep can lift the attacker');
    if (response === 'push') assert.ok(blueAir > 0.25, 'stepping into the lift exposes the feet');
}
// Test fixture: put a complete articulated rig just above the mat. No
// collision, force reading or score is injected into the match.
function dropOnBack(athlete, x, speed) {
    const pose = RigPose.fromChannels([0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 1, 0.5, (ankle, sign) =>
        ankle.set(0.26, 0.13, sign * 0.16),
    );
    const spin = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
    for (const [i, b] of athlete.bodies.entries()) {
        const position = pose[i].center
            .clone()
            .sub(pose[1].center)
            .applyQuaternion(spin)
            .add(new Vector3(x, 0.19, 0));
        b.setTranslation(position, true);
        b.setRotation(spin.clone().multiply(pose[i].rotation), true);
        b.setLinvel(new Vector3(0, -speed, 0), true);
        b.setAngvel(new Vector3(), true);
    }
}
for (const seat of [0, 1])
    for (const speed of [0.4, 7]) {
        const m = clinch();
        const athlete = seat === 0 ? m.player : m.opponent;
        dropOnBack(athlete, seat === 0 ? -1.6 : 1.6, speed);
        let impact = 0;
        for (let i = 0; i < 12; i++) impact += m.step(idle, idle).impact[seat];
        const snap = m.snapshot();
        console.log('back drop', seat, speed, impact, snap.ippons, snap.opponentIppons);
        const hard = speed > 1;
        assert.ok(impact > 0);
        assert.equal(snap.landingImpulse[seat] >= TUNING.ipponImpulse, hard);
        assert.equal(snap.ippons, hard ? seat : 0);
        assert.equal(snap.opponentIppons, hard ? 1 - seat : 0);
        m.reset();
        assert.equal(m.snapshot().ippons + m.snapshot().opponentIppons, 0);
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
    assert.equal(m.snapshot().ippons, 0, 'changing a target alone must not score');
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
// A double fall must recover both seats without reattaching during the rise.
{
    const m = new JudoMatch();
    const { player, opponent } = m;
    dropOnBack(player, -1.5, 2);
    dropOnBack(opponent, 1.5, 2);
    let bothFell = false;
    for (let i = 0; i < 996; i++) {
        m.step(idle, idle);
        bothFell ||= player.recovering && opponent.recovering;
        if (player.recovering || opponent.recovering) assert.ok(!m.gripped, 'do not grip during get-up');
    }
    assert.ok(bothFell && player.falls === 1 && opponent.falls === 1);
    assert.ok(m.player === player && m.opponent === opponent, 'recover without resetting the match');
    assert.ok(!player.recovering && !opponent.recovering, 'both regain control');
    for (let i = 0; i < 200 && !m.gripped; i++) {
        const move = opponent.root.clone().sub(player.root).normalize().multiplyScalar(1.85);
        m.step({ ...idle, move }, { ...idle, move: move.clone().negate() });
    }
    assert.ok(m.gripped, 'can grab again after the get-up');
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
await import('./grip-depth.mjs');
console.log('judo tests passed');
await import('./foot-entry.mjs');
await import('./solo-sweep.mjs');
await import('./judo-hook.mjs');
await import('./judo-lesson.mjs');
