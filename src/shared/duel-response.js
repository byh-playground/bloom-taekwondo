import { ResponseSamples } from '../../sdk/simloop.js';

// The flash acknowledges the input, never a hit. The first predicted pose
// closes the timing sample. A rejected or expired attack cannot time a later one.
export class DuelResponse {
    #samples = new ResponseSamples();
    #at = null;
    #pulse;
    #canvas;
    constructor(canvas) {
        this.#canvas = canvas;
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
}
