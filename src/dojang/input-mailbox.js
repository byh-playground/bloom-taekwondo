import { AttackBuffer, ATTACK_BUFFER_SECONDS } from './combat.js';

// One in-flight state and one in-flight discrete submission. A slow movement
// acknowledgement must not delay a fresh attack/jump or input cancellation.
// Both lanes share one latest held state; the same Worker port preserves order.
export class DojangInputMailbox {
    #post;
    #stateBusy = false;
    #edgeBusy = false;
    #presentationYield = false;
    #stateChanged = false;
    #x = null;
    #z = null;
    #jumpAt = -Infinity;
    #clear = false;
    #attacks = new AttackBuffer();
    #push = null;
    #show = false;
    constructor(post) {
        this.#post = post;
    }
    accept(c, now) {
        this.#stateChanged ||= this.#x !== c.x || this.#z !== c.z;
        this.#x = c.x;
        this.#z = c.z;
        if (c.clearAttack) {
            this.#attacks.clear();
            this.#jumpAt = -Infinity;
            this.#clear = true;
            this.#push = null;
            this.#show = false;
        }
        if (c.jump) this.#jumpAt = now;
        if (c.attack) this.#attacks.put(c.attack, now / 1000);
        if (c.push) this.#push = c.push;
        if (c.show) this.#show = true;
        this.#flush(now);
    }
    // Inline fallback shares Main's renderer. One fresh discrete edge may
    // request a single presentation skip, never a recurring ACK wait.
    takePresentationYield() {
        if (!this.#edgeBusy || !this.#presentationYield) return false;
        this.#presentationYield = false;
        return true;
    }
    ack(lane, now) {
        if (lane === 'state') this.#stateBusy = false;
        else if (lane === 'edge') this.#edgeBusy = false;
        else throw new Error('invalid dojang input acknowledgement');
        this.#flush(now);
    }
    #flush(now) {
        if (!this.#edgeBusy) {
            const attack = this.#attacks.take(now / 1000),
                jumpAge = (now - this.#jumpAt) / 1000,
                clearAttack = this.#clear,
                jump = jumpAge < ATTACK_BUFFER_SECONDS,
                push = this.#push,
                show = this.#show;
            this.#clear = false;
            this.#jumpAt = -Infinity;
            this.#push = null;
            this.#show = false;
            if (attack || jump || clearAttack || push || show) {
                this.#edgeBusy = true;
                this.#presentationYield = true;
                this.#send('edge', now, { attack, jump, jumpAge, clearAttack, push, show });
            }
        }
        if (!this.#stateBusy && this.#stateChanged) {
            this.#stateBusy = true;
            this.#send('state', now, { attack: null, jump: false, clearAttack: false });
        }
    }
    #send(lane, now, edge) {
        // Every posted message carries the newest held movement, so sending
        // an edge also publishes that state without a redundant state post.
        this.#stateChanged = false;
        this.#post({
            lane,
            x: this.#x,
            z: this.#z,
            sentAtMs: performance.timeOrigin + now,
            ...edge,
        });
    }
}
