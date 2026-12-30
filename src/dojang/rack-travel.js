import { RACK, MOVING_RISE, MOVING_MAX_X, MOVING_MIN_X, MOVING_SWAY } from './board-spec.js';

// The first bundle is in reach. Each successful kick sends the rack to another
// lane, never back to the start. Missing leaves the current bundle in that lane.
const STOPS = [
    [2.2, 1.18],
    [2.1, -1.26],
    [-0.08, -1.25],
    [-1.25, 0.4],
    [0.36, 1.34],
    [1.66, -0.32],
    [0.05, -1.26],
    [-1.14, 0.27],
    [0.33, 1.31],
].map(([x, z]) => Object.freeze({ x, z }));
const ease = (t) => t * t * (3 - 2 * t);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const TAU = 2 * Math.PI;
export class RackTravel {
    #phase = 0;
    #engaged = 0;
    #lane = -1;
    #difficulty = 1;
    #progress = 1;
    #duration = 1;
    #start = { x: RACK.x, z: RACK.z };
    #position = { ...this.#start, y: RACK.y };

    get destination() {
        return STOPS[this.#lane] ?? this.#start;
    }
    get travelling() {
        return this.#progress < 1;
    }
    resume(cleared) {
        this.#engaged = 0;
        if (!cleared) return;
        this.#start = { x: this.#position.x, z: this.#position.z };
        this.#lane = (this.#lane + 1) % STOPS.length;
        const distance = Math.hypot(this.destination.x - this.#start.x, this.destination.z - this.#start.z);
        this.#duration = Math.max(0.84, distance / (2.33 + 0.17 * this.#difficulty));
        this.#progress = 0;
    }
    step(dt, stage) {
        this.#engaged = Math.min(1, this.#engaged + dt / 0.1);
        const delta = dt * this.#engaged;
        this.#difficulty += Math.max(-dt * 2, Math.min(dt * 2, stage - this.#difficulty));
        const level = this.#difficulty - 1;
        this.#phase = (this.#phase + delta * (2.15 + level * 0.42)) % TAU;
        this.#progress = Math.min(1, this.#progress + dt / this.#duration);
        const { x, z } = this.destination;
        // When crossing back past the fighter, slide across the mat first.
        const returning = x < this.#start.x;
        const t = this.#progress;
        const tx = ease(returning ? Math.max(0, (t - 0.22) / 0.78) : t);
        const tz = ease(returning ? Math.min(1, t / 0.79) : t);
        const local = this.#lane < 0 ? 0 : ease(t);
        this.#position.x = clamp(
            this.#start.x + (x - this.#start.x) * tx + local * (0.095 + level * 0.045) * Math.sin(this.#phase * 2),
            MOVING_MIN_X,
            MOVING_MAX_X,
        );
        this.#position.z = clamp(
            this.#start.z + (z - this.#start.z) * tz + local * (0.14 + level * 0.056) * Math.sin(this.#phase),
            -MOVING_SWAY,
            MOVING_SWAY,
        );
        this.#position.y = RACK.y + MOVING_RISE * (0.6 + level * 0.125) * Math.sin(this.#phase);
        return this.#position;
    }
}
