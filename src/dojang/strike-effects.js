import { CliffTrace } from './cliff-trace.js';
import { BoardEffects } from './board-effects.js';
import { KickTrace } from './kick-trace.js';
import { ImpactArt } from './impact-art.js';

const SPLASH_MS = { ko: 320, break: 250, counter: 225, heavy: 205, light: 160, reduced: 135 };

export class StrikeEffects {
    #canvas;
    #ctx;
    #scene;
    #boards = new BoardEffects();
    #launchedBlue = new CliffTrace();
    #launchedRed = new CliffTrace();
    #blue = new KickTrace();
    #red = new KickTrace();
    #hits = Array.from({ length: 4 }, () => ({ clock: -Infinity, life: 0 }));
    #cursor = 0;
    #dirty = false;
    #point = {};
    #tip = {};

    constructor(canvas, scene) {
        this.#canvas = canvas;
        this.#ctx = canvas.getContext('2d');
        this.#scene = scene;
    }
    reset() {
        this.#launchedBlue.reset();
        this.#launchedRed.reset();
        this.#blue.reset();
        this.#red.reset();
        for (const hit of this.#hits) hit.clock = -Infinity;
        this.#cursor = 0;
        this.#clear();
    }
    hit({
        point,
        kind,
        speed,
        broken,
        ko,
        red,
        clock,
        incoming,
        counter,
        technique,
        head,
        air,
        holdMs = 0,
        secondary = false,
    }) {
        const hit = this.#hits[this.#cursor];
        this.#cursor = (this.#cursor + 1) % this.#hits.length;
        hit.x = point.x;
        hit.y = point.y;
        hit.z = point.z;
        hit.clock = clock;
        hit.heavy = kind === 'heavy';
        hit.ko = ko;
        hit.break = broken || ko;
        hit.counter = !!counter;
        hit.head = head;
        hit.air = air;
        hit.push = technique === 'short' || technique === 'double' || technique === 'back';
        const lifeMs = ko
            ? SPLASH_MS.ko
            : broken
              ? SPLASH_MS.break
              : counter
                ? SPLASH_MS.counter
                : hit.heavy || air
                  ? SPLASH_MS.heavy
                  : SPLASH_MS.light;
        hit.life = lifeMs / 1000;
        hit.hold = Math.min(0.9, holdMs / lifeMs);
        hit.secondary = secondary;
        hit.red = red;
        hit.dx = incoming?.x ?? (red ? -1 : 1);
        hit.dy = incoming?.y ?? 0;
        hit.dz = incoming?.z ?? 0;
        hit.power = Math.max(0, Math.min(1, (speed ?? 4) / 8));
        hit.seed = Math.floor(clock * 120) + (red ? 13 : 0);
    }
    #clear() {
        if (!this.#dirty) return;
        this.#ctx.clearRect(0, 0, this.#canvas.width, this.#canvas.height);
        this.#dirty = false;
    }
    paintReplay(frame, clip, cut, reducedMotion) {
        this.#clear();
        const t = ((frame.clock - clip.hit) * 1000) / 145;
        if (cut !== 1 || t < 0 || t >= 1) return;
        const scene = this.#scene;
        const { x, y, z } = clip.impact;
        const p = scene.worldToScreenInto(x, y, z, this.#point);
        const red = (clip.attacker === 'opponent') !== !!frame.redSeat;
        const ctx = this.#ctx;
        const radius = scene.pixelsPerMeter * (0.28 + t * 0.44);
        ctx.save();
        ctx.scale(this.#canvas.width / scene.width, this.#canvas.height / scene.height);
        ctx.translate(p.x, p.y);
        ctx.scale(radius, radius);
        // Keep the centre clear so the foot and the actual contact stay visible.
        ImpactArt.paint(ctx, { red, break: true }, reducedMotion ? t : t * t, 0, true);
        ctx.restore();
        this.#dirty = true;
    }
    paint(frame, reducedMotion) {
        this.#clear();
        const clock = frame.clock;
        const scene = this.#scene;
        if (frame.match?.phase === 'result' || frame.demo) {
            this.reset();
            return;
        }
        let active = false;
        const ring = frame.match?.ring;
        if (reducedMotion) {
            this.#launchedBlue.reset();
            this.#launchedRed.reset();
            this.#blue.reset();
            this.#red.reset();
        } else {
            const blue = this.#blue.sample(frame.redSeat ? frame.opponent : frame, clock);
            const red = this.#red.sample(frame.redSeat ? frame : frame.opponent, clock);
            active = blue || red;
            if (ring) {
                const flyingBlue = this.#launchedBlue.sample(frame, frame.opponent, clock, ring.playerFalling);
                const flyingRed = this.#launchedRed.sample(frame.opponent, frame, clock, ring.opponentFalling);
                active ||= flyingBlue || flyingRed;
            }
        }
        for (const hit of this.#hits) {
            if (clock - hit.clock >= (reducedMotion ? SPLASH_MS.reduced / 1000 : hit.life)) hit.clock = -Infinity;
            else if (hit.clock <= clock) active = true;
        }
        const wood = frame.boards?.last;
        const cracking = BoardEffects.active(wood, clock, reducedMotion);
        if (!active && !cracking) return;

        const ctx = this.#ctx,
            canvas = this.#canvas;
        const dpr = Math.min(1.6, devicePixelRatio);
        const width = Math.round(scene.width * dpr),
            height = Math.round(scene.height * dpr);
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
        const origin = scene.worldToScreenInto(0, 0, 0, this.#point).x;
        const dx = scene.worldToScreenInto(1, 0, 0, this.#point).x - origin;
        const unit =
            frame.boards?.moving || ring
                ? Math.hypot(dx, scene.worldToScreenInto(0, 0, 1, this.#point).x - origin)
                : Math.abs(dx);
        ctx.save();
        ctx.scale(dpr, dpr);
        if (!reducedMotion) {
            if (ring) {
                this.#launchedBlue.paint(ctx, scene, unit, !!frame.redSeat);
                this.#launchedRed.paint(ctx, scene, unit, !frame.redSeat);
            }
            this.#blue.paint(ctx, scene, clock, unit, false);
            this.#red.paint(ctx, scene, clock, unit, true);
        }
        if (cracking) {
            ctx.save();
            this.#boards.paint(ctx, scene, wood, clock, unit, reducedMotion);
            ctx.restore();
        }
        for (const hit of this.#hits) {
            const t = (clock - hit.clock) / (reducedMotion ? SPLASH_MS.reduced / 1000 : hit.life);
            if (t < 0 || t >= 1) continue;
            const p = scene.worldToScreenInto(hit.x, hit.y, hit.z, this.#point);
            const tip = scene.worldToScreenInto(hit.x + hit.dx, hit.y + hit.dy, hit.z + hit.dz, this.#tip);
            const reach =
                unit *
                (hit.ko ? 0.94 : hit.break ? 0.76 : hit.counter ? 0.68 : hit.heavy || hit.air ? 0.56 : 0.39) *
                (0.82 + 0.26 * hit.power);
            ctx.save();
            ctx.translate(p.x, p.y);
            if (!reducedMotion && !hit.secondary && (hit.break || hit.counter))
                ImpactArt.focus(ctx, hit, t, p, scene.width, scene.height);
            ctx.scale(reach, reach);
            const angle = Math.atan2(tip.y - p.y, tip.x - p.x);
            ImpactArt.paint(ctx, hit, t, angle, reducedMotion);
            ctx.restore();
        }
        ctx.restore();
        this.#dirty = true;
    }
}
