// Transport adapter: input age is wall-clock time; physics still uses input.dt.
// A Worker may receive a frame long after it was submitted, and send-to-send
// intervals would count that delivery delay again on the next frame.
export class InputTiming {
    #lastConsumedAtMs = null;

    reset() {
        this.#lastConsumedAtMs = null;
    }

    consume(input, consumedAtMs) {
        if (!Number.isFinite(input.sentAtMs)) {
            this.reset();
            return input;
        }
        const inputElapsed =
            this.#lastConsumedAtMs === null ? input.dt : Math.max(0, (consumedAtMs - this.#lastConsumedAtMs) / 1000);
        this.#lastConsumedAtMs = consumedAtMs;
        const transit = Math.max(0, (consumedAtMs - input.sentAtMs) / 1000);
        return {
            ...input,
            inputElapsed,
            attack: input.attack ? { ...input.attack, age: (input.attack.age ?? 0) + transit } : null,
        };
    }
}
