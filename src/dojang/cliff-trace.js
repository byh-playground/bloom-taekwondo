// Store world positions, so camera follow and hit shake cannot create a trail
// on a stationary fighter. A jump or dash alone does not start a launch.
export class CliffTrace {
    #hits = 0;
    #until = -Infinity;
    #path = [];
    #from = {};
    #to = {};

    reset() {
        this.#hits = 0;
        this.#until = -Infinity;
        this.#path.length = 0;
    }
    sample(body, attacker, clock, falling) {
        if (attacker.hits > this.#hits) {
            this.#hits = attacker.hits;
            this.#until = clock + 0.72;
            this.#path.length = 0;
        }
        const path = this.#path;
        if (!falling && clock > this.#until) {
            path.length = 0;
            return false;
        }
        while (path.length && clock - path[0].time > 0.15) path.shift();
        const tip = path.at(-1);
        if (!tip || clock - tip.time >= 0.012) {
            const { x, y, z } = body.parts[1][0];
            path.push({ x, y, z, time: clock });
        }
        return path.length > 1;
    }
    paint(ctx, scene, unit, red) {
        const path = this.#path;
        if (path.length < 2) return;
        const a = path[0],
            b = path.at(-1);
        const speed = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / (b.time - a.time);
        const intensity = Math.min(1, (speed - 2.35) / 3.5);
        if (intensity <= 0) return;
        const from = scene.worldToScreenInto(a.x, a.y, a.z, this.#from);
        const to = scene.worldToScreenInto(b.x, b.y, b.z, this.#to);
        const dx = to.x - from.x,
            dy = to.y - from.y;
        const distance = Math.hypot(dx, dy);
        if (distance < unit * 0.2) return;
        ctx.save();
        ctx.translate(to.x, to.y);
        ctx.rotate(Math.atan2(dy, dx));
        ctx.scale(unit, unit);
        const span = Math.min(1.72, (distance / unit) * 1.55);
        // Split the slipstream above and below the jacket, leaving the body readable.
        for (let i = 0; i < 6; i++) {
            const side = i % 2 ? 1 : -1;
            const spread = 0.23 + 0.041 * i;
            const nose = -0.12 - 0.06 * (i % 3);
            const tail = nose - span * (0.68 + 0.26 * Math.sin(1.2 + i * 9));
            ctx.globalAlpha = intensity * (1 - i * 0.08);
            ctx.fillStyle = i % 3 === 0 ? (red ? '#ff925b' : '#6beaff') : '#fffbd9';
            ctx.beginPath();
            ctx.moveTo(tail, side * (spread + 0.13));
            ctx.quadraticCurveTo(nose - 0.24, side * (spread + 0.014), nose, side * spread);
            ctx.quadraticCurveTo(nose - 0.18, side * (spread + 0.077), tail, side * (spread + 0.13));
            ctx.fill();
        }
        ctx.restore();
    }
}
