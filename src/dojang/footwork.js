const DOUBLE_TAP_SECONDS = 0.15;
const EPSILON = 1e-9;
// Same axis stream for keyboard, touch and rollback. A held direction is always a walk.
export class Footwork {
    #press = null;
    #tap = null;
    #burst = null;
    #readyAt = 0;
    #held = false;
    #stepId = 0;
    #braceUntil = 0;
    get stepId() {
        return this.#stepId;
    }
    bracing(time) {
        return time < this.#braceUntil;
    }
    cancel() {
        this.#braceUntil = 0;
        this.#press = this.#tap = this.#burst = null;
        this.#held = true;
    }
    update(time, input, forward, free, stamina) {
        const { x, z } = input;
        const length = Math.hypot(x, z);
        if (!free) {
            this.cancel();
            return null;
        }
        if (this.#tap && time - this.#tap.released > DOUBLE_TAP_SECONDS + EPSILON) this.#tap = null;
        if (length >= 0.8) {
            const dot = (x * forward.x + z * forward.z) / length;
            const back = dot < 0;
            if (!this.#held) {
                const tap = this.#tap;
                this.#tap = null;
                this.#held = true;
                if (time >= this.#readyAt && Math.abs(dot) >= 0.7) {
                    const press = { x: x / length, z: z / length, start: time, back };
                    if (tap && tap.back === back && press.x * tap.x + press.z * tap.z >= 0.7) {
                        if (stamina.spend(back ? 12 : 10)) {
                            this.#burst = { ...press, duration: back ? 0.28 : 0.26 };
                            this.#stepId++;
                            this.#braceUntil = time + this.#burst.duration + 0.26;
                            this.#readyAt = time + 0.4;
                        }
                    } else this.#press = press;
                }
            } else if (this.#press && (this.#press.back !== back || Math.abs(dot) < 0.7)) {
                this.#press = null;
            }
        }
        if (length <= 0.2 && this.#held) {
            this.#held = false;
            const press = this.#press;
            this.#press = null;
            if (press && time - press.start <= DOUBLE_TAP_SECONDS + EPSILON) this.#tap = { ...press, released: time };
        }
        const b = this.#burst;
        if (!b) return null;
        const age = time - b.start;
        if (age >= b.duration || (!b.back && age <= 0.12 && x * b.x + z * b.z < -0.5)) {
            this.#burst = null;
            return null;
        }
        return b;
    }
    capture() {
        return {
            stepId: this.#stepId,
            braceUntil: this.#braceUntil,
            tap: this.#tap,
            press: this.#press,
            burst: this.#burst,
            readyAt: this.#readyAt,
            held: this.#held,
        };
    }
    load(d) {
        this.#stepId = d.stepId;
        this.#braceUntil = d.braceUntil;
        this.#tap = d.tap;
        this.#press = d.press;
        this.#burst = d.burst;
        this.#readyAt = d.readyAt;
        this.#held = d.held;
    }
}
