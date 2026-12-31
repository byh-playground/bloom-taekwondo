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

// ---- Input: WASD + left/right click only (R reset, T mode toggle). ----
const keys = new Set();
const buttons = { left: false, right: false };
let mode = 'B';
let mouseVel = { x: 0, y: 0 };
let mouseDelta = { x: 0, y: 0 };
let lastMouse = null;
addEventListener('keydown', (e) => {
    keys.add(e.code);
    if (e.code === 'KeyR') match.reset();
    if (e.code === 'KeyT') toggleMode();
});
addEventListener('keyup', (e) => keys.delete(e.code));
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') {
        if (e.button === 0) buttons.left = true;
        if (e.button === 2) buttons.right = true;
        lastMouse = { x: e.clientX, y: e.clientY, t: performance.now() };
    }
});
addEventListener('pointerup', (e) => {
    if (e.pointerType === 'mouse') {
        if (e.button === 0) buttons.left = false;
        if (e.button === 2) buttons.right = false;
    }
});
addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || !lastMouse) return;
    const now = performance.now();
    const dt = Math.max(1, now - lastMouse.t) / 1000;
    const dx = e.clientX - lastMouse.x;
    const dy = e.clientY - lastMouse.y;
    mouseDelta.x += dx;
    mouseDelta.y += dy;
    mouseVel.x = mouseVel.x * 0.45 + (dx / dt) * 0.55;
    mouseVel.y = mouseVel.y * 0.45 + (dy / dt) * 0.55;
    lastMouse = { x: e.clientX, y: e.clientY, t: now };
});

// Mobile: virtual stick (left), foot buttons (right), swipe = swing.
const stick = { x: 0, y: 0, id: null };
const stickEl = document.querySelector('#stick');
const knobEl = document.querySelector('#knob');
stickEl.addEventListener('pointerdown', (e) => {
    stick.id = e.pointerId;
    stickEl.setPointerCapture(e.pointerId);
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
for (const [id, side] of [
    ['#foot-left', 'left'],
    ['#foot-right', 'right'],
]) {
    const el = document.querySelector(id);
    el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        buttons[side] = true;
        el.classList.add('on');
        lastMouse = { x: e.clientX, y: e.clientY, t: performance.now() };
    });
    const off = () => {
        buttons[side] = false;
        el.classList.remove('on');
    };
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
    el.addEventListener('pointermove', (e) => {
        if (!buttons[side] || !lastMouse) return;
        const now = performance.now();
        const dt = Math.max(1, now - lastMouse.t) / 1000;
        const dx = e.clientX - lastMouse.x;
        const dy = e.clientY - lastMouse.y;
        mouseDelta.x += dx;
        mouseDelta.y += dy;
        mouseVel.x = mouseVel.x * 0.45 + (dx / dt) * 0.55;
        mouseVel.y = mouseVel.y * 0.45 + (dy / dt) * 0.55;
        lastMouse = { x: e.clientX, y: e.clientY, t: now };
    });
}

const modeEl = document.querySelector('#mode');
function toggleMode() {
    mode = mode === 'B' ? 'A' : 'B';
    modeEl.textContent = mode === 'B' ? '발 제어 B · 스윙 (T)' : '발 제어 A · 위치 (T)';
}
modeEl.addEventListener('click', toggleMode);
document.querySelector('#reset').addEventListener('click', () => match.reset());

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
        lift: { left: buttons.left, right: buttons.right },
        swing: { ...mouseVel },
        swingDelta: { ...mouseDelta },
        mode,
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
        // Mouse travel is consumed by the first tick of the frame.
        cmd.swingDelta = { x: 0, y: 0 };
    }
    mouseDelta = { x: 0, y: 0 };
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
globalThis.__judo = { match, command, buttons, keys };
