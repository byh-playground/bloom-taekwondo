// BLOOM Judo mockup entry: rendering, input and HUD only. All movement,
// balance, grip force and falling come from the taekwondo active ragdoll
// simulation in ./sim.js (PhysicalRig + trained footwork/reaction nets).
import * as THREE from 'three';
import { JudoMatch, READY, HZ, TUNING } from './sim.js';
import { DobokGeometry } from '../dojang/dobok.js';

await READY;

const canvas = document.querySelector('#view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a2436);
scene.fog = new THREE.Fog(0x1a2436, 9, 20);
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 60);

scene.add(new THREE.HemisphereLight(0xdfeaff, 0x4a3b28, 0.95));
const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
sun.position.set(3.5, 6, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -5;
sun.shadow.camera.right = 5;
sun.shadow.camera.top = 5;
sun.shadow.camera.bottom = -5;
scene.add(sun);
const rim = new THREE.DirectionalLight(0x7fb4ff, 0.7);
rim.position.set(-4, 3, -5);
scene.add(rim);

// Tatami: green contest area, red danger border, wooden surround.
function box(w, h, d, color, x, y, z, rough = 0.9) {
    const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshStandardMaterial({ color, roughness: rough }),
    );
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
}
box(16, 0.1, 16, 0x6b4a2f, 0, -0.16, 0);
box(7.6, 0.12, 7.6, 0xb8443c, 0, -0.06, 0);
box(6.4, 0.13, 6.4, 0x3f7d5a, 0, -0.055, 0);
for (let i = -3; i <= 3; i++) {
    box(6.4, 0.005, 0.03, 0x35694c, 0, 0.012, i * 0.914);
    box(0.03, 0.005, 6.4, 0x35694c, i * 0.914, 0.012, 0);
}
const ring = new THREE.Mesh(
    new THREE.RingGeometry(1.55, 1.62, 64),
    new THREE.MeshBasicMaterial({ color: 0xf5e9c8, transparent: true, opacity: 0.55 }),
);
ring.rotation.x = -Math.PI / 2;
ring.position.y = 0.015;
scene.add(ring);
// Backdrop wall with soft panels.
for (let i = -3; i <= 3; i++) box(2.2, 5, 0.2, i % 2 ? 0x24314a : 0x2a3a56, i * 2.25, 2.4, -5.4);

const SKIN = new THREE.MeshStandardMaterial({ color: 0xe8b48c, roughness: 0.65 });
const HAIR = new THREE.MeshStandardMaterial({ color: 0x22242e, roughness: 0.8 });
function athleteView(giColor, beltColor) {
    const groups = Array.from({ length: 15 }, () => {
        const g = new THREE.Group();
        scene.add(g);
        return g;
    });
    const gi = new THREE.Mesh(
        new DobokGeometry(),
        new THREE.MeshStandardMaterial({ color: giColor, roughness: 0.92, side: THREE.DoubleSide }),
    );
    gi.castShadow = true;
    gi.frustumCulled = false;
    scene.add(gi);
    // Head, hair, hands, feet ride on the physical part groups.
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.155, 24, 18), SKIN);
    head.scale.set(1, 1.08, 0.94);
    head.position.y = 0.05;
    head.castShadow = true;
    groups[2].add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.16, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), HAIR);
    hair.position.y = 0.075;
    hair.rotation.z = -0.25;
    groups[2].add(hair);
    for (const side of [1, -1]) {
        const eye = new THREE.Mesh(
            new THREE.SphereGeometry(0.016, 8, 8),
            new THREE.MeshBasicMaterial({ color: 0x1c1c22 }),
        );
        eye.position.set(0.135, 0.07, side * 0.055);
        groups[2].add(eye);
    }
    for (const i of [11, 14]) {
        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.062, 14, 10), SKIN);
        hand.scale.set(1.25, 0.8, 1);
        hand.castShadow = true;
        groups[i].add(hand);
    }
    for (const i of [5, 8]) {
        const foot = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.13, 4, 10), SKIN);
        foot.rotation.z = Math.PI / 2;
        foot.position.set(0.05, -0.02, 0);
        foot.castShadow = true;
        groups[i].add(foot);
    }
    const belt = new THREE.Mesh(
        new THREE.TorusGeometry(0.152, 0.021, 10, 28),
        new THREE.MeshStandardMaterial({ color: beltColor, roughness: 0.85 }),
    );
    belt.rotation.x = Math.PI / 2;
    belt.scale.set(1, 1.25, 1);
    belt.position.y = 0.1;
    belt.castShadow = true;
    groups[0].add(belt);
    return {
        update(parts) {
            for (let i = 0; i < 15; i++) {
                groups[i].position.copy(parts[i][0]);
                groups[i].quaternion.copy(parts[i][1]);
            }
            gi.geometry.pose(groups);
        },
    };
}
const playerView = athleteView(0xf2ede2, 0x22242e);
const opponentView = athleteView(0x2e5aa8, 0x22242e);

