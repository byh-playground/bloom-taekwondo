import { Vector3 } from 'three';
import { startHook, hookCommand } from './foot-aim.js';

const sides = ['left', 'right'];
const ring = (key) => document.getElementById(key);
function position(el, p) {
    el.style.left = p.x + 'px';
    el.style.top = p.y + 'px';
}

// Use the same projected landmarks for touch selection, highlights and mouse aim.
export class Gestures {
    constructor(canvas, match, camera) {
        this.match = match;
        this.camera = camera;
        this.clear();
        canvas.addEventListener('contextmenu', (e) => e.preventDefault());
        canvas.addEventListener('pointerdown', (e) => {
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
        const blue = this.match.opponent;
        const p = new Vector3().copy(key === 'chest' ? blue.bodies[1].translation() : blue.footPosition(key));
        if (key !== 'chest') p.lerp(blue.bodies[key === 'right' ? 4 : 7].translation(), 0.38);
        p.project(this.camera);
        return { x: ((1 + p.x) * innerWidth) / 2, y: ((1 - p.y) * innerHeight) / 2 };
    }
    track(e, down) {
        const mouse = e.pointerType === 'mouse';
        const x = e.clientX,
            y = e.clientY,
            id = e.pointerId;
        const distance = (key) => {
            const p = this.point(key);
            return Math.hypot(p.x - x, p.y - y);
        };
        const target = distance('left') < distance('right') ? 'left' : 'right';
        this.hover = mouse && distance(target) < 48 ? target : null;
        if (!down && this.hand?.id !== id && this.leg?.id !== id) return;
        const lower = y > (this.point('chest').y + this.point(target).y) / 2;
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
        if (wantsLeg && !this.leg) this.leg = { ...origin, hook: startHook(this.match, target), touched: false };
        // With both mouse buttons down, keep the arm load while steering the leg.
        const g = this.leg?.id === id ? this.leg : this.hand?.id === id ? this.hand : null;
        if (g) {
            g.dx = x - g.x;
            g.dy = y - g.y;
        }
    }
    tick(move, turn) {
        const { player } = this.match;
        if (player.down || player.recovering) this.clear();
        const scale = Math.min(110, innerHeight * 0.16, innerWidth * 0.18);
        const view = this.camera.getWorldDirection(new Vector3());
        const yaw = Math.atan2(-view.x, -view.z);
        const vector = (x, z) => new Vector3(x, 0, z).divideScalar(scale).applyAxisAngle(new Vector3(0, 1, 0), yaw);
        const pull = this.hand ? vector(this.hand.dx, this.hand.dy).clampLength(0, 1) : null;
        const cmd = { move, turn, pull, aim: {}, kick: null };
        if (this.leg) {
            const g = this.leg;
            const drag = vector(g.dx, Math.max(0, g.dy)).multiplyScalar(0.55).clampLength(0, 0.65);
            drag.y = Math.min(0.85, Math.max(0, (-g.dy / scale) * 0.55));
            const result = hookCommand(this.match, g.hook, drag);
            if (!move.lengthSq() && result.step) move.copy(result.step);
            g.touched ||= result.contact;
            if (result.contact) g.lastContact = this.match.time;
            g.swept ||= !g.hook.fired && g.touched && Math.hypot(drag.x, drag.z) > 0.14;
            Object.assign(cmd, result);
        }
        return cmd;
    }
    draw(stage) {
        const selected = this.leg?.hook.targetSide;
        for (const key of ['chest', ...sides]) {
            const el = ring(key);
            const active = key === 'chest' ? !!this.hand : selected === key;
            const hint =
                key === 'chest' ? stage === 1 : !selected && (stage === 2 || stage === 3 || this.hover === key);
            el.hidden = !(active || hint);
            if (el.hidden) continue;
            position(el, this.point(key));
            el.classList.toggle('active', active);
            el.classList.toggle('touching', key === selected && this.match.time - this.leg.lastContact < 0.25);
        }
        const arrow = ring('direction');
        const g = this.leg ?? this.hand;
        arrow.hidden = !g || Math.hypot(g.dx, g.dy) < 10;
        if (!arrow.hidden) {
            position(arrow, this.point(selected ?? 'chest'));
            arrow.style.width = Math.min(95, Math.hypot(g.dx, g.dy)) + 'px';
            arrow.style.transform = 'rotate(' + Math.atan2(g.dy, g.dx) + 'rad)';
        }
    }
}
