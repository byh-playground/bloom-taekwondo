import { Vector3 } from 'three';
import { Gestures } from './gestures.js';
export function controls(canvas, camera, enabled, reset) {
    const gestures = new Gestures(canvas, camera, enabled);
    const keys = new Set();
    addEventListener('keydown', (e) => {
        if (!enabled()) return;
        if (e.target instanceof HTMLButtonElement && e.code === 'Space') return;
        if (e.code === 'Space') e.preventDefault();
        keys.add(e.code);
        if (e.code === 'KeyR' && !e.repeat) reset();
    });
    addEventListener('keyup', (e) => keys.delete(e.code));
    // The turn pad also steers when dragged, leaving the other thumb free to aim.
    const stick = { x: 0, y: 0, id: null };
    const stickEl = document.querySelector('#stick');
    const knobEl = document.querySelector('#knob');
    const turnEl = document.querySelector('#turn');
    let turnId = null;
    let originX, originY;
    function releaseStick() {
        stick.id = null;
        stick.x = stick.y = 0;
        knobEl.style.transform = '';
    }
    function releaseTurn() {
        turnId = null;
        turnEl.classList.remove('on');
    }
    function clear() {
        keys.clear();
        gestures.clear();
        releaseStick();
        releaseTurn();
    }
    addEventListener('blur', clear);
    for (const pad of [stickEl, turnEl]) {
        pad.addEventListener('contextmenu', (e) => e.preventDefault());
        pad.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            if (!enabled()) return;
            if (pad === turnEl) {
                if (turnId !== null) return;
                turnId = e.pointerId;
                turnEl.classList.add('on');
            } else if (stick.id !== null) return;
            pad.setPointerCapture(e.pointerId);
            if (stick.id !== null) return;
            stick.id = e.pointerId;
            const r = pad.getBoundingClientRect();
            originX = pad === turnEl ? e.clientX : r.left + r.width / 2;
            originY = pad === turnEl ? e.clientY : r.top + r.height / 2;
        });
        pad.addEventListener('pointermove', (e) => {
            if (e.pointerId !== stick.id) return;
            const dx = e.clientX - originX;
            const dy = e.clientY - originY;
            const radius = Math.max(stickEl.clientWidth / 2, Math.hypot(dx, dy));
            stick.x = dx / radius;
            stick.y = dy / radius;
            knobEl.style.transform = `translate(${stick.x * 34}px, ${stick.y * 34}px)`;
        });
        const release = (e) => {
            if (e.pointerId === stick.id) releaseStick();
            if (e.pointerId === turnId) releaseTurn();
        };
        for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(event, release);
    }

    function sample(sign) {
        const move = new Vector3();
        if (keys.has('KeyW') || keys.has('ArrowUp')) move.z -= 1;
        if (keys.has('KeyS') || keys.has('ArrowDown')) move.z += 1;
        if (keys.has('KeyA') || keys.has('ArrowLeft')) move.x -= 1;
        if (keys.has('KeyD') || keys.has('ArrowRight')) move.x += 1;
        move.x += stick.x;
        move.z += stick.y;
        if (move.lengthSq() > 1) move.normalize();

        return gestures.sample(move, keys.has('Space') || turnId !== null, sign);
    }
    return { gestures, sample, clear };
}
