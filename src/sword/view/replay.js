// Keep the last exchange only. Retain a single mesh per injury across frames.
export class Replay {
    history = [];
    angle = 0;
    record(frame) {
        if (frame.tick % 2 && !frame.ended && !frame.injuries.some((i) => i?.surfaces)) return;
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
