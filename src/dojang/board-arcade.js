// Cumulative gates keep every sheet, including overshoot from a single kick.
// The final round has no gate. Its last physics step still awards contact.
export const ROUND_SECONDS = 25;
export const GATES = Object.freeze([6, 15, 27]);
export class BoardArcade {
    stage = 1;
    score = 0;
    ended = false;
    #ticks = 0;
    #hz;
    #attempt = 0;
    #sheets = 0;

    constructor(hz) {
        this.#hz = hz;
    }
    step(last) {
        if (this.ended) return;
        this.#ticks++;
        if (last) {
            if (last.id !== this.#attempt) {
                this.#attempt = last.id;
                this.#sheets = 0;
            }
            this.score += last.score - this.#sheets;
            this.#sheets = last.score;
        }
        const target = GATES[this.stage - 1];
        if (target !== undefined && this.score >= target) {
            this.stage++;
            this.#ticks = 0;
        } else if (this.#ticks >= ROUND_SECONDS * this.#hz) this.ended = true;
    }
    snapshot() {
        return {
            stage: this.stage,
            score: this.score,
            target: GATES[this.stage - 1] ?? null,
            remaining: ROUND_SECONDS - this.#ticks / this.#hz,
            ended: this.ended,
        };
    }
}
