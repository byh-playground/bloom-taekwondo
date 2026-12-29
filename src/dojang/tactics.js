// Sample completed kicks and observed movement. No access to the input queue.
export class Tactics {
    #history = [];
    #sample = null;
    #lastKick = 0;
    observe(time, root, direction, completed) {
        const previous = this.#sample;
        const strike = completed && completed.id !== this.#lastKick;
        if (previous && !strike && time - previous.time < 0.6) return;
        if (previous) {
            const travel = (root.x - previous.x) * direction.x + (root.z - previous.z) * direction.z;
            this.#history.push({ travel, kind: strike ? completed.kind : null });
            if (this.#history.length > 5) this.#history.shift();
        }
        if (strike) this.#lastKick = completed.id;
        this.#sample = { time, x: root.x, z: root.z };
    }
    plan(style) {
        if (!style.adapt) return style;
        const count = (test) => this.#history.filter(test).length;
        if (count((e) => e.kind === 'heavy') >= 3) return { ...style, evade: 1, retreat: 1.45 };
        if (count((e) => e.travel > 0.14) >= 3) return { ...style, press: 1, range: 0.95 };
        if (count((e) => e.travel < -0.14) >= 3) return { ...style, intercept: true };
        if (count((e) => e.kind === 'light') >= 3) return { ...style, retreat: 1.35, evade: 0.8 };
        return style;
    }
    capture() {
        return { history: this.#history, sample: this.#sample, lastKick: this.#lastKick };
    }
    load(state) {
        this.#history = state.history;
        this.#sample = state.sample;
        this.#lastKick = state.lastKick;
    }
}
