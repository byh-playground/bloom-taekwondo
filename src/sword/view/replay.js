// Keep the last exchange only. Retain a single mesh per injury across frames.
export class Replay {
    history = [];
    angle = 0;
    record(frame) {
        const last = this.history.at(-1);
        const changed = frame.injuries.some((injury, i) => injury?.surfaces !== last?.injuries[i]?.surfaces);
        if (last && frame.tick - last.tick < 2 && !frame.ended && !changed) return;
        this.history.push(frame);
        if (this.history.length > 126) this.history.shift();
    }
    play(now) {
        this.start = now;
        this.angle = 1;
    }
    next() {
        this.angle = (this.angle % 3) + 1;
    }
    sample(now) {
        const first = this.history[0].tick;
        const tick = first + (now - this.start) * 0.036;
        return this.history.find((frame) => frame.tick >= tick);
    }
}
