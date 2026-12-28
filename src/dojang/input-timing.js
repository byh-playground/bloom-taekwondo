// Input lifetime belongs to the receiver's monotonic clock, not simulation dt.
// Absolute origin+now is only used to charge the original packet transport once.
export class InputTiming {
    #last = null;
    #initial;
    constructor(initial = 1 / 60) {
        this.#initial = initial;
    }
    reset() {
        this.#last = null;
    }
    elapsed(nowMs) {
        const elapsed = this.#last === null ? this.#initial : Math.max(0, (nowMs - this.#last) / 1000);
        this.#last = nowMs;
        return elapsed;
    }
    static arrive(input, consumedAtMs) {
        const transit = Number.isFinite(input.sentAtMs) ? Math.max(0, (consumedAtMs - input.sentAtMs) / 1000) : 0;
        return {
            ...input,
            attack: input.attack ? { ...input.attack, age: (input.attack.age ?? 0) + transit } : null,
            jumpAge: input.jump ? (input.jumpAge ?? 0) + transit : input.jumpAge,
        };
    }
}
