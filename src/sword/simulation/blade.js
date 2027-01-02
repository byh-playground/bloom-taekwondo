import { HZ } from '../../shared/physics/athlete.js';
import { Stroke } from './stroke.js';
import { EdgeSweep } from './contact.js';
import { BladeGeometry } from './geometry.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 as V, Quaternion } from 'three';
export const LENGTH = BladeGeometry.length,
    GUARD = BladeGeometry.guard,
    BLADE_CENTER = BladeGeometry.center;
export const clip = (n, l, h) => Math.min(h, Math.max(n, l));
const point = (b) => new V().copy(b.translation());
export const duration = Math.round(0.48 * HZ);
const up = new V(0, 1, 0);
const X = new V(1, 0, 0);
export class Blade {
    offset = new V(0.39, -0.08, 0);

    attack = null;
    pose = new V();
    stun = 0;
    constructor(world, owner, foe, sign) {
        this.owner = owner;
        this.foe = foe;
        this.sign = sign;
        this.side = sign === 1 ? 'right' : 'left';
        this.lane = sign;
        this.pose.x = sign * Stroke.guardSpan;
        this.reach = 0.9;
        this.height = 0;
        this.command = this.vector(0.1, 0.95, 0.32 * sign);
        const h = this.hand;
        const q = new Quaternion().setFromUnitVectors(X, this.desired());
        this.body = world.createRigidBody(
            RAPIER.RigidBodyDesc.dynamic()
                .setTranslation(h.x, h.y, h.z)
                .setRotation(q)
                .setCcdEnabled(true)
                .setGravityScale(0)
                .setAngularDamping(1),
        );
        const shape = RAPIER.ColliderDesc.capsule((LENGTH - GUARD) / 2 - 0.047, 0.047)
            .setTranslation((LENGTH + GUARD) / 2, 0, 0)
            .setRotation(new Quaternion().setFromAxisAngle(new V(0, 0, 1), Math.PI / 2))
            .setCollisionGroups(0x80008)
            .setMass(0.36)
            .setRestitution(0.48)
            .setFriction(0.28);
        this.collider = world.createCollider(shape, this.body);
        this.grip = world.createImpulseJoint(
            RAPIER.JointData.spherical(new V(), new V()),
            owner.bodies[sign === 1 ? 11 : 14],
            this.body,
            true,
        );
    }
    capture() {
        return {
            side: this.side,
            lane: this.lane,
            pose: this.pose,
            reach: this.reach,
            height: this.height,
            command: this.command,
            cursor: this.cursor,
            rayX: this.rayX,
            rayY: this.rayY,
            guardSpeed: this.guardSpeed,
            offset: this.offset,
            attack: this.attack,
            stun: this.stun,
            grip: this.grip?.handle,
        };
    }
    restore(world, state) {
        this.body = world.getRigidBody(this.body.handle);
        this.collider = world.getCollider(this.collider.handle);
        this.grip = state.grip == null ? null : world.getImpulseJoint(state.grip);
        ({
            side: this.side,
            lane: this.lane,
            pose: this.pose,
            reach: this.reach,
            height: this.height,
            command: this.command,
            cursor: this.cursor,
            rayX: this.rayX,
            rayY: this.rayY,
            guardSpeed: this.guardSpeed,
            offset: this.offset,
            attack: this.attack,
            stun: this.stun,
        } = state);
        if (this.attack) {
            Object.setPrototypeOf(this.attack.sweep, EdgeSweep.prototype);
            if (this.attack.stroke) Object.setPrototypeOf(this.attack.stroke, Stroke.prototype);
        }
    }
    loseArm(world, arm) {
        this.attack = null;
        this.stun = Math.round(0.18 * HZ);
        if (this.side !== arm) return;
        world.removeImpulseJoint(this.grip, true);
        this.side = arm === 'right' ? 'left' : 'right';
        const hand = this.owner.bodies[this.side === 'right' ? 11 : 14];
        this.body.setTranslation(hand.translation(), true);
        this.body.setLinvel(hand.linvel(), true);
        this.body.setAngvel(new V(), true);
        this.grip = world.createImpulseJoint(RAPIER.JointData.spherical(new V(), new V()), hand, this.body, true);
        this.stun = Math.round(0.42 * HZ);
    }
    direction() {
        return X.clone().applyQuaternion(this.body.rotation());
    }

