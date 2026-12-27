import { AttackBuffer } from './combat.js';
// One in flight + one coalesced latest state, never a FIFO of frame commands.
export class DuelMailbox {
    #post;
    #busy = false;
    #changed = false;
    #x = null;
    #z = null;
    #jump = false;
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
            this.#jump = false;
            this.#clear = true;
        }
        this.#jump ||= !!c.jump;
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
            jump: this.#jump,
            attack: this.#attacks.take(now / 1000),
            sentAtMs: performance.timeOrigin + now,
        });
        this.#clear = this.#jump = false;
    }
}
