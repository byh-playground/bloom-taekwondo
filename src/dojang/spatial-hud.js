import { resolveAnchorInto, resolveLabelInto } from '../../sdk/hud.js';

// Every anchor uses the camera and interpolated pose from the same render.
export class SpatialHud {
    #scene;
    #canvas;
    #cue;
    #cuePlaced;
    #aim;
    #bullseye;
    #point = {};
    #player = {};
    #layout = {
        width: 0,
        height: 0,
        margin: 6,
        placements: ['above', 'right', 'left', 'below'].map((id) => ({ id, anchor: {} })),
        obstacles: [],
    };
    #controls;
    #dirty = true;

    constructor(scene, canvas, element, cuePlaced) {
        this.#cuePlaced = cuePlaced;
        this.#scene = scene;
        this.#canvas = canvas;
        this.#cue = element('cue');
        this.#aim = element('aim');
        this.#bullseye = element('board-sight');
        this.#controls = document.querySelectorAll(
            'header > *, #arcade-hud, #board-hud, #match-hud, #result, #show, #push, #heavy, #touch > *, footer',
        );
        // One HUD for the document lifetime. Cache only layout geometry, never moving poses.
        const resize = new ResizeObserver(() => {
            this.#dirty = true;
        });
        resize.observe(canvas);
        resize.observe(this.#cue);
        for (const control of this.#controls) resize.observe(control);
    }
    #measure() {
        const label = this.#cue.getBoundingClientRect();
        // Reserve enough room for the arrow on any side without changing the measured box.
        this.#layout.width = label.width + 14;
        this.#layout.height = label.height + 14;
        const rects = this.#layout.obstacles;
        rects.length = 0;
        rects.push(this.#player);
        for (const element of this.#controls) {
            const rect = element.getBoundingClientRect();
            if (rect.width && rect.height) rects.push(rect);
        }
        this.#dirty = false;
    }
    #protectPlayer(frame) {
        const head = frame.parts[2][0],
            torso = frame.parts[1][0];
        if (frame.boards?.moving) {
            // Project first: world left and right exchange places mid-orbit.
            const scale = this.#scene.pixelsPerMeter;
            const { x: hx, y: hy } = this.#scene.worldToScreenInto(head.x, head.y, head.z, this.#point);
            const { x: tx, y: ty } = this.#scene.worldToScreenInto(torso.x, torso.y, torso.z, this.#point);
            const { x: fx, y: fy } = this.#scene.worldToScreenInto(...frame.root, this.#point);
            this.#player.x = Math.min(hx, tx, fx) - 0.32 * scale;
            this.#player.y = Math.min(hy, ty, fy) - 0.3 * scale;
            this.#player.width = Math.max(hx, tx, fx) + 0.32 * scale - this.#player.x;
            this.#player.height = Math.max(hy, ty, fy) - this.#player.y;
            return;
        }
        this.#scene.worldToScreenInto(Math.min(head.x, torso.x) - 0.32, head.y + 0.3, head.z, this.#point);
        this.#player.x = this.#point.x;
        this.#player.y = this.#point.y;
        this.#scene.worldToScreenInto(Math.max(head.x, torso.x) + 0.32, frame.root[1], torso.z, this.#point);
        this.#player.width = this.#point.x - this.#player.x;
        this.#player.height = Math.max(0, this.#point.y - this.#player.y);
    }
    #place(element, point) {
        element.style.visibility = point.visible ? 'visible' : 'hidden';
        if (point.visible) element.style.translate = point.x + 'px ' + point.y + 'px';
    }
    #hint(frame, practice) {
        if (this.#dirty) this.#measure();
        this.#protectPlayer(frame);
        const top = practice || frame.boards ? frame.bag : frame.opponent.parts[2][0];
        const center = practice || frame.boards ? frame.bag : frame.opponent.parts[1][0];
        const { width, height, placements } = this.#layout;
        const [above, right, left, below] = placements;
        const radius = frame.boards?.moving ? 0 : practice ? 0.3 : 0.35;
        const pad = frame.boards?.moving ? 0.35 * this.#scene.pixelsPerMeter : 0;
        const clearance = frame.boards
            ? frame.boards.y + frame.boards.height / 2 + 0.13
            : practice
              ? top.y + 0.91
              : Math.max(top.y, frame.parts[2][0].y) + 0.36;
        this.#candidate(above.anchor, top.x, clearance, top.z, 0, -height / 2);
        this.#candidate(right.anchor, center.x + radius, center.y, center.z, width / 2 + pad, 0);
        this.#candidate(left.anchor, center.x - radius, center.y, center.z, -width / 2 - pad, 0);
        this.#candidate(
            below.anchor,
            center.x,
            practice || frame.boards ? -0.08 : frame.opponent.root[1] - 0.08,
            center.z,
            0,
            height / 2,
        );
        const point = resolveLabelInto(this.#scene, this.#layout, this.#point);
        if (point.visible && this.#cue.dataset.placement !== point.placement)
            this.#cue.dataset.placement = point.placement;
        this.#place(this.#cue, point);
        if (point.visible) this.#cuePlaced();
    }
    #candidate(anchor, x, y, z, offsetX, offsetY) {
        anchor.x = x;
        anchor.y = y;
        anchor.z = z;
        anchor.offsetX = offsetX;
        anchor.offsetY = offsetY;
    }
    present(frame, practice, mark) {
        if (!this.#cue.hidden) this.#hint(frame, practice);
        else this.#dirty = true;
        if (!this.#aim.hidden && mark) this.#place(this.#aim, resolveAnchorInto(this.#scene, mark.point, this.#point));
        const sight = this.#bullseye;
        const reveal = frame.boards?.moving && frame.boards.ready && this.#scene.boardObscured(frame);
        if (sight.hidden === !!reveal) sight.hidden = !reveal;
        if (frame.boards) {
            const { x, y, z } = frame.boards;
            const projected = this.#scene.worldToScreenInto(x, y, z, this.#point);
            if (reveal) sight.style.translate = projected.x + 'px ' + projected.y + 'px';
            this.#canvas.dataset.boardX = String(projected.x);
            this.#canvas.dataset.boardY = String(projected.y);
        }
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
