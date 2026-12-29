// Sample visible strikes and observed movement. No access to the input queue.
export class Tactics {
    #travel = [];
    #kicks = [];
    #sample = null;
    #lastKick = 0;
    observe(time, root, direction, strike) {
        if (strike && strike.id !== this.#lastKick) {
            this.#lastKick = strike.id;
            this.#kicks.push(strike.kind);
            if (this.#kicks.length > 5) this.#kicks.shift();
        }
        const previous = this.#sample;
        if (previous && time - previous.time < 0.6) return;
        if (previous) {
            this.#travel.push((root.x - previous.x) * direction.x + (root.z - previous.z) * direction.z);
            if (this.#travel.length > 5) this.#travel.shift();
        }
        this.#sample = { time, x: root.x, z: root.z };
    }
    plan(style) {
        if (!style.adapt) return style;
        const habits = { ...style };
        if (this.#kicks.filter((kind) => kind === 'heavy').length >= 3) {
            habits.evade = 1;
            habits.retreat = 1.45;
        } else if (this.#kicks.filter((kind) => kind === 'light').length >= 3) {
            habits.retreat = 1.35;
            habits.evade = 0.8;
        }
        if (this.#travel.filter((distance) => distance > 0.14).length >= 3) {
            habits.press = 1;
            habits.range = 0.95;
        }
        if (this.#travel.filter((distance) => distance < -0.14).length >= 3) habits.intercept = true;
        return habits;
    }
    capture() {
        return { travel: this.#travel, kicks: this.#kicks, sample: this.#sample, lastKick: this.#lastKick };
    }
    load(state) {
        this.#travel = state.travel;
        this.#kicks = state.kicks;
        this.#sample = state.sample;
        this.#lastKick = state.lastKick;
    }
}
