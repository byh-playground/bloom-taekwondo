import { Vector3 } from 'three';

const sides = ['left', 'right'];
const movement = ['D', 'D + S', 'S', 'S + A', 'A', 'A + W', 'W', 'W + D'];
const arrows = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'];

function gapPoint(left, right) {
    const mid = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
    // If the ankles project onto one another, keep a separate touch
    // target just above them, between the knees.
    if (Math.hypot(left.x - right.x, left.y - right.y) < 32) mid.y = Math.min(left.y, right.y) - 19;
    return mid;
}

const ring = (key) => document.getElementById(key);
function position(el, p) {
    el.style.left = p.x + 'px';
    el.style.top = p.y + 'px';
}

// Use the same projected landmarks for touch selection, highlights and mouse aim.
export class Gestures {
    constructor(canvas, camera, enabled) {
        this.enabled = enabled;
        this.camera = camera;
        this.mobile = matchMedia('(pointer:coarse)');
        this.clear();
        canvas.addEventListener('contextmenu', (e) => e.preventDefault());
        canvas.addEventListener('pointerdown', (e) => {
            if (!this.match || !this.enabled()) return;
            if (e.pointerType === 'mouse' && !(e.buttons & 3)) return;
            e.preventDefault();
            canvas.setPointerCapture(e.pointerId);
            this.track(e, true);
        });
        canvas.addEventListener('pointermove', (e) => this.track(e, false));
        for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
            canvas.addEventListener(event, (e) => {
                if (this.hand?.id === e.pointerId) this.hand = null;
                if (this.leg?.id === e.pointerId) this.leg = null;
            });
        }
        canvas.addEventListener('pointerleave', () => {
            this.hover = null;
        });
    }
    clear() {
        this.leg = null;
        this.hand = null;
        this.hover = null;
    }
    point(key) {
        if (key === 'inside') return gapPoint(this.point('left'), this.point('right'));
        const blue = this.match.opponent;
        if (key === 'player') {
            const p = new Vector3().copy(this.match.player.parts[1][0]).project(this.camera);
            return { x: ((1 + p.x) * innerWidth) / 2, y: ((1 - p.y) * innerHeight) / 2 };
        }
        const p = new Vector3().copy(key === 'chest' ? blue.parts[1][0] : blue.parts[key === 'right' ? 5 : 8][0]);
        if (key !== 'chest') p.lerp(blue.parts[key === 'right' ? 4 : 7][0], 0.38);
        p.project(this.camera);
        return { x: ((1 + p.x) * innerWidth) / 2, y: ((1 - p.y) * innerHeight) / 2 };
    }
    track(e, down) {
        if (!this.match || !this.enabled()) return;
        const mouse = e.pointerType === 'mouse';
        const x = e.clientX,
            y = e.clientY,
            id = e.pointerId;
        const left = this.point('left'),
            right = this.point('right');
        const distance = (p) => Math.hypot(p.x - x, p.y - y);
        const dl = distance(left),
            dr = distance(right);
        const span = Math.hypot(left.x - right.x, left.y - right.y);
        const gap = distance(gapPoint(left, right));
        const inside = gap <= Math.max(15, span * 0.27) && gap < Math.min(dl, dr);
        // Browser events may round a subpixel midpoint in either direction.
        const target = dl + (inside ? 1.5 : 0) < dr ? 'left' : 'right';
        this.hover = mouse && Math.min(dl, dr, gap) < 48 ? (inside ? 'inside' : target) : null;
        if (!down && this.hand?.id !== id && this.leg?.id !== id) return;
        const lower = inside || y > (this.point('chest').y + this.point(target).y) / 2;
        const wantsLeg = mouse ? e.buttons & 2 : down ? lower : this.leg?.id === id;
        const wantsHand = mouse ? e.buttons & 1 : down ? !lower : this.hand?.id === id;
        if (!wantsLeg && this.leg?.id === id) {
            this.leg = null;
            if (mouse && this.hand) {
                this.hand.x = x - this.hand.dx;
                this.hand.y = y - this.hand.dy;
            }
        }
        if (!wantsHand && this.hand?.id === id) this.hand = null;
        const origin = { x, y, id, dx: 0, dy: 0 };
        if (wantsHand && !this.hand) this.hand = { ...origin };
        if (wantsLeg && !this.leg)
            this.leg = { ...origin, hook: { targetSide: target, inside, start: this.match.time } };
        // With both mouse buttons down, keep the arm load while steering the leg.
        const g = this.leg?.id === id ? this.leg : this.hand?.id === id ? this.hand : null;
        if (g) {
            g.dx = x - g.x;
            g.dy = y - g.y;
        }
    }
    sample(move, turn, sign) {
        const scale = Math.min(110, innerHeight * 0.16, innerWidth * 0.18);
        const view = this.camera.getWorldDirection(new Vector3());
        const yaw = Math.atan2(-view.x, -view.z);
        const vector = (x, z) => new Vector3(x, 0, z).divideScalar(scale).applyAxisAngle(new Vector3(0, 1, 0), yaw);
        const pull = this.hand ? vector(this.hand.dx, this.hand.dy).clampLength(0, 1) : null;
        const cmd = {
            x: sign * move.x,
            z: sign * move.z,
            turn,
            px: sign * (pull?.x ?? 0),
            pz: sign * (pull?.z ?? 0),
            leg: 0,
            dx: 0,
            dy: 0,
            dz: 0,
        };
        if (this.leg) {
            const g = this.leg;
            const drag = vector(g.dx, Math.max(0, g.dy)).multiplyScalar(0.55).clampLength(0, 0.65);
            drag.y = Math.min(0.85, Math.max(0, (-g.dy / scale) * 0.55));
            cmd.leg = (g.hook.inside ? 2 : 0) + (g.hook.targetSide === 'left' ? 1 : 2);
            cmd.dx = drag.x * sign;
            cmd.dy = drag.y;
            cmd.dz = drag.z * sign;
        }
        return cmd;
    }
    legGuide(stage, ready) {
        const label = ring('leg-guide');
        const hook = this.leg?.hook;
        const block = this.match.hooked && hook && this.match.blockDirection;
        const lesson = stage !== null;
        const suggest = !lesson && !this.hand && !ready && this.match.gripped;
        label.hidden =
            (this.leg?.wasHooked &&
                !block &&
                (!this.match.opponent.upright || this.match.opponent.onMat || this.match.opponent.recovering)) ||
            !(hook || suggest) ||
            !!hook?.fired ||
            (lesson && stage !== 2 && stage !== 3);
        label.classList.toggle('lesson', lesson);
        if (label.hidden) return;
        const mobile = this.mobile.matches;
        label.classList.toggle('locked', !!block);
        const technique = (hook ? hook.inside : this.hover === 'inside') ? '안다리' : '밭다리';
        let message;
        if (block) {
            const octant = (Math.round((Math.atan2(block.z, block.x) * 4) / Math.PI) + 8) % 8;
            const action = mobile ? '스틱' : movement[octant];
            message = technique + ' · ' + action + ' ' + arrows[octant] + ' 밀기';
        } else if (hook) {
            message = technique + (this.match.time - hook.start > 1 ? ' · 손을 떼고 다시 걸어요' : ' · 발 넣는 중');
        } else if (this.hover) {
            message = technique + ' · 우클릭 유지';
        } else {
            message = (mobile ? '꾹 누르기' : '우클릭 유지') + '    ○ 밭다리   ◇ 안다리';
        }
        if (label.textContent !== message) label.textContent = message;
    }
    hide() {
        this.clear();
        this.match = null;
        for (const id of ['chest', 'left', 'right', 'inside', 'direction', 'leg-guide']) ring(id).hidden = true;
    }
    draw(stage, frame) {
        this.match = frame;
        if (frame.player.down || frame.player.recovering) this.clear();
        if (this.leg) {
            this.leg.hook.fired = frame.fired;
            this.leg.wasHooked ||= frame.hooked;
        }
        const ready = this.match.shoulderReady && !this.leg;
        const selected = this.match.opponent.onMat || this.match.opponent.recovering ? null : this.leg?.hook.targetSide;
        this.legGuide(stage, ready);
        const gap = ring('inside');
        gap.hidden = ready || !!this.hand || !!selected || !(stage === 2 || (stage === null && this.match.gripped));
        if (!gap.hidden) {
            position(gap, this.point('inside'));
            gap.classList.toggle('active', this.hover === 'inside');
        }
        for (const key of ['chest', ...sides]) {
            const el = ring(key);
            const active = key === 'chest' ? !!this.hand : selected === key;
            const hint =
                key === 'chest'
                    ? stage === 1 || ready
                    : !selected && (!gap.hidden || stage === 3 || this.hover === key);
            el.hidden = !(active || hint);
            if (el.hidden) continue;
            position(el, this.point(key));
            el.classList.toggle('active', active);
            el.classList.toggle('outer', key !== 'chest' && !selected && this.hover !== key);
            el.classList.toggle('touching', key === selected && this.match.hooked);
        }
        const arrow = ring('direction');
        const g = selected ? this.leg : this.hand;
        if (ready && (!g || Math.hypot(g.dx, g.dy) < 10)) {
            const dir = new Vector3()
                .copy(this.match.throwDirection)
                .applyQuaternion(this.camera.quaternion.clone().invert());
            const angle = Math.atan2(-dir.y, dir.x);
            const p = this.point('chest');
            arrow.hidden = false;
            position(arrow, { x: p.x + 20 * Math.cos(angle), y: p.y + 20 * Math.sin(angle) });
            arrow.style.width = '68px';
            arrow.style.transform = 'rotate(' + angle + 'rad)';
            return;
        }
        if (selected && this.match.hooked && this.match.blockDirection) {
            const dir = new Vector3()
                .copy(this.match.blockDirection)
                .applyQuaternion(this.camera.quaternion.clone().invert());
            const angle = Math.atan2(-dir.y, dir.x);
            const p = this.point('chest');
            arrow.hidden = false;
            position(arrow, { x: p.x + 18 * Math.cos(angle), y: p.y + 18 * Math.sin(angle) });
            arrow.style.width = '62px';
            arrow.style.transform = 'rotate(' + angle + 'rad)';
            return;
        }
        arrow.hidden = !g || Math.hypot(g.dx, g.dy) < 10;
        if (!arrow.hidden) {
            position(arrow, this.point(selected ?? 'chest'));
            arrow.style.width = Math.min(95, Math.hypot(g.dx, g.dy)) + 'px';
            arrow.style.transform = 'rotate(' + Math.atan2(g.dy, g.dx) + 'rad)';
        }
    }
}