    edgePosition() {
        const edge = point(this.body).addScaledVector(this.direction(), BLADE_CENTER).sub(point(this.owner.bodies[1]));
        return { x: edge.dot(this.lateral), y: edge.y };
    }
    // Both fighters share the same lateral axis on screen.
    get forward() {
        return this.foe.root.clone().sub(this.owner.root).setY(0).normalize();
    }
    get lateral() {
        return this.forward.cross(up).multiplyScalar(this.sign);
    }
    vector(x, y, z) {
        return this.forward.multiplyScalar(x).addScaledVector(this.lateral, z).setY(y);
    }
    desired() {
        return this.command.clone().normalize();
    }
    motor() {
        if (this.stun) {
            this.stun--;
            this.command = this.direction();
            const spin = new V().copy(this.body.angvel()).clampLength(0, 10);
            this.body.setAngvel(spin.multiplyScalar(0.86), true);
            return;
        }
        const q = new Quaternion().setFromUnitVectors(this.direction(), this.desired());
        const stroke = this.attack?.stroke;
        const limit = stroke?.phase === 'swing' ? stroke.speed : this.attack ? 16 : 14;
        const speed = new V(q.x, q.y, q.z)
            .normalize()
            .multiplyScalar(Math.min(limit, 2 * Math.acos(clip(q.w, -1, 1)) * 48));
        const omega = new V().copy(this.body.angvel());
        this.guardSpeed = omega.length();
        this.body.setAngvel(
            omega.add(
                speed
                    .sub(omega)
                    .clampLength(
                        0,
                        stroke ? (stroke.phase === 'draw' ? 22 : 8) : this.attack ? 6 : this.cursor ? 12 : 3,
                    ),
            ),
            true,
        );
    }
    deflect() {
        this.stun = Math.round(0.46 * HZ);

        this.attack = null;
        this.command = this.direction();
    }
    snapshot() {
        const hand = point(this.body);
        return {
            hand,
            tip: hand.clone().addScaledVector(this.direction(), LENGTH),
            ratio: BLADE_CENTER / LENGTH,
            target: this.attack?.stroke && !this.attack.stroke.active ? undefined : this.attack?.target,
            pose: this.pose.clone(),
            mark: Stroke.mark(this.pose),
            outside: this.attack?.stroke?.outside ?? this.extended,
            cutting: !!this.attack?.stroke?.active && !this.attack.hit,
            phase: this.attack?.stroke?.phase,
            kind: this.attack?.stroke?.kind,
            lane: this.lane,
            side: this.side,
            stun: this.stun,
        };
    }

