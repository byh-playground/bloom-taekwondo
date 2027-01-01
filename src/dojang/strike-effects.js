import { CliffTrace } from './cliff-trace.js';
import { BoardEffects } from './board-effects.js';
import { KickTrace } from './kick-trace.js';
import { ImpactArt } from './impact-art.js';
import { ImpactParticles } from './impact-particles.js';

const SPLASH_MS = { ko: 410, break: 340, counter: 300, heavy: 270, light: 215, reduced: 135 };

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
    #particles = new ImpactParticles();

    constructor(canvas, scene) {
        this.#canvas = canvas;
        this.#ctx = canvas.getContext('2d');
        this.#scene = scene;
    }
    reset() {
        this.#particles.reset();
        this.#launchedBlue.reset();
        this.#launchedRed.reset();
        this.#blue.reset();
        this.#red.reset();
        for (const hit of this.#hits) hit.clock = -Infinity;
        this.#cursor = 0;
        this.#clear();
    }
    hit(
        {
            point,
            kind,
            speed,
            broken,
            ko,
            decisive,
            red,
            clock,
            incoming,
            counter,
            technique,
            id,
            air,
            head,
            secondary = false,
        },
        motionClock = clock,
        away = false,
        reduced = false,
    ) {
        const hit = this.#hits[this.#cursor];
        this.#cursor = (this.#cursor + 1) % this.#hits.length;
        hit.x = point.x;
        hit.y = point.y;
        hit.z = point.z;
        hit.clock = clock;
        hit.heavy = kind === 'heavy';
        hit.ko = ko;
        hit.decisive = !!(ko || decisive);
        hit.break = broken || ko;
        hit.counter = !!counter;
        hit.id = id;
        hit.air = air;
        hit.head = !!head;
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
        hit.secondary = secondary;
        hit.red = red;
        hit.dx = incoming?.x ?? (red ? -1 : 1);
        hit.dy = incoming?.y ?? 0;
        hit.dz = incoming?.z ?? 0;
        hit.power = Math.max(0, Math.min(1, (speed ?? 4) / 8));
        if (!reduced) this.#particles.emit(hit, motionClock, away);
    }
    #clear() {
        if (!this.#dirty) return;
        this.#ctx.clearRect(0, 0, this.#canvas.width, this.#canvas.height);
        this.#dirty = false;
    }
    sampleKicks(frame) {
        const blue = this.#blue.sample(frame.redSeat ? frame.opponent : frame, frame.clock);
        const red = this.#red.sample(frame.redSeat ? frame : frame.opponent, frame.clock);
        return blue || red;
    }
    paint(frame, reducedMotion, effectClock = frame.clock) {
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
            this.#particles.reset();
            this.#launchedBlue.reset();
            this.#launchedRed.reset();
            this.#blue.reset();
            this.#red.reset();
        } else {
            active = this.sampleKicks(frame);
            active = this.#particles.advance(clock, ring?.radius) || active;
            if (ring) {
                const flyingBlue = this.#launchedBlue.sample(frame, frame.opponent, clock, ring.playerFalling);
                const flyingRed = this.#launchedRed.sample(frame.opponent, frame, clock, ring.opponentFalling);
                active ||= flyingBlue || flyingRed;
            }
        }
        for (const hit of this.#hits) {
            if (effectClock - hit.clock >= (reducedMotion ? SPLASH_MS.reduced / 1000 : hit.life)) hit.clock = -Infinity;
            else if (hit.clock <= effectClock) active = true;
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
        const unit = Math.hypot(dx, scene.worldToScreenInto(0, 0, 1, this.#point).x - origin);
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
            const t = (effectClock - hit.clock) / (reducedMotion ? SPLASH_MS.reduced / 1000 : hit.life);
            if (t < 0 || t >= 1) continue;
            const p = scene.worldToScreenInto(hit.x, hit.y, hit.z, this.#point);
            if (!reducedMotion && (hit.secondary || !(hit.break || hit.counter))) continue;
            const reach = Math.min(
                scene.height * 0.27,
                unit *
                    (hit.ko ? 0.94 : hit.break ? 0.8 : hit.counter ? 0.72 : hit.heavy || hit.air ? 0.62 : 0.46) *
                    (0.87 + 0.24 * hit.power),
            );
            ctx.save();
            ctx.translate(p.x, p.y);
            if (reducedMotion) {
                ctx.scale(reach, reach);
                ImpactArt.marker(ctx, hit, t);
            } else ImpactArt.focus(ctx, hit, t, p, scene.width, scene.height);
            ctx.restore();
        }
        if (!reducedMotion) this.#particles.paint(ctx, scene, unit);
        ctx.restore();
        this.#dirty = true;
    }
}
