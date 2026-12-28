import { resolveAnchorInto } from '../../sdk/hud.js';

// Every anchor uses the camera and interpolated pose from the same render.
export class SpatialHud {
    #scene;
    #canvas;
    #cue;
    #aim;
    #point = {};
    #anchor = {};

    constructor(scene, canvas, element) {
        this.#scene = scene;
        this.#canvas = canvas;
        this.#cue = element('cue');
        this.#aim = element('aim');
    }
    #move(element, anchor) {
        const { x, y, visible } = resolveAnchorInto(this.#scene, anchor, this.#point);
        element.style.visibility = visible ? 'visible' : 'hidden';
        element.style.translate = x + 'px ' + y + 'px';
    }
    #hint(frame, practice) {
        const { width, height } = this.#scene;
        const anchor = this.#anchor;
        // Short screens have no room between the gauges and the athletes.
        const low = practice ? height <= 580 && width < 560 : height <= 380;
        const side = practice && height <= 580 && !low;
        const placement = low ? 'low' : side ? 'side' : 'above';
        if (this.#cue.dataset.placement !== placement) this.#cue.dataset.placement = placement;
        if (low) {
            anchor.space = 'screen';
            anchor.x = width / 2;
            anchor.y = height * 0.79;
        } else {
            const target = practice ? frame.bag : frame.opponent.parts[2][0];
            anchor.space = 'world';
            anchor.x = target.x;
            anchor.y = practice ? target.y + (side ? 0 : 0.91) : Math.max(target.y, frame.parts[2][0].y) + 0.24;
            anchor.z = target.z;
        }
        anchor.offsetX = side ? height * 0.066 + 8 : 0;
        this.#move(this.#cue, anchor);
    }
    present(frame, practice, mark) {
        if (!this.#cue.hidden) this.#hint(frame, practice);
        if (!this.#aim.hidden && mark) this.#move(this.#aim, mark.point);
        if (frame.opponent) {
            const data = this.#canvas.dataset;
            data.playerScreenX = String(resolveAnchorInto(this.#scene, frame.parts[1][0], this.#point).x);
            data.presentedClock = String(frame.clock);
            const { x, y } = resolveAnchorInto(this.#scene, frame.opponent.parts[1][0], this.#point);
            data.opponentX = String(x);
            data.opponentY = String(y);
        }
    }
}
