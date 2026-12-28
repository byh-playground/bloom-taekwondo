import { Quaternion, Vector3 } from 'three';
import { solveTwoBone } from '../../sdk/kinematics.js';

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const THIGH = 0.47,
    SHIN = 0.47,
    UPPER_ARM = 0.29,
    FOREARM = 0.26;
const GLOVE = 0.045,
    FOOT = 0.09;
const RELAXED = [
    [0.12, -0.11, 0.26],
    [0.12, -0.11, -0.26],
];
const KNEES = [
    [1, 0.38, 0.16],
    [1, 0.38, -0.16],
];
const ELBOWS = [
    [-0.75, -1, 0.45],
    [-0.75, -1, -0.45],
];

// Presentation only. Targets and pole directions are expressed in the pelvis frame.
// The centers and local +Y axes match the 15 joint transforms consumed by DobokGeometry.
export class FilmActor {
    #parts;
    #rotation = new Quaternion();
    #origin = new Vector3();
    #target = new Vector3();
    #pole = new Vector3();
    #direction = new Vector3();
    #wrist = new Vector3();

    constructor(parts) {
        this.#parts = parts;
    }

    #bone(index, start, end) {
        const part = this.#parts[index];
        part.position.addVectors(start, end).multiplyScalar(0.5);
        part.quaternion.setFromUnitVectors(Y, this.#direction.subVectors(end, start).normalize());
    }

    #leg(i, side, foot, pitch, pole) {
        const [pelvis] = this.#parts;
        const index = 3 + i * 3;
        this.#origin.set(0, 0, 0.1 * side);
        // Keep the ankle planted during small body dips, then let it lift when airborne.
        if (foot) this.#target.fromArray(foot);
        else this.#target.set(0.065 * side, Math.max(0.088 - pelvis.position.y, -0.93), 0.16 * side);
        const { joint, end } = solveTwoBone(this.#origin, this.#target, this.#pole.fromArray(pole), THIGH, SHIN);
        this.#bone(index, this.#origin, joint);
        this.#bone(index + 1, joint, end);
        const shoe = this.#parts[index + 2];
        shoe.quaternion.setFromAxisAngle(Z, pitch - Math.PI / 2);
        shoe.position.set(0, FOOT, 0).applyQuaternion(shoe.quaternion).add(end);
    }

    #arm(i, side, hand, pole) {
        const chest = this.#parts[1];
        const index = 9 + i * 3;
        this.#origin
            .set(0, 0.19, 0.19 * side)
            .applyQuaternion(chest.quaternion)
            .add(chest.position);
        // Aim the glove center, then back off along the forearm to recover the cuff position.
        const { joint, end } = solveTwoBone(
            this.#origin,
            this.#target.fromArray(hand),
            this.#pole.fromArray(pole),
            UPPER_ARM,
            FOREARM + GLOVE,
        );
        this.#wrist.lerpVectors(joint, end, FOREARM / (FOREARM + GLOVE));
        this.#bone(index, this.#origin, joint);
        this.#bone(index + 1, joint, this.#wrist);
        const glove = this.#parts[index + 2];
        glove.position.copy(end);
        glove.quaternion.copy(this.#parts[index + 1].quaternion);
    }

    pose({
        x = 0,
        y = 0.96,
        z = 0,
        yaw = 0,
        lean = 0,
        tilt = 0,
        headYaw = 0,
        nod = 0,
        roll = 0,
        hands,
        feet,
        footPitch,
        knees,
        elbows,
    } = {}) {
        const [pelvis, chest, head] = this.#parts;
        pelvis.position.set(x, y, z);
        pelvis.quaternion.setFromAxisAngle(Y, yaw);
        chest.quaternion.setFromAxisAngle(Z, -lean).multiply(this.#rotation.setFromAxisAngle(X, tilt));
        chest.position.set(0, 0.24, 0).applyQuaternion(chest.quaternion);
        head.quaternion
            .copy(chest.quaternion)
            .multiply(this.#rotation.setFromAxisAngle(Y, headYaw))
            .multiply(this.#rotation.setFromAxisAngle(Z, -nod))
            .multiply(this.#rotation.setFromAxisAngle(X, roll));
        head.position.set(0, 0.135, 0).applyQuaternion(head.quaternion).addScaledVector(chest.position, 2);
        for (let i = 0; i < 2; i++) {
            const side = i === 0 ? 1 : -1;
            this.#leg(i, side, feet?.[i], footPitch?.[i] ?? 0, knees?.[i] ?? KNEES[i]);
            this.#arm(i, side, hands?.[i] ?? RELAXED[i], elbows?.[i] ?? ELBOWS[i]);
        }
        for (let i = 1; i < this.#parts.length; i++) {
            const part = this.#parts[i];
            part.position.applyQuaternion(pelvis.quaternion).add(pelvis.position);
            part.quaternion.premultiply(pelvis.quaternion);
        }
    }
}
