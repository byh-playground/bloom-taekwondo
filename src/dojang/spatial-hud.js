// Screen-space indicators are a presentation owner, not latest authority.
// Paint after the scene so one view supplies the camera and all anchors.
export class SpatialHud {
    #scene;
    #canvas;
    #cue;
    #aim;
    constructor(scene, canvas, element) {
        this.#scene = scene;
        this.#canvas = canvas;
        this.#cue = element('cue');
        this.#aim = element('aim');
    }
    #move(element, point) {
        const [x, y] = this.#scene.project(point);
        element.style.left = x + 'px';
        element.style.top = y + 'px';
    }
    present(frame, practice, mark) {
        if (!this.#cue.hidden) this.#move(this.#cue, { ...frame.bag, y: frame.bag.y + (practice ? 0.91 : 0.42) });
        if (!this.#aim.hidden && mark) this.#move(this.#aim, mark.point);
        if (frame.opponent) {
            const data = this.#canvas.dataset;
            data.playerScreenX = String(this.#scene.project(frame.parts[1][0])[0]);
            data.presentedClock = String(frame.clock);
            const [x, y] = this.#scene.project(frame.opponent.parts[1][0]);
            data.opponentX = String(x);
            data.opponentY = String(y);
        }
    }
}
