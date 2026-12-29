// Same axis stream for keyboard, touch and rollback. A held direction is always a walk.
export class Footwork {
    #press = null;
    #burst = null;
    #readyAt = 0;
    #held = false;
    cancel() {
        this.#press = this.#burst = null;
        this.#held = true;
    }
    update(time, input, forward, free, stamina) {
        const { x, z } = input;
        const length = Math.hypot(x, z);
        if (!free) {
            this.cancel();
            return null;
        }
        if (length >= 0.8 && !this.#held) {
            this.#held = true;
            const dot = (x * forward.x + z * forward.z) / length;
            if (time >= this.#readyAt && Math.abs(dot) >= 0.7)
                this.#press = { x: x / length, z: z / length, start: time, back: dot < 0 };
        }
        if (length <= 0.2) {
            this.#held = false;
            const press = this.#press;
            this.#press = null;
            if (
                press &&
                time - press.start >= 0.025 &&
                time - press.start <= 0.14 &&
                stamina.spend(press.back ? 12 : 10)
            ) {
                this.#burst = { ...press, start: time, duration: press.back ? 0.18 : 0.16 };
                this.#readyAt = time + 0.4;
            }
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
        return { press: this.#press, burst: this.#burst, readyAt: this.#readyAt, held: this.#held };
    }
    load(d) {
        this.#press = d.press;
        this.#burst = d.burst;
        this.#readyAt = d.readyAt;
        this.#held = d.held;
    }
}
