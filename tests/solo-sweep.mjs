import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three';
import { HZ, READY, JudoAthlete } from '../src/judo/simulation/world.js';

await READY;
// Only one ragdoll and the mat. The point supplies the initial heading,
// with no grip, opponent, wall or external support in the world.
for (const side of ['left', 'right']) {
    const world = new RAPIER.World(new Vector3(0, -9.81, 0));
    world.timestep = 1 / HZ;
    const floor = world.createCollider(
        RAPIER.ColliderDesc.cuboid(8, 0.05, 8).setTranslation(0, -0.05, 0).setFriction(0.2).setCollisionGroups(0x20005),
    );
    const athlete = new JudoAthlete({ world, floor, startX: -0.85, groups: () => 0x10006 });
    const [pelvis, chest] = athlete.bodies;
    const thigh = athlete.bodies[side === 'left' ? 6 : 3];
    const support = athlete.bodies[side === 'left' ? 5 : 8];
    const kneeAngle = (index) => {
        const axis = (i) => new Vector3(0, 1, 0).applyQuaternion(athlete.bodies[i].rotation());
        return 180 - (axis(index).angleTo(axis(index + 1)) * 180) / Math.PI;
    };
    const face = new Vector3(0.85, 0, 0);
    let best = 0,
        continuous = 0,
        peakRear = -1,
        maxSole = 0;
    for (let t = -115; t < 210; t++) {
        const command = athlete.motionCommand({
            move: new Vector3(),
            turn: t >= -65 && t < 80,
            kick: t === 0 ? side : null,
        });
        const state = athlete.prepare({ ...command, face });
        world.step();
        athlete.finish(state);
        if (t < 0 || t >= 55) continue;
        const forward = new Vector3(1, 0, 0).applyQuaternion(pelvis.rotation()).setY(0).normalize();
        const downThigh = new Vector3(0, 1, 0).applyQuaternion(thigh.rotation());
        const knee = new Vector3().copy(thigh.translation()).addScaledVector(downThigh, 0.235);
        const rear = -0.47 * downThigh.dot(forward);
        const fold = new Vector3(0, 1, 0).applyQuaternion(chest.rotation()).dot(forward);
        let impulse = 0;
        world.contactPair(support.collider(0), floor, (m) => {
            for (let i = 0; i < m.numContacts(); i++) impulse += m.contactImpulse(i);
        });
        if (t === 48) {
            const planted = kneeAngle(side === 'left' ? 3 : 6);
            const attacking = kneeAngle(side === 'left' ? 6 : 3);
            const elevation = knee.y - pelvis.translation().y;
            console.log('knee angles and height over pelvis', side, planted, attacking, elevation);
            assert.ok(impulse > 0 && planted > 135 && pelvis.translation().y > 0.89, 'stand tall on a loaded leg');
            assert.ok(attacking > 65 && attacking < 110 && elevation > 0.16, 'lift the thigh with the knee folded');
        }
        const sweeping =
            rear > 0.32 && knee.y > pelvis.translation().y - 0.18 && fold > 0.6 && athlete.footPosition(side).y > 0.5;
        continuous = sweeping && impulse > 0 ? continuous + 1 : 0;
        best = Math.max(best, continuous);
        peakRear = Math.max(peakRear, rear);
        maxSole = Math.max(maxSole, support.translation().y);
    }
    console.log('solo', side, 'rear reach', peakRear, 'support foot peak', maxSole, 'loaded sweep ticks', best);
    assert.ok(best >= 6, 'sweep behind the hip and lean while the opposite foot carries load');
    assert.ok(maxSole < 0.13, 'the support leg must not launch the athlete');
    assert.equal(athlete.falls, 0);
    assert.ok(athlete.upright() && athlete.hipHeight() > 0.75);
    assert.ok(athlete.footPosition(side).y < 0.16);
    world.free();
}
