import { AttackBuffer, ATTACK_BUFFER_SECONDS } from './combat.js';
// One in flight + one coalesced latest state, never a FIFO of frame commands.
export class DuelMailbox {
    #post;
    #busy = false;
    #changed = false;
    #x = null;
    #z = null;
    #jumpAt = -Infinity;
    #clear = false;
    #attacks = new AttackBuffer();
    constructor(post) {
        this.#post = post;
    }
    accept(c, now) {
        this.#changed ||= this.#x !== c.x || this.#z !== c.z || !!(c.jump || c.clearAttack || c.attack);
        this.#x = c.x;
        this.#z = c.z;
        if (c.clearAttack) {
            this.#attacks.clear();
            this.#jumpAt = -Infinity;
            this.#clear = true;
        }
        if (c.jump) this.#jumpAt = now;
        if (c.attack) this.#attacks.put(c.attack, now / 1000);
        this.#flush(now);
    }
    ack(now) {
        this.#busy = false;
        this.#flush(now);
    }
    #flush(now) {
        if (this.#busy || !this.#changed) return;
        this.#busy = true;
        this.#changed = false;
        this.#post({
            x: this.#x,
            z: this.#z,
            clearAttack: this.#clear,
            jump: now - this.#jumpAt < ATTACK_BUFFER_SECONDS * 1000,
            jumpAge: (now - this.#jumpAt) / 1000,
            attack: this.#attacks.take(now / 1000),
            sentAtMs: performance.timeOrigin + now,
        });
        this.#clear = false;
        this.#jumpAt = -Infinity;
    }
}
