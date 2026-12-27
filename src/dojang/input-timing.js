// Transport adapter: input age is wall-clock time; physics still uses input.dt.
// A Worker may receive a frame long after it was submitted, and send-to-send
// intervals would count that delivery delay again on the next frame.
export class InputTiming {
    #lastTransit = null;

    reset() {
        this.#lastTransit = null;
    }

    consume(input, consumedAtMs) {
        if (!Number.isFinite(input.sentAtMs)) {
            this.reset();
            return input;
        }
        const transit = Math.max(0, (consumedAtMs - input.sentAtMs) / 1000);
        // Main samples dt and sentAtMs from the same monotonic send clock.
        // Shift that complete send interval to the consumption interval:
        // (sendNow - sendBefore) + (delayNow - delayBefore).
        // A fresh session has no previous delayed or pending command.
        const inputElapsed =
            this.#lastTransit === null ? input.dt : Math.max(0, input.dt + transit - this.#lastTransit);
        this.#lastTransit = transit;
        return {
            ...input,
            inputElapsed,
            attack: input.attack ? { ...input.attack, age: (input.attack.age ?? 0) + transit } : null,
        };
    }
}