// Grip lines show where the hands hold, only while the grip is engaged.
const gripLines = [];
for (let i = 0; i < 4; i++) {
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const line = new THREE.Line(
        geo,
        new THREE.LineBasicMaterial({ color: 0xffd97a, transparent: true, opacity: 0.85 }),
    );
    line.frustumCulled = false;
    scene.add(line);
    gripLines.push(line);
}

// ---- Input: WASD + left/right click only (R reset). ----
// Mobile mirrors the same structure: hold a foot button to lift that foot,
// then drag the same finger without releasing to swing; release to plant.
// Every pointer is tracked separately so the stick, either foot button, or
// both foot buttons can be held at once without stealing each other's drag.
const keys = new Set();
const buttons = { left: false, right: false };
let mouseVel = { x: 0, y: 0 };

// A slow drag only repositions the lifted foot; a fast flick whips it.
function feedSwing(dx, dy, dt) {
    const clampVel = (v) => Math.max(-3500, Math.min(3500, v));
    mouseVel.x = mouseVel.x * 0.45 + clampVel(dx / dt) * 0.55;
    mouseVel.y = mouseVel.y * 0.45 + clampVel(dy / dt) * 0.55;
}
// Feed every coalesced sample so a fast finger flick is not under-read.
// Sample timestamps (not handler time) measure the drag, so holding the
// foot up before flicking, or a busy frame, cannot dilute swing speed.
function feedDrag(track, e) {
    const samples = e.getCoalescedEvents?.() ?? [];
    for (const s of samples.length ? samples : [e]) {
        // A long pause means the finger was holding still (foot lifted,
        // waiting): restart the drag here instead of diluting the flick.
        if (s.timeStamp - track.t > 200) {
            track.x = s.clientX;
            track.y = s.clientY;
            track.t = s.timeStamp;
            continue;
        }
        const dt = Math.max(1, s.timeStamp - track.t) / 1000;
        feedSwing(s.clientX - track.x, s.clientY - track.y, dt);
        track.x = s.clientX;
        track.y = s.clientY;
        track.t = s.timeStamp;
    }
}

addEventListener('keydown', (e) => {
    keys.add(e.code);
    if (e.code === 'KeyR') reset();
});
addEventListener('keyup', (e) => keys.delete(e.code));
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
let mouseTrack = null;
function trackMouse(e) {
    buttons.left = Boolean(e.buttons & 1);
    buttons.right = Boolean(e.buttons & 2);
    if (!buttons.left && !buttons.right) {
        mouseTrack = null;
        mouseVel = { x: 0, y: 0 };
    } else if (mouseTrack) {
        feedDrag(mouseTrack, e);
    } else {
        mouseTrack = { x: e.clientX, y: e.clientY, t: e.timeStamp };
    }
}
canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || !(e.buttons & 3)) return;
    canvas.setPointerCapture(e.pointerId);
    trackMouse(e);
});
for (const event of ['pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(event, (e) => {
        if (e.pointerType === 'mouse' && mouseTrack) trackMouse(event === 'pointermove' ? e : { buttons: 0 });
    });
}
addEventListener('blur', () => {
    keys.clear();
    if (mouseTrack) trackMouse({ buttons: 0 });
});

