import { MathUtils, Vector3 } from 'three';

// Orthographic screen axes. Pick both shots together, keeping the attack on
// the same side of the screen even when the loser goes over the far lip.
export class ReplayCamera {
    #shots;
    #edge;
    #lockAt;
    #foot;
    #blade;
    #opponentAttacks;
    #relative = new Vector3();

    constructor(clip) {
        const { frames, hit, finish, attacker, impact } = clip;
        this.#opponentAttacks = attacker === 'opponent';
        const nearest = (clock) =>
            frames.reduce((a, b) => (Math.abs(a.clock - clock) < Math.abs(b.clock - clock) ? a : b));
        const contact = nearest(hit);
        const target = this.#target(contact);
        const source = this.#source(contact);
        const feet = source.parts;
        const point = new Vector3().copy(impact);
        this.#blade = !!(source.hand && source.tip);
        this.#foot = point.distanceToSquared(feet[5][0]) < point.distanceToSquared(feet[8][0]) ? 5 : 8;
        const axis = new Vector3().subVectors(target.parts[0][0], source.parts[0][0]).setY(0);
        if (axis.lengthSq() < 0.01) axis.subVectors(point, source.parts[1][0]).setY(0);
        if (axis.lengthSq() < 0.01) axis.set(1, 0, 0);
        axis.normalize();
        if (clip.ring) {
            const fall = this.#target(nearest(finish));
            this.#edge = new Vector3().copy(fall.parts[0][0]).setY(0).setLength(contact.match.ring.radius);
            // Let the athlete fall past the ledge. Chasing the pelvis all the
            // way down continually widens the shot and prevents a clean exit.
            this.#lockAt = finish + 0.14;
        }
        const normal = new Vector3(-axis.z, 0, axis.x);
        const approaching = this.#source(nearest(hit - 0.08));
        const approach = this.#blade ? approaching.tip : approaching.parts[this.#foot][0];
        const candidates = [];
        for (const side of [1, -1]) {
            for (const angle of [-0.16, 0.16]) {
                const wide = ReplayCamera.#shot(normal, axis, side, angle, this.#edge ? 0.68 : 0.32);
                for (const bearing of [-0.91, -0.6, 0.6, 0.91]) {
                    if (Math.abs(bearing - angle) < 0.55) continue;
                    const close = ReplayCamera.#shot(normal, axis, side, bearing, 0.19);
                    const outside = this.#edge ? close.eye.dot(this.#edge) / this.#edge.length() : 0;
                    if (this.#edge && outside < 0.1) continue;
                    let score = this.#visibility(contact, point, close) + 0.4 * this.#visibility(contact, point, wide);
                    // Favour a leg moving across the screen over a foreshortened kick.
                    score += Math.abs(close.right.dot(this.#relative.subVectors(point, approach)));
                    if (this.#edge) score += outside - wide.eye.dot(this.#edge) / this.#edge.length();
                    else score += wide.eye.z + close.eye.z * 0.25;
                    candidates.push({ wide, close, score });
                }
            }
        }
        const best = candidates.reduce((a, b) => (a.score > b.score ? a : b));
        this.#shots = [best.wide, best.close];
        for (const [cut, shot] of this.#shots.entries()) {
            const from = cut ? clip.closeStart : clip.start;
            const to = cut ? Math.min(clip.end, (this.#lockAt ?? Infinity) + 0.24) : clip.wideEnd;
            // Keep the wide establishing view locked. Window the second shot
            // around each recorded pose so the pan anticipates a fast fall.
            shot.keys = frames
                .filter((f) => f.clock >= from - 0.001 && f.clock <= to + 0.001)
                .map((f) => this.#bounds(f, shot, cut, (f.clock - hit) * 1000, point));
        }
    }
    #source(f) {
        return this.#opponentAttacks ? f.opponent : f;
    }
    #target(f) {
        return this.#opponentAttacks ? f : f.opponent;
    }
    static #shot(normal, axis, side, bearing, elevation) {
        const eye = normal
            .clone()
            .multiplyScalar(side * Math.cos(bearing))
            .addScaledVector(axis, Math.sin(bearing))
            .setY(elevation)
            .normalize();
        const right = new Vector3(eye.z, 0, -eye.x).normalize();
        return { eye, right, up: new Vector3().crossVectors(eye, right) };
    }
    #visibility(f, point, shot) {
        let score = 0;
        for (const fighter of [f, f.opponent]) {
            for (const i of [0, 1, 2, 11, 14]) {
                const rel = this.#relative.subVectors(fighter.parts[i][0], point);
                if (rel.dot(shot.eye) <= 0) continue;
                const separation = Math.hypot(rel.dot(shot.right), rel.dot(shot.up));
                score -= Math.max(0, 1 - separation / (i > 2 ? 0.12 : 0.24)) * 4;
            }
        }
        return score;
    }
    #bounds(f, shot, cut, ageMs, point) {
        let left = Infinity,
            right = -Infinity,
            top = -Infinity,
            bottom = Infinity;
        const include = (p, r = 0.17) => {
            const x = shot.right.dot(p),
                y = shot.up.dot(p);
            left = Math.min(left, x - r);
            right = Math.max(right, x + r);
            bottom = Math.min(bottom, y - r);
            top = Math.max(top, y + r);
        };
        const source = this.#source(f),
            target = this.#target(f);
        for (const fighter of [source, target]) {
            if (this.#blade && (!cut || ageMs <= 150) && fighter.hand && fighter.tip) {
                include(fighter.hand, 0.12);
                include(fighter.tip, 0.12);
            }
            for (const [i, [p]] of fighter.parts.entries()) {
                if (cut) {
                    // Follow a falling athlete below the lip. For an indoor KO,
                    // widen out to keep the winner's silhouette above the fall.
                    if (this.#edge && fighter === source && ageMs > 150) continue;
                    if (
                        ageMs <= 150 &&
                        i > 2 &&
                        !(fighter === source && (this.#blade ? i >= 9 : i === this.#foot || i === this.#foot - 1))
                    )
                        continue;
                }
                include(p, i === 2 ? 0.28 : 0.17);
            }
        }
        if (Math.abs(ageMs) < 120) include(point, 0.24);
        if (this.#edge && (!cut || ageMs > 150)) include(this.#edge, 0.25);
        return { clock: f.clock, x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: top - bottom };
    }
    frame(clock, cut, aspect, focus, offset) {
        if (cut && this.#edge) clock = Math.min(clock, this.#lockAt);
        const { eye, right, up, keys } = this.#shots[cut];
        let x = 0,
            y = 0,
            w = 0,
            h = 0,
            total = 0;
        for (const key of keys) {
            const distanceMs = Math.abs(key.clock - clock) * 1000;
            const weight = cut ? 1 - MathUtils.smoothstep(distanceMs, 0, 230) : 1;
            total += weight;
            x += key.x * weight;
            y += key.y * weight;
        }
        if (!total) throw new Error('Missing replay camera samples');
        x /= total;
        y /= total;
        for (const key of keys) {
            const distanceMs = Math.abs(key.clock - clock) * 1000;
            const weight = cut ? 1 - MathUtils.smoothstep(distanceMs, 35, 240) : 1;
            w = Math.max(w, (key.w + 2 * Math.abs(key.x - x)) * weight);
            h = Math.max(h, (key.h + 2 * Math.abs(key.y - y)) * weight);
        }
        const height = Math.max(cut ? 1.65 : 2.9, w / (0.9 * aspect), h / 0.81);
        if (!Number.isFinite(height)) throw new Error('Invalid replay camera bounds');
        focus
            .copy(right)
            .multiplyScalar(x)
            .addScaledVector(up, y + height * 0.04);
        offset.copy(eye).multiplyScalar(11);
        return height;
    }
}
