import { RACK, MOVING_RISE, MOVING_SWAY } from './board-spec.js';

// y = sin; z = sin + cos. Morph the two rail drives rather than spawning a new
// target on another path. In particular a miss at the far rail must not snap home.
const UP = [1, 0, 0];
const EASE = (t) => t * (1.5 - 0.5 * t * t);
const MIN_RATE = 2.52; // radians/sec
const MAX_RATE = 3.58;
const STARTUP_SECONDS = 0.11;
const MORPH_SECONDS = 0.45;
const PATHS = [
    [0, 1, 0],
    [1, -0.96, 0],
    [1, 0, 0.98],
    [1, 0.96, 0],
    [1, 0, -0.98],
];

export class RackTravel {
    #phase = 0;
    #speed = MIN_RATE;
    #engaged = 0;
    #drive = [...UP];
    #from = UP;
    #target = UP;
    #blend = 1;
    #position = { x: RACK.x, y: RACK.y, z: RACK.z };

    resume() {
        this.#engaged = 0;
    }
    step(dt, streak) {
        const target = streak < 2 ? UP : PATHS[Math.floor((streak - 2) / 2) % PATHS.length];
        if (target !== this.#target) {
            this.#from = [...this.#drive];
            this.#target = target;
            this.#blend = 0;
        }
        this.#engaged = Math.min(1, this.#engaged + dt / STARTUP_SECONDS);
        const delta = dt * this.#engaged;
        const speed = Math.min(MAX_RATE, MIN_RATE + streak * 0.13);
        this.#speed += Math.max(-dt * 3, Math.min(dt * 3, speed - this.#speed));
        this.#phase = (this.#phase + this.#speed * delta) % (Math.PI * 2);
        this.#blend = Math.min(1, this.#blend + delta / MORPH_SECONDS);
        const weight = this.#blend ** 2 * (3 - 2 * this.#blend);
        for (let i = 0; i < 3; i++) this.#drive[i] = this.#from[i] + (target[i] - this.#from[i]) * weight;
        const [rise, lateral, turn] = this.#drive;
        // More readable reversals at the ends, less time crossing the idle centre aim.
        const sine = EASE(Math.sin(this.#phase));
        this.#position.y = RACK.y + MOVING_RISE * rise * sine;
        this.#position.z = RACK.z + MOVING_SWAY * (lateral * sine + turn * EASE(Math.cos(this.#phase)));
        return this.#position;
    }
}