// Mobile: virtual stick (left thumb), foot buttons (right thumb).
const stick = { x: 0, y: 0, id: null };
const stickEl = document.querySelector('#stick');
const knobEl = document.querySelector('#knob');
stickEl.addEventListener('contextmenu', (e) => e.preventDefault());
stickEl.addEventListener('pointerdown', (e) => {
    if (stick.id !== null) return;
    e.preventDefault();
    stick.id = e.pointerId;
    try {
        stickEl.setPointerCapture(e.pointerId);
    } catch {
        // Synthetic pointers have nothing to capture; tracking still works.
    }
});
stickEl.addEventListener('pointermove', (e) => {
    if (e.pointerId !== stick.id) return;
    const r = stickEl.getBoundingClientRect();
    let dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    let dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const len = Math.hypot(dx, dy);
    if (len > 1) {
        dx /= len;
        dy /= len;
    }
    stick.x = dx;
    stick.y = dy;
    knobEl.style.transform = `translate(${dx * 34}px, ${dy * 34}px)`;
});
const stickEnd = (e) => {
    if (e.pointerId !== stick.id) return;
    stick.id = null;
    stick.x = stick.y = 0;
    knobEl.style.transform = '';
};
stickEl.addEventListener('pointerup', stickEnd);
stickEl.addEventListener('pointercancel', stickEnd);

// Foot buttons: press lifts the foot, dragging the held finger swings it,
// release plants it back into automatic gait/balance. Pointer capture keeps
// the drag alive after the finger leaves the button; the button itself
// follows the finger (clamped) so the held state stays visible mid-drag.
const footDrag = { left: null, right: null };
for (const [id, side] of [
    ['#foot-left', 'left'],
    ['#foot-right', 'right'],
]) {
    const el = document.querySelector(id);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
        if (footDrag[side]) return;
        e.preventDefault();
        try {
            el.setPointerCapture(e.pointerId);
        } catch {
            // Synthetic pointers have nothing to capture; tracking still works.
        }
        footDrag[side] = {
            id: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            t: e.timeStamp,
            ox: e.clientX,
            oy: e.clientY,
        };
        buttons[side] = true;
        el.classList.add('on');
    });
    el.addEventListener('pointermove', (e) => {
        const drag = footDrag[side];
        if (!drag || e.pointerId !== drag.id) return;
        feedDrag(drag, e);
        let dx = e.clientX - drag.ox;
        let dy = e.clientY - drag.oy;
        const len = Math.hypot(dx, dy);
        if (len > 38) {
            dx = (dx / len) * 38;
            dy = (dy / len) * 38;
        }
        el.style.transform = `translate(${dx}px, ${dy}px)`;
    });
    const off = (e) => {
        const drag = footDrag[side];
        if (!drag || e.pointerId !== drag.id) return;
        footDrag[side] = null;
        buttons[side] = false;
        el.classList.remove('on');
        el.style.transform = '';
    };
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
}

// Project onto the vertical plane through both fighters. At end-on angles
// keep the plane facing the camera so a sideways drag still has finite reach.
const ray = new THREE.Raycaster();
const plane = new THREE.Plane();
function footAim(side) {
    if (!buttons[side]) return null;
    const drag = footDrag[side];
    const { player, opponent } = match;
    const forward = opponent.root.clone().sub(player.root).setY(0).normalize();
    const center = player.root.clone().addScaledVector(forward, 0.5);
    const normal = new THREE.Vector3(-forward.z, 0, forward.x);
    if (normal.z < 0) normal.negate();
    if (normal.z < 0.65) normal.set(0, 0, 1);
    plane.setFromNormalAndCoplanarPoint(normal, center);
    let ndc;
    if (drag) {
        // Thumb movement starts at the hook, independent of button position.
        ndc = center.setY(0.15).project(camera);
        ndc.x += ((drag.x - drag.ox) * 2) / innerWidth;
        ndc.y -= ((drag.y - drag.oy) * 2) / innerHeight;
    } else {
        ndc = new THREE.Vector2((2 * mouseTrack.x) / innerWidth - 1, 1 - (2 * mouseTrack.y) / innerHeight);
    }
    ray.setFromCamera(ndc, camera);
    const point = ray.ray.intersectPlane(plane, new THREE.Vector3()) ?? ray.ray.at(5, new THREE.Vector3());
    point.y = THREE.MathUtils.clamp(point.y, 0.07, 1.25);
    return point;
}

