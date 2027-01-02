// The collider and the danger cue use the same edge. Only the cue starts early.
const RADIUS = 2.55;
const danger = ({ x, z }, radius) => x * x + z * z >= (radius - 0.5) ** 2;

export class RingMatch {
    static finishSeconds = 1.5;
    get radius() {
        return RADIUS;
    }
    falling({ x, z }) {
        return x * x + z * z > this.radius ** 2;
    }
    // Match the impulse to the measured closing speed, including for balanced targets.
    transfer(hit) {
        const heavy = hit.kind === 'heavy';
        const contact = Math.min(1, hit.speed / 11);
        return Math.min(5.7, (heavy ? 3.45 + 2.25 * contact : 2.8 + 1.85 * contact) * hit.push);
    }
    #escape = 0;
    #loss = null;
    #point = null;
    #time = null;
    snapshot(blue, red) {
        return {
            radius: this.radius,
            playerOutside: danger(blue, this.radius),
            playerFalling: this.falling(blue),
            opponentOutside: danger(red, this.radius),
            opponentFalling: this.falling(red),
            loss: this.#loss,
            point: this.#point,
            time: this.#time,
        };
    }
    // A grounded knockdown on the mat is safe. A body must physically pass the lip.
    #dropped(athlete) {
        return this.falling(athlete.root) && athlete.hipHeight < 0;
    }
    resolve(blue, red, time, blueKo, redKo) {
        if (this.#loss) return;
        const a = this.#dropped(blue),
            b = this.#dropped(red);
        if (!a && !b) return;
        this.#loss = (a || blueKo) && (b || redKo) ? 'both' : a ? 'player' : 'opponent';
        const { x, z } = a ? blue.root : red.root;
        this.#point = { x, z };
        this.#time = time;
    }
    get loss() {
        return this.#loss;
    }
    // Choose a flank once; don't oscillate between escape routes as the guard sways.
    steer(input, root, towards, range, canMove) {
        const r = Math.hypot(root.x, root.z);
        if (!canMove) return;
        if (r < this.radius - 0.78) {
            this.#escape = 0;
            return;
        }
        const nx = root.x / r,
            nz = root.z / r;
        const outward = nx * input.x + nz * input.z;
        if (!this.#escape && (r >= this.radius - 0.18 || (r >= this.radius - 0.58 && outward > 0.1)))
            this.#escape = nx * towards.z - nz * towards.x > 0 ? -1 : 1;
        if (!this.#escape) return;
        const blocked = range < 1.45 && nx * towards.x + nz * towards.z < -0.48;
        const along = (blocked ? 0.68 : 0.16) * this.#escape;
        const inward = blocked ? 0.24 : 0.77;
        input.x = -nx * inward - nz * along;
        input.z = -nz * inward + nx * along;
    }
    capture() {
        return { escape: this.#escape, loss: this.#loss, point: this.#point, time: this.#time };
    }
    load(s) {
        this.#escape = s.escape;
        this.#loss = s.loss;
        this.#point = s.point;
        this.#time = s.time;
    }
}
