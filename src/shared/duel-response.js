import { RenderBudget, ResponseSamples } from '../../sdk/simloop.js';

// The flash acknowledges the input, never a hit. The first predicted pose
// closes the timing sample. A rejected or expired attack cannot time a later one.
export class DuelResponse {
    #samples = new ResponseSamples();
    #at = null;
    #pulse;
    #budget;
    #canvas;
    #previous = 0;
    #gap = 16;
    #slow = false;
    #smooth = 0;
    #normalRatio;
    #lastDraw = 0;
    constructor(canvas, context) {
        this.#canvas = canvas;
        if (context) this.#budget = new RenderBudget(context);
    }
    press(x, y, heavy) {
        this.#at = performance.now();
        if (!this.#pulse) {
            this.#pulse = document.createElement('div');
            this.#pulse.setAttribute('aria-hidden', 'true');
            this.#pulse.style.cssText =
                'position:fixed;width:26px;height:26px;pointer-events:none;border-radius:50%;opacity:0;z-index:50;box-sizing:border-box;box-shadow:0 0 5px #10203d66';
            document.body.append(this.#pulse);
        }
        const dot = this.#pulse;
        dot.style.left = x - 13 + 'px';
        dot.style.top = y - 13 + 'px';
        dot.style.border = heavy ? '3px solid #ffd278' : '2px solid #fff9d6';
        dot.getAnimations().forEach((a) => a.cancel());
        dot.animate(
            [
                { opacity: 0.95, transform: 'scale(.55)' },
                { opacity: 0, transform: 'scale(1.32)' },
            ],
            { duration: 150, easing: 'ease-out' },
        );
    }
    receive(phase) {
        if (this.#at === null) return;
        const elapsed = performance.now() - this.#at;
        if (elapsed >= 500) {
            this.#at = null;
            return;
        }
        if (!phase) return;
        this.#at = null;
        this.#samples.record(elapsed);
        this.#canvas.dataset.attackResponse = JSON.stringify(this.#samples.summary());
    }
    available(renderer, online) {
        if (!online) {
            if (this.#slow) this.#quality(renderer, false);
            this.#previous = 0;
            this.#gap = 16;
            return true;
        }
        // Do not submit an old pose in front of an input that's already in flight.
        const now = performance.now();
        if (this.#at !== null && now - this.#at < 50) return false;
        if (this.#previous) this.#gap = 0.8 * this.#gap + 0.2 * Math.min(200, now - this.#previous);
        this.#previous = now;
        if (!this.#budget) return true;
        if (!this.#budget.available()) return false;
        if (!this.#slow && this.#gap > 42) this.#quality(renderer, true);
        if (this.#slow) {
            this.#smooth = this.#gap < 19 ? this.#smooth + 1 : 0;
            if (this.#smooth > 180) this.#quality(renderer, false);
            if (now - this.#lastDraw < 30) return false;
        }
        this.#lastDraw = now;
        return true;
    }
    #quality(renderer, slow) {
        this.#slow = slow;
        this.#smooth = 0;
        if (slow) this.#normalRatio = renderer.getPixelRatio();
        renderer.setPixelRatio(slow ? Math.min(this.#normalRatio, 0.7) : this.#normalRatio);
        renderer.shadowMap.enabled = !slow;
    }
    submitted() {
        this.#budget?.submitted();
    }
}
