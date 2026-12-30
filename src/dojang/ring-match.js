// The white circle belongs to this ruleset. It is not a collider.
const RADIUS = 2.2;
const outside = ({ x, z }) => x * x + z * z > RADIUS * RADIUS;

export class RingMatch {
    #down = [false, false];
    #escape = 0;
    #loss = null;
    #point = null;
    #time = null;
    snapshot(blue, red) {
        return {
            radius: RADIUS,
            playerOutside: outside(blue),
            opponentOutside: outside(red),
            loss: this.#loss,
            point: this.#point,
            time: this.#time,
        };
    }
    // Only a new grounded fall counts. Sliding out during an existing fall is safe.
    #landed(side, athlete) {
        const wasDown = this.#down[side];
        this.#down[side] = athlete.groundedFall;
        return !wasDown && athlete.groundedFall && outside(athlete.root);
    }
    resolve(blue, red, time, blueKo, redKo) {
        if (this.#loss) return;
        const a = this.#landed(0, blue),
            b = this.#landed(1, red);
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
        if (r < RADIUS - 0.78) {
            this.#escape = 0;
            return;
        }
        const nx = root.x / r,
            nz = root.z / r;
        const outward = nx * input.x + nz * input.z;
        if (!this.#escape && (r >= RADIUS - 0.18 || (r >= RADIUS - 0.58 && outward > 0.1)))
            this.#escape = nx * towards.z - nz * towards.x > 0 ? -1 : 1;
        if (!this.#escape) return;
        const blocked = range < 1.45 && nx * towards.x + nz * towards.z < -0.48;
        const along = (blocked ? 0.68 : 0.16) * this.#escape;
        const inward = blocked ? 0.24 : 0.77;
        input.x = -nx * inward - nz * along;
        input.z = -nz * inward + nx * along;
    }
    capture() {
        return { down: this.#down, escape: this.#escape, loss: this.#loss, point: this.#point, time: this.#time };
    }
    load(s) {
        this.#down = s.down;
        this.#escape = s.escape;
        this.#loss = s.loss;
        this.#point = s.point;
        this.#time = s.time;
    }
}
