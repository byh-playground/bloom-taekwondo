// Fan out coincident fractures only in presentation. Never lead the actual board contact.
export function fractureTime(last, index) {
    return Math.max(last.marks[index].time, last.time + 0.019 * index);
}

const TAU = Math.PI * 2;
const clamp = (v) => Math.min(1, Math.max(0, v));
const noise = (i) => {
    const a = Math.imul(i ^ 0x339dfc3b, 0x21f0aaad);
    return (Math.imul(a ^ (a >>> 15), 0x735a2d97) >>> 0) / 4294967296;
};

// Each attempt has a single front-plate impact, a moving split line and one landing tail.
// Confirmations can arrive twice (or skip a few layers between two presented poses).
export class BoardCues {
    #last;
    #heard = 0;
    #finished = false;
    #pan = 0;
    reset() {
        this.#last = undefined;
        this.#heard = 0;
        this.#finished = false;
    }
    contact(last, sound, pan) {
        if (!last || last.id < this.#last?.id) return false;
        if (last.id === this.#last?.id) {
            if (last.score >= this.#last.score && !this.#last.finished) this.#last = last;
            return false;
        }
        this.reset();
        this.#last = last;
        this.#pan = pan;
        sound.play('woodFlex', 0.95, pan);
        return true;
    }
    advance(clock, sound) {
        const last = this.#last;
        if (!last || this.#finished || clock < last.time) return;
        if (clock - last.time > 0.55) {
            this.#finished = true;
            return;
        }
        const before = this.#heard;
        while (this.#heard < last.score && clock >= fractureTime(last, this.#heard)) this.#heard++;
        const added = this.#heard - before;
        if (added) {
            // A low frame rate still gets separate transients inside one pre-baked voice.
            const gain = before ? 0.63 : 0.91;
            sound.play(added > 2 ? 'woodCascade' : added === 2 ? 'woodDouble' : 'woodCrack', gain, this.#pan);
        }
        if (!last.finished || this.#heard < last.score) return;
        this.#finished = true;
        if (!last.score) return;
        const clear = last.score === last.total;
        sound.play(
            clear ? 'woodClear' : last.record ? 'woodRecord' : 'woodChips',
            0.53 + 0.41 * (last.score / last.total),
            this.#pan,
        );
        return clear;
    }
}

// The scene owns the two large halves. These little slivers launch from the
// individual world contacts and are reprojected when the camera follows a kick.
export class BoardEffects {
    #point = {};
    #tip = {};
    static active(last, clock, reduced) {
        if (!last || clock < last.time) return false;
        const end = last.score ? fractureTime(last, last.score - 1) : last.time;
        return clock < end + (reduced ? 0.14 : 0.54);
    }
    paint(c, scene, last, clock, unit, reduced) {
        const age = clock - last.time;
        const { point, score, total } = last;
        const first = scene.worldToScreenInto(point.x, point.y, point.z, this.#point);
        let angle = 0;
        const yaw = last.center?.yaw;
        if (yaw !== undefined) {
            const tip = scene.worldToScreenInto(point.x + Math.cos(yaw), point.y, point.z - Math.sin(yaw), this.#tip);
            angle = Math.atan2(tip.y - first.y, tip.x - first.x);
        }
        if (!score || reduced) {
            // A flex that didn't split the board must not shed wood.
            const t = clamp(age / 0.14);
            if (t >= 1) return;
            c.save();
            c.translate(first.x, first.y);
            c.scale(unit, unit);
            c.globalAlpha = (1 - t) * 0.94;
            c.strokeStyle = score ? '#ffdb67' : '#fff4da';
            c.lineWidth = 0.021;
            c.beginPath();
            const r = reduced ? 0.135 : 0.1 + 0.17 * t;
            c.ellipse(0, 0, r * 0.55, r, angle, 0, TAU);
            c.stroke();
            c.restore();
            return;
        }
        for (let i = 0; i < score; i++) {
            const elapsed = clock - fractureTime(last, i);
            if (elapsed < 0) break;
            if (elapsed >= 0.54) continue;
            const mark = last.marks[i];
            const p = scene.worldToScreenInto(mark.x, mark.y, mark.z, this.#point);
            const seed = last.id * 149 + i * 59;
            const finish = i === total - 1;
            c.save();
            c.translate(p.x, p.y);
            c.scale(unit, unit);
            if (i === 0 || finish) {
                c.save();
                c.rotate(angle);
                this.#wave(c, elapsed, finish, seed);
                this.#jet(c, elapsed, finish, seed);
                c.restore();
            }
            this.#splinters(c, elapsed, seed, i === 0 ? 14 : finish ? 17 : 6, angle);
            if (last.record && last.finished && i === score - 1) this.#glints(c, elapsed, seed);
            c.restore();
        }
    }
    // The outflow runs past the back of the rack. Open a clear hole around
    // the impact almost immediately so the unbroken board stays readable.
    #jet(c, age, clear, seed) {
        const t = age / (clear ? 0.31 : 0.222);
        if (t >= 1) return;
        const f = 1 - t;
        const travel = 1 - f ** 3;
        c.save();
        const size = clear ? 1.43 : 1;
        c.scale(size, size * 0.86);
        c.translate(0.09 + travel * 0.41, 0);
        const glow = c.createRadialGradient(0.44, 0, 0, 0.44, 0, 0.79);
        glow.addColorStop(0, '#fff8b6');
        glow.addColorStop(0.38, '#ffb22db0');
        glow.addColorStop(1, '#ff741400');
        c.globalAlpha = 0.72 * f * f;
        c.fillStyle = glow;
        c.fillRect(-0.36, -0.8, 1.6, 1.6);
        for (let i = 0; i < 9; i++) {
            const angle = (i - 4) * 0.23 + (noise(seed + i) - 0.5) * 0.15;
            const reach = (i === 4 ? 1.59 : 0.64 + 0.72 * noise(seed + i + 8)) * (0.82 + travel * 0.36);
            const base = travel * (0.43 + noise(i + seed + 1) * 0.27);
            const width = f * (i === 4 ? 0.13 : i % 2 ? 0.067 : 0.038);
            const knee = base + 0.27 * (reach - base);
            c.save();
            c.rotate(angle);
            c.globalAlpha = clamp(1.65 * f);
            c.fillStyle = '#ff9b12';
            c.beginPath();
            c.moveTo(base, 0);
            c.lineTo(knee, -width);
            c.lineTo(reach * 0.73, -width * 0.53);
            c.lineTo(reach, 0);
            c.lineTo(knee + 0.13, width * 0.6);
            c.lineTo(knee - 0.05, width);
            c.closePath();
            c.fill();
            c.fillStyle = i % 2 ? '#fff4a4' : '#ffffff';
            c.beginPath();
            c.moveTo(base, 0);
            c.lineTo(knee + 0.042, -width * 0.62);
            c.lineTo(reach + 0.108 * f, 0);
            c.lineTo(knee, width * 0.41);
            c.fill();
            c.restore();
        }
        c.restore();
    }
    #wave(c, age, clear, seed) {
        const t = age / (clear ? 0.35 : 0.27);
        if (t >= 1) return;
        const fade = 1 - t;
        const spread = 1 - fade ** 3;
        const r = (0.15 + spread * 0.67) * (clear ? 1.32 : 1);
        // A split pressure rim leaves the stop mark and foot exposed.
        c.save();
        c.scale(clear ? 0.89 : 0.62, 1);
        c.rotate(-0.24 * t);
        for (let i = 0; i < 3; i++) {
            const a = -1.33 + (i * TAU) / 3;
            c.fillStyle = clear ? '#ffcd45' : '#ffa328';
            c.globalAlpha = clamp(1.3 * fade);
            c.beginPath();
            c.arc(0, 0, r, a, a + 1.61);
            c.arc(0, 0, r - 0.068 * fade, a + 1.61, a + 0.5, true);
            c.fill();
            c.strokeStyle = '#fffacd';
            c.lineWidth = 0.026 * fade;
            c.beginPath();
            c.arc(0, 0, r + 0.025, a - 0.15, a + 1.25);
            c.stroke();
        }
        c.restore();
        const flash = clamp(1 - age / 0.1);
        if (!flash) return;
        const glow = c.createRadialGradient(0, 0, 0, 0, 0, 0.59);
        glow.addColorStop(0, '#fffde2');
        glow.addColorStop(0.24, '#ffdd66bd');
        glow.addColorStop(1, '#ff8e1400');
        c.globalAlpha = 0.86 * flash;
        c.fillStyle = glow;
        c.fillRect(-0.6, -0.6, 1.2, 1.2);
        for (let i = 0; i < 11; i++) {
            const direction = ((i + noise(seed + i) * 0.61) * TAU) / 11;
            const x = Math.cos(direction),
                y = Math.sin(direction);
            const len = 0.25 + noise(seed + i + 14) * 0.52;
            const base = 0.04 + 0.16 * (1 - flash),
                w = 0.015 + 0.019 * flash;
            c.globalAlpha = flash;
            c.fillStyle = i % 3 === 0 ? '#ffc444' : '#fffedd';
            c.beginPath();
            c.moveTo(x * base - y * w, y * base + x * w);
            c.lineTo(x * len, y * len);
            c.lineTo(x * base + y * w, y * base - x * w);
            c.fill();
        }
    }
    #splinters(c, age, seed, count, bearing) {
        const nx = Math.cos(bearing),
            ny = Math.sin(bearing);
        for (let j = 0; j < count; j++) {
            const k = seed + j * 7;
            const t = age / (0.19 + noise(k) * 0.35);
            if (t >= 1) continue;
            const width = 0.022 + 0.029 * noise(k + 2);
            const size = 0.074 + 0.13 * noise(k + 3);
            const speed = 0.52 + 1.05 * noise(k + 4);
            const along = (j % 5 === 0 ? -1 : 1) * speed * (1 - (1 - t) ** 3);
            const across = (noise(k + 5) - 0.63) * speed * (1 - (1 - t) ** 4);
            const x = along * nx - across * ny;
            const y = along * ny + across * nx + age * age * 4.905;
            c.globalAlpha = clamp((1 - t) * 2.2);
            if (j % 3 === 0) {
                c.fillStyle = '#fffea5';
                c.fillRect(x, y, width, width);
                continue;
            }
            const angle = noise(k + 6) * TAU + (j % 2 ? -1 : 1) * age * (10 + noise(k + 1) * 18);
            const dx = Math.cos(angle),
                dy = Math.sin(angle);
            c.beginPath();
            c.moveTo(x, y);
            c.lineTo(x + dx * size * 0.83 - dy * width, y + dy * size * 0.83 + dx * width);
            c.lineTo(x + dx * size, y + dy * size);
            c.lineTo(x + dy * width * 0.6, y - dx * width * 0.6);
            c.closePath();
            c.fillStyle = j % 2 ? '#ffb532' : '#ffdf7c';
            c.fill();
            c.lineWidth = 0.012;
            c.strokeStyle = '#713717';
            c.stroke();
            c.beginPath();
            c.moveTo(x, y);
            c.lineTo(x + dx * size, y + dy * size);
            c.lineWidth = 0.013;
            c.strokeStyle = '#fffdea';
            c.stroke();
        }
    }
    #glints(c, age, seed) {
        for (let i = 0; i < 7; i++) {
            const t = (age - 0.065 - i * 0.018) / 0.26;
            if (t < 0 || t > 1) continue;
            const phase = Math.sin(t * Math.PI);
            const a = (i * TAU) / 7 + noise(seed + i) * 0.46;
            const r = 0.45 + 0.47 * noise(seed + i + 9) + t * 0.18;
            const x = r * Math.cos(a),
                y = r * Math.sin(a) - 0.25 * t;
            const w = 0.035 * phase,
                h = 0.09 * phase;
            c.globalAlpha = phase;
            c.fillStyle = '#ffed86';
            c.beginPath();
            c.moveTo(x - w, y);
            c.quadraticCurveTo(x, y, x, y - h);
            c.quadraticCurveTo(x, y, x + w, y);
            c.quadraticCurveTo(x, y, x, y + h);
            c.quadraticCurveTo(x, y, x - w, y);
            c.fill();
        }
    }
}
