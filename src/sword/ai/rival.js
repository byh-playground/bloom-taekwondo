import { Stroke } from '../simulation/stroke.js';

export class Rival {
    plan = null;
    covering = false;
    counter = false;
    lastX = 0;
    lastY = 0;
    constructor(hz) {
        this.hz = hz;
    }
    choose(x, y, distance, counter) {
        // Aim away from the covered side. At distance favour vertical
        // clearance, up close favour reaching around the opponent's hand.
        const range = Math.max(-1, Math.min(1, (distance - 1.32) / 0.2));
        // Bias the opening across the previous swing to avoid repeating a line.
        const openX = -x * (1 - range * 0.42) + this.lastY * 0.5;
        const openY = -y * (1 + range * 0.42) - this.lastX * 0.5;
        const angle = Math.atan2(openY, openX);
        const dx = Math.cos(angle),
            dy = Math.sin(angle);
        const exposed = -(x * dx + y * dy);
        const heavy = !counter && distance > 1.26 && distance + 0.2 * exposed > 1.47;
        return { x: dx, y: dy, kind: heavy ? 'heavy' : 'light' };
    }
    reset() {
        this.plan = null;
        this.covering = false;
        this.counter = false;
    }
    blocked() {
        this.reset();
        this.counter = true;
    }
    step(player, blade, distance) {
        // Observe the weapon, never the opponent's cursor or queued input.
        const attack = player.attack;
        const phase = attack?.stroke?.phase;
        const threat =
            (phase === 'draw' || phase === 'swing') && !attack.hit && attack.age >= Math.round(this.hz * 0.155);
        if (threat && !this.counter) {
            this.plan = null;
            if (!this.covering || phase === 'draw') {
                const { x, y } = player.edgePosition();
                const scale = Stroke.guardSpan / Math.max(0.01, Math.hypot(x, y));
                blade.input('hover', { x: x * scale, y: y * scale });
                this.covering = true;
            }
            return;
        }
        this.covering = false;
        if (!this.plan) {
            const { x, y } = player.edgePosition();
            this.plan = this.choose(x, y, distance, this.counter);
            blade.input('hover', this.plan);
            this.wait = Math.round((this.counter ? 0.42 : 0.22) * this.hz);
        }
        if (this.wait > 0) this.wait--;
        if (this.wait || distance > 1.38 || !Stroke.outside(blade.pose)) return;
        blade.input(this.plan.kind);
        if (!blade.attack) return;
        this.lastX = this.plan.x;
        this.lastY = this.plan.y;
        this.reset();
    }
}
