// BLOOM Judo mockup entry: rendering, input and HUD only. All movement,
// balance, grip force and falling come from the taekwondo active ragdoll
// simulation in ./sim.js (PhysicalRig + trained footwork/reaction nets).
import * as THREE from 'three';
import { AudioPlayer } from '../../sdk/audio.js';
import { JudoMatch, READY, HZ, TUNING } from './sim.js';
import { Gestures } from './gestures.js';
import { Lesson } from './lesson.js';
import { athleteView } from '../shared/character/athlete-view.js';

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

const playerView = athleteView(scene, 0xf2ede2, 0x22242e);
const opponentView = athleteView(scene, 0x2e5aa8, 0x22242e);

// Grip lines show where the hands hold, only while the grip is engaged.
const gripLines = [];
const gripTaut = new THREE.Color(0xff5736);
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

// Keep turning independent of stepping and foot aim.
const keys = new Set();
addEventListener('keydown', (e) => {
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
addEventListener('blur', () => {
    keys.clear();
    gestures.clear();
    releaseStick();
    releaseTurn();
});
for (const pad of [stickEl, turnEl]) {
    pad.addEventListener('contextmenu', (e) => e.preventDefault());
    pad.addEventListener('pointerdown', (e) => {
        e.preventDefault();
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

function reset() {
    keys.clear();
    gestures.clear();
    releaseStick();
    releaseTurn();
    lesson.restart();
    match.reset();
    matSound.stopAll();
    lastIppon = 0;
    lastPlayerIppon = 0;
    impactAt = -Infinity;
    impactPose = null;
    toast.classList.remove('ippon');
    toastUntil = 0;
    prevFalls = { p: 0, o: 0 };
}
document.querySelector('#reset').addEventListener('click', (e) => {
    e.currentTarget.blur();
    reset();
});

const match = new JudoMatch();
const gestures = new Gestures(canvas, match, camera);
const lesson = new Lesson(reset);
const hud = document.querySelector('#hud');
const toast = document.querySelector('#toast');
// The initial fabric slap and the deeper compression of the mat are one cue.
const matSound = new AudioPlayer({
    headroom: 0.65,
    synthesis: { attackMs: 2 },
    sounds: {
        brush: {
            category: 'sfx',
            layers: [
                { kind: 'noise', hz: 870, ms: 85, gain: 0.28 },
                { kind: 'tone', type: 'sine', hz: 165, end: 82, ms: 86, gain: 0.28 },
            ],
        },
        ippon: {
            category: 'sfx',
            layers: [
                { kind: 'noise', hz: 3300, ms: 76, gain: 0.8 },
                { kind: 'tone', type: 'sine', hz: 129, end: 43, ms: 310, gain: 0.86, delay: 3 },
                { kind: 'noise', hz: 900, ms: 205, gain: 0.96, delay: 8 },
                { kind: 'tone', type: 'sine', hz: 84, end: 47, ms: 390, gain: 0.74, delay: 30 },
            ],
        },
    },
});
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const IPPON_TOAST_MS = 1350;
let lastIppon = 0;
let lastPlayerIppon = 0;
let impactAt = -Infinity;
let impactStrength = 0;
let impactPose = null;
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
    move.multiplyScalar(TUNING.walkSpeed);
    return gestures.tick(move, keys.has('Space') || turnId !== null);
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

    let snap = match.snapshot();
    let steps = 0;
    while (accumulator >= 1 / HZ && steps < 16) {
        const wasHooked = match.hooked;
        const cmd = command();

        snap = match.step(cmd, lesson.opponent);
        if (snap.hooked && !wasHooked) matSound.play('brush', 0.7);
        lesson.observe(snap, cmd, gestures);
        lastCommand = cmd;
        if (snap.ippons + snap.opponentIppons > lastIppon) {
            impactAt = now;
            impactPose = snap;
            const landed = snap.ippons > lastPlayerIppon ? 1 : 0;
            impactStrength = Math.min(1, snap.landingImpulse[landed] / (2 * TUNING.ipponImpulse));
            matSound.play('ippon', impactStrength);
            toast.classList.add('ippon');
            toast.textContent = snap.ippons > lastPlayerIppon ? '한판!' : '상대 한판!';
            toastUntil = now + IPPON_TOAST_MS;
        }
        lastPlayerIppon = snap.ippons;
        lastIppon = snap.ippons + snap.opponentIppons;
        accumulator -= 1 / HZ;
        steps++;
    }

    // Freeze only the exact landing pose. Fixed steps and input continue.
    const age = now - impactAt;
    if (age >= 50 || reducedMotion.matches) impactPose = null;
    const pose = impactPose ?? snap;
    playerView.update(pose.player.parts);
    opponentView.update(pose.opponent.parts);

    gripLines.forEach((line, i) => {
        line.visible = snap.grips[i] && !impactPose;
        if (line.visible) {
            line.geometry.setFromPoints(match.gripSegment(i));
            line.material.color.setHex(0xffd97a).lerp(gripTaut, Math.min(1, snap.tensions[i] / TUNING.gripStrength));
        }
    });

    const mid = new THREE.Vector3(
        (pose.player.root.x + pose.opponent.root.x) / 2,
        0.85,
        (pose.player.root.z + pose.opponent.root.z) / 2,
    );
    focus.lerp(mid, 0.06);
    const aspect = innerWidth / innerHeight;
    const distance = aspect < 1 ? 3.25 / Math.max(0.36, aspect) : 4.65;
    camera.position.set(focus.x + 0.95, aspect < 1 ? 4.6 : 3.15, focus.z + distance);
    const rebound =
        age < 180 && !reducedMotion.matches ? 0.052 * impactStrength * Math.cos(age * 0.05) * (1 - age / 180) ** 2 : 0;
    camera.lookAt(focus.x, 0.75 - rebound, focus.z);

    // The existing fall counter can update several frames after the impact.
    if (age >= IPPON_TOAST_MS && (snap.opponent.falls > prevFalls.o || snap.player.falls > prevFalls.p)) {
        toast.classList.remove('ippon');
        toast.textContent = snap.player.falls > prevFalls.p ? '넘어졌다…' : '넘겼다!';
        toastUntil = now + 1000;
    }
    prevFalls = { p: snap.player.falls, o: snap.opponent.falls };
    toast.style.opacity = now < toastUntil ? '1' : '0';
    hud.textContent =
        lesson.stage !== null
            ? snap.playerGrip
                ? '도복 잡음'
                : '흰 도복이 나예요'
            : `한판  나 ${snap.ippons} : ${snap.opponentIppons} 상대 · 낙상 ${snap.player.falls} : ${snap.opponent.falls}` +
              (snap.playerGrip
                  ? ' · 잡았다!'
                  : snap.opponentGrip
                    ? ' · 잡혔다!'
                    : snap.gripWeight > 0.25
                      ? ' · 손을 뻗는 중'
                      : ' · 다가가면 자동 잡기');
    if (lesson.stage === null && match.shoulderReady)
        hud.textContent = lesson.mobile.matches
            ? '메치기 · 도복을 화살표 쪽으로 끌어요'
            : '메치기 · 왼쪽 버튼으로 도복을 화살표 쪽으로 끌어요';
    renderer.render(scene, camera);
    gestures.draw(lesson.stage);
    lesson.draw(gestures, snap);
}
requestAnimationFrame(frame);

// Headless verification hook: lets tests drive the real match and read state.
let lastCommand;
globalThis.__judo = { match, command: () => lastCommand, gestures, lesson, keys, stick };