    get pivot() {
        return point(this.owner.bodies[1]).add(this.vector(0.05, 0.08, 0));
    }
    get hand() {
        return new V().copy(this.owner.handPosition(this.side));
    }
    place(p) {
        if (this.attack) return;
        const delta = new V().copy(p).sub(this.pivot);
        const side = delta.dot(this.lateral);
        this.lane = delta.y > Math.abs(side) * 1.15 ? 0 : side < 0 ? -1 : 1;
        this.reach = clip(Math.abs(side), 0.35, 1.25);
        this.height = clip(delta.y, -0.42, 0.95);
    }
    get extended() {
        return !!this.cursor && Stroke.outside(this.cursor);
    }
    strike(p, kind) {
        if (this.stun || this.attack || !this.owner.upright()) return;
        // The click belongs to the current pointer sample, even between physics ticks.
        // Rejected clicks never allocate a stroke or enter recovery.
        if (kind && !this.extended) return;
        const target = new V().copy(p);
        const d = target.clone().sub(this.pivot);
        const forward = this.forward,
            lateral = this.lateral;
        let axis = this.lane ? lateral.clone().multiplyScalar(this.lane) : up.clone();
        const center = forward
            .clone()
            .multiplyScalar(Math.max(0.48, d.dot(forward)))
            .addScaledVector(lateral, d.dot(lateral))
            .setY(d.y)
            .normalize();
        const stroke = kind
            ? new Stroke(
                  kind,
                  Stroke.outside(this.pose) && this.pose.dot(this.cursor) > 0 ? this.pose : this.cursor,
                  HZ,
              )
            : null;
        if (stroke) {
            axis = this.vector(0, stroke.pose.y, stroke.pose.x);
            axis.addScaledVector(center, -axis.dot(center)).normalize();
        }
        this.attack = {
            stroke,
            sweep: new EdgeSweep(GUARD, LENGTH, HZ),
            axis,
            center,
            target,
            start: this.direction(),
            origin: this.offset.clone(),
            age: 0,
            hit: false,
        };
    }
    input(kind, value) {
        if (kind === 'cancel') {
            this.cursor = null;
            this.pose.set(this.lane * Stroke.guardSpan, this.lane ? 0 : Stroke.guardSpan, 0);
            return;
        }
        if (kind === 'light' || kind === 'heavy') {
            this.strike(point(this.foe.bodies[1]), kind);
            return;
        }
        if (kind !== 'hover') return;
        this.cursor = new V(value.x, value.y, 0).clampLength(0, 1.65);
        this.rayX = value.rayX;
        this.rayY = value.rayY;
    }
    follow() {
        // Preserve the input for attack eligibility. Limit only the wrist
        // target so aiming at the outer rim cannot overextend a guard.
        const { x, y } = Stroke.outside(this.cursor)
            ? this.cursor
            : this.cursor.clone().clampLength(0, Stroke.reach - Stroke.markWidth / 2);
        this.pose.lerp(this.cursor, 0.24);
        if (this.pose.lengthSq() < 0.0001) this.pose.set(0.01 * this.lane || 0.01, 0, 0);
        this.lane = y > Math.abs(x) * 1.15 ? 0 : x < 0 ? -1 : 1;
        const goal = point(this.owner.bodies[1]).add(this.vector(Stroke.guardDepth, y, x));
        if (!Stroke.outside(this.pose)) {
            // In the guard plane (lateral, up), rotate the radius by 90 degrees.
            // Keep the hilt on the sword-hand side, tip up for a side guard.
            const radius = Math.hypot(x, y);
            const rim = Math.min(1, radius / Stroke.guardSpan);
            let tangent = this.command;
            if (radius > 0) {
                tangent = this.vector(0, x / radius, -y / radius);
                const hand = this.side === 'right' ? 1 : -1;
                const alignment = tangent.dot(this.command);
                const reverse = Math.abs(y) < 0.2 * Math.abs(x) ? x < 0 : y * hand < 0;
                // Small drags across a stance boundary must not swap tip and hilt.
                const tracking = Math.abs(alignment) > 0.96 && this.pose.distanceTo(this.cursor) < 0.1;
                if (tracking ? alignment < 0 : reverse) tangent.negate();
                // Lean the tip away along the viewing ray. Its projection
                // stays tangent while the edge meets a cut before the wrist.
                const away = this.vector(1, -(this.rayY ?? 0), -(this.rayX ?? 0));
                // A compact guard foreshortens the blade. Reach farther down
                // on low guards to intercept rising cuts before they hit a leg.
                const compact = 1 - rim;
                const lean =
                    0.18 +
                    Math.min(0.5, compact * 1.5 + (compact * 1.2 * Math.abs(x)) / radius) +
                    Math.max(0, -y / radius) * 1.2;
                this.command = tangent.clone().addScaledVector(away, lean).normalize();
            }
            // Centre the edge with the wrist and compensate for the arm pulling inward.
            const wrist = goal.sub(this.pivot).addScaledVector(tangent, -BLADE_CENTER);
            const depth = 0.26 + 0.36 * rim ** 2;
            wrist.addScaledVector(this.vector(0, y, x), 1.5 * (1 - rim));
            const offset = new V(depth, wrist.y, wrist.dot(this.lateral));
            // Let the edge turn before exposing the forearm on high or same-side reaches.
            const sameSide = (this.side === 'right' ? x : -x) > Math.abs(y);
            this.offset.lerp(offset.clampLength(0, 0.65), sameSide || y > Math.abs(x) ? 0.18 : 0.3);
            return;
        }
        const local = goal.clone().sub(this.pivot);
        const span = local.dot(this.lateral);
        const reach = clip(0.61 - 0.16 * Math.hypot(span, local.y) + (LENGTH - BLADE_CENTER) * 0.18, 0.31, 0.65);
        const wrist = new V(reach, clip(local.y * 0.38, -0.44, 0.48), clip(span * 0.36, -0.46, 0.46)).clampLength(
            0,
            0.68,
        );
        this.offset.lerp(wrist, 0.39);
        const depth = clip(local.dot(this.forward) - wrist.x, 0.46, BLADE_CENTER);
        this.command = this.vector(depth, local.y - wrist.y, span - wrist.z).normalize();

        // Project the cursor onto the blade's reachable sphere. These
        // slopes come from the camera ray in the fighter's local basis.
        const ray = this.vector(-1, this.rayY ?? 0, this.rayX ?? 0).normalize();
        const d = goal.sub(this.hand);
        const t = -d.dot(ray);
        const sq = BLADE_CENTER ** 2 - d.lengthSq() + t * t;
        if (sq >= 0) this.command = d.addScaledVector(ray, t - Math.sqrt(sq)).normalize();
    }
    guard() {
        // The idle guard uses a fixed stance without a pointer target.
        const side = this.lane;
        const c = LENGTH;
        const high = !side;
        const tilt = clip((this.reach - 0.32) / c, 0.17, 0.62);
        const dir = high ? new V(0.12, 0.28, -0.95) : new V(0.1, 1, side * tilt);
        dir.normalize();
        const y = high ? clip(this.height - c * dir.y, 0.31, 0.53) : clip(this.height - c * dir.y, -0.43, -0.06);
        const z = high ? clip(-c * dir.z * 0.53, 0.2, 0.4) : side * clip(this.reach - c * tilt, 0.22, 0.42);
        this.offset.lerp(new V(0.34, y, z).clampLength(0, 0.65), 0.27);
        this.command = this.vector(dir.x, dir.y, dir.z);
    }
    swing(a) {
        const t = ++a.age / duration;
        // Draw back on the selected side, sweep through the clicked point,
        // then follow through on the far side. The solver can stop the cut.
        const wind = a.axis.clone().addScaledVector(this.forward, -0.18).normalize();
        const u = clip((t - 0.26) / 0.74, 0, 1);
        const sweep = (1 - 2 * u * u * (3 - 2 * u)) * 1.58;
        const dir = a.center
            .clone()
            .multiplyScalar(Math.cos(sweep))
            .addScaledVector(a.axis, Math.sin(sweep))
            .normalize();
        this.command =
            t < 0.26
                ? a.start
                      .clone()
                      .lerp(wind, t / 0.26)
                      .normalize()
                : dir;
        const reach = 0.28 + 0.32 * Math.sin(Math.PI * u);
        const wrist = new V(
            reach,
            clip(a.center.y * 0.5 + Math.sin(sweep) * a.axis.y * 0.36, -0.42, 0.48),
            clip(a.center.dot(this.lateral) * 0.5 + Math.sin(sweep) * this.lane * 0.44, -0.48, 0.48),
        );
        this.offset.copy(a.origin).lerp(wrist, Math.min(1, t * 4));
    }
    drive() {
        if (!this.stun) {
            if (this.attack?.stroke) this.attack.stroke.step(this, this.attack);
            else if (!this.attack && this.cursor) this.follow();
            else if (this.attack) this.swing(this.attack);
            else this.guard();
        }
        const self = this.owner;
        self.reachWeight = 1;
        // Tuck the free hand behind the guard on cross-body blocks.
        const guarding = this.cursor && !this.attack && !this.extended;
        self.gripTargets = {
            [this.side]: this.pivot.add(this.vector(this.offset.x, this.offset.y, this.offset.z)),
            [this.side === 'right' ? 'left' : 'right']: point(self.bodies[1]).add(
                this.vector(guarding ? 0.08 : 0.24, -0.12, -0.23),
            ),
        };
    }
}