function reset() {
    match.reset();
    toastUntil = 0;
    prevFalls = { p: 0, o: 0 };
}
document.querySelector('#reset').addEventListener('click', reset);

const match = new JudoMatch();
const hud = document.querySelector('#hud');
const toast = document.querySelector('#toast');
let toastUntil = 0;
let prevFalls = { p: 0, o: 0 };

function command() {
    const move = new THREE.Vector3();
    if (keys.has('KeyW') || keys.has('ArrowUp')) move.z -= 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) move.z += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) move.x -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) move.x += 1;
    move.x += stick.x;
    move.z += stick.y;
    if (move.lengthSq() > 1) move.normalize();
    move.multiplyScalar(match.gripped ? TUNING.gripSpeed + 0.45 : TUNING.walkSpeed);
    return {
        move,
        aim: { left: footAim('left'), right: footAim('right') },
        lift: { left: buttons.left, right: buttons.right },
        swing: { ...mouseVel },
    };
}

function resize() {
    const w = innerWidth;
    const h = innerHeight;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

let accumulator = 0;
let last = performance.now();
const focus = new THREE.Vector3();
function frame(now) {
    requestAnimationFrame(frame);
    accumulator += Math.min(0.1, (now - last) / 1000);
    last = now;
    const cmd = command();
    let snap = match.snapshot();
    let steps = 0;
    while (accumulator >= 1 / HZ && steps < 16) {
        snap = match.step(cmd);
        accumulator -= 1 / HZ;
        steps++;
    }
    mouseVel.x *= 0.72;
    mouseVel.y *= 0.72;

    playerView.update(snap.player.parts);
    opponentView.update(snap.opponent.parts);

    const pairs = [
        [match.player.handPosition('right'), match.opponent.anchorPoint('lapel').world],
        [match.player.handPosition('left'), match.opponent.anchorPoint('right').world],
        [match.opponent.handPosition('right'), match.player.anchorPoint('lapel').world],
        [match.opponent.handPosition('left'), match.player.anchorPoint('right').world],
    ];
    gripLines.forEach((line, i) => {
        line.visible = snap.gripped;
        if (snap.gripped) line.geometry.setFromPoints(pairs[i]);
    });

    const mid = new THREE.Vector3(
        (snap.player.root.x + snap.opponent.root.x) / 2,
        0.85,
        (snap.player.root.z + snap.opponent.root.z) / 2,
    );
    focus.lerp(mid, 0.06);
    const aspect = innerWidth / innerHeight;
    const distance = aspect < 1 ? 4.55 / Math.max(0.45, aspect) : 4.55;
    camera.position.set(focus.x + 0.35, aspect < 1 ? 3.4 : 2.65, focus.z + distance);
    camera.lookAt(focus.x, 0.75, focus.z);

    if (snap.opponent.falls > prevFalls.o) {
        toast.textContent = '넘겼다!';
        toastUntil = now + 1600;
    } else if (snap.player.falls > prevFalls.p) {
        toast.textContent = '넘어졌다…';
        toastUntil = now + 1600;
    }
    prevFalls = { p: snap.player.falls, o: snap.opponent.falls };
    toast.style.opacity = now < toastUntil ? '1' : '0';
    hud.textContent =
        `넘긴 횟수 ${snap.opponent.falls} · 넘어진 횟수 ${snap.player.falls}` +
        (snap.gripped ? ' · 잡았다!' : snap.gripWeight > 0.25 ? ' · 손이 닿는다…' : ' · 가까이 가면 자동으로 잡는다');
    renderer.render(scene, camera);
}
requestAnimationFrame(frame);

// Headless verification hook: lets tests drive the real match and read state.
globalThis.__judo = { match, command, buttons, keys, stick, footDrag };
