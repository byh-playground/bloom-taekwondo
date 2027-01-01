// BLOOM Judo mockup entry: rendering, input and HUD only. All movement,
// balance, grip force and falling come from the taekwondo active ragdoll
// simulation in ./sim.js (PhysicalRig + trained footwork/reaction nets).
import * as THREE from 'three';
import { AudioPlayer } from '../../sdk/audio.js';
import { JudoMatch, READY, HZ, TUNING, footReach } from './sim.js';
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
let placement = null;
let pendingKick = null;
const ray = new THREE.Raycaster();
const tatami = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const marker = new THREE.Mesh(
    new THREE.RingGeometry(0.095, 0.118, 48),
    new THREE.MeshBasicMaterial({
        color: 0xffdf74,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 0.9,
    }),
);
marker.rotation.x = -Math.PI / 2;
marker.renderOrder = 2;
marker.visible = false;
scene.add(marker);

// Blend from the mat to a vertical plane through the fighters. The ankle
// band stays on the floor so a sweep still works in front of either leg.
function reachable(point) {
    const root = match.player.root;
    const y = point.y <= 0.065 ? 0 : Math.min(point.y, TUNING.aimHeight);
    return point.clone().sub(root).setY(0).clampLength(0, footReach(y)).add(root).setY(y);
}
// Reaching well past a normal step also raises the ankle, even with a
// horizontal drag. Leave the near part of the mat available for hooks.
function extend(point, distance) {
    point.y = Math.max(point.y, 0.6 * THREE.MathUtils.smoothstep(distance, 0.62, 1.08));
    return reachable(point);
}
function footPoint(e) {
    const ndc = new THREE.Vector2((2 * e.clientX) / innerWidth - 1, 1 - (2 * e.clientY) / innerHeight);
    ray.setFromCamera(ndc, camera);
    const { player, opponent } = match;
    const forward = opponent.root.clone().sub(player.root).setY(0).normalize();
    const normal = new THREE.Vector3(-forward.z, 0, forward.x);
    const view = camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
    if (normal.dot(view) < 0) normal.negate();
    // At end-on angles keep the aiming surface facing the camera.
    const facing = THREE.MathUtils.smoothstep(normal.dot(view), 0.4, 0.8);
    normal.lerp(view, 1 - facing).normalize();
    const center = player.root.clone().lerp(opponent.root, 0.5);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, center);
    const high = ray.ray.intersectPlane(plane, new THREE.Vector3());
    const low = ray.ray.intersectPlane(tatami, new THREE.Vector3());
    if (!high) return reachable(low ?? player.root);
    if (!low) return reachable(high);
    const blend = THREE.MathUtils.smoothstep(high.y, 0.22, 0.55);
    const point = low.lerp(high, blend);
    // Only the sideways distance should lift a low mouse target. Depth
    // on the mat remains available for dragging across an ankle.
    const dx = point.x - player.root.x,
        dz = point.z - player.root.z;
    return extend(point, Math.abs(dx * view.z - dz * view.x));
}
// Compare actual soles, including during a pivot. Prefer to keep the
// better grounded foot planted when the two paths are nearly equal.
function chooseFoot(point) {
    const cost = (side) => {
        const foot = match.player.footPosition(side);
        return Math.hypot(foot.x - point.x, foot.z - point.z) - Math.min(0.12, Math.max(0, foot.y - 0.07));
    };
    return cost('left') < cost('right') ? 'left' : 'right';
}
function place(point, side = chooseFoot(point)) {
    placement = { point, side };
}
function kick(point) {
    if (pendingKick || match.player.down || match.player.recovering) return;
    pendingKick = placement?.side ?? chooseFoot(point);
    placement = null;
}

addEventListener('keydown', (e) => {
    if (e.code === 'Space') e.preventDefault();
    keys.add(e.code);
    if (e.code === 'KeyR') reset();
});
addEventListener('keyup', (e) => keys.delete(e.code));
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
let mouseButtons = 0;
let dragSide = null;
function trackMouse(e) {
    const buttons = e.buttons & 3;
    const pressed = buttons & ~mouseButtons;
    mouseButtons = buttons;
    if (pressed & 2) {
        // Consume the placement, even if the primary button is still held.
        kick(footPoint(e));
        dragSide = null;
        return;
    }
    if (!(buttons & 1)) {
        dragSide = null;
        return;
    }
    if (pressed & 1 || dragSide) {
        const point = footPoint(e);
        dragSide ??= chooseFoot(point);
        place(point, dragSide);
    }
}
canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || !(e.buttons & 3)) return;
    canvas.setPointerCapture(e.pointerId);
    trackMouse(e);
});
// Additional mouse buttons change e.buttons on pointermove, without another down.
for (const event of ['pointermove', 'pointerup']) {
    canvas.addEventListener(event, (e) => {
        if (e.pointerType === 'mouse' && mouseButtons) trackMouse(e);
    });
}
function clearFeet() {
    mouseButtons = 0;
    dragSide = null;
    placement = null;
    pendingKick = null;
    footDrag = null;
    kickId = null;
    placeEl.style.transform = '';
    placeEl.classList.remove('on');
    kickEl.classList.remove('on');
}
for (const event of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(event, (e) => {
        if (e.pointerType === 'mouse' && mouseButtons) clearFeet();
    });
}
addEventListener('blur', () => {
    keys.clear();
    clearFeet();
});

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

// One thumb can place, let go, then tap to kick. The other thumb is
// free to walk or pivot throughout. A drag owns one foot until it ends.
const placeEl = document.querySelector('#foot-place');
const kickEl = document.querySelector('#foot-kick');
let footDrag = null;
let kickId = null;
function frontStep() {
    const { player, opponent } = match;
    const toward = opponent.root.clone().sub(player.root).setY(0).normalize();
    return player.root.clone().addScaledVector(toward, 0.28);
}
for (const pad of [placeEl, kickEl]) {
    pad.addEventListener('contextmenu', (e) => e.preventDefault());
    pad.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (pad === placeEl) {
            if (footDrag) return;
            const point = placement?.point ?? frontStep();
            footDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, start: point, side: null };
            place(point, placement?.side);
        } else {
            if (kickId !== null) return;
            kickId = e.pointerId;
            kick(frontStep());
            if (footDrag) footDrag.consumed = true;
        }
        pad.setPointerCapture(e.pointerId);
        pad.classList.add('on');
    });
    const off = (e) => {
        if (pad === placeEl) {
            if (footDrag?.id !== e.pointerId) return;
            if (e.type !== 'pointerup') placement = null;
            footDrag = null;
            pad.style.transform = '';
        } else {
            if (kickId !== e.pointerId) return;
            kickId = null;
        }
        pad.classList.remove('on');
    };
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(event, off);
}
placeEl.addEventListener('pointermove', (e) => {
    const drag = footDrag;
    if (!drag || drag.id !== e.pointerId || drag.consumed) return;
    const delta = new THREE.Vector3(e.clientX - drag.x, 0, e.clientY - drag.y);
    const direction = camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();

    // Short vertical drags sweep across the mat. Longer upward drags
    // raise the foot while horizontal motion keeps steering it.
    const rise = Math.max(0, -delta.z - 36);
    const y = Math.max(0, drag.start.y + (rise - Math.max(0, delta.z)) / 92);
    const offset = delta
        .clone()
        .setZ(delta.z + rise)
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-direction.x, -direction.z));
    const target = drag.start
        .clone()
        .addScaledVector(offset, TUNING.stepReach / 68)
        .setY(y);
    const point = extend(target, (Math.abs(delta.x) * TUNING.stepReach) / 68);
    if (delta.length() >= 10) drag.side ??= chooseFoot(point);
    place(point, drag.side ?? placement?.side);
    delta.clampLength(0, 28);
    placeEl.style.transform = 'translate(' + delta.x + 'px,' + delta.z + 'px)';
});

function reset() {
    clearFeet();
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
document.querySelector('#reset').addEventListener('click', reset);

const match = new JudoMatch();
const hud = document.querySelector('#hud');
const toast = document.querySelector('#toast');
// The initial fabric slap and the deeper compression of the mat are one cue.
const matSound = new AudioPlayer({
    headroom: 0.65,
    synthesis: { attackMs: 2 },
    sounds: {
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
    // Once the player walks beyond a planted step, return it to the gait.
    if (
        placement &&
        (match.player.down ||
            match.player.recovering ||
            (!dragSide &&
                !footDrag &&
                Math.hypot(placement.point.x - match.player.root.x, placement.point.z - match.player.root.z) >
                    footReach(placement.point.y) + 0.18))
    ) {
        placement = null;
    }
    const aim = { left: null, right: null };
    if (placement) aim[placement.side] = placement.point;
    return {
        move,
        turn: keys.has('Space') || turnId !== null,
        aim,
        kick: pendingKick,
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
        // Consume the press once, even when a frame contains several substeps.
        pendingKick = cmd.kick = null;
        accumulator -= 1 / HZ;
        steps++;
    }

    marker.visible = !!placement;
    if (placement) {
        marker.position.copy(reachable(placement.point));
        if (marker.position.y > 0.08) marker.quaternion.copy(camera.quaternion);
        else {
            marker.position.y = 0.025;
            marker.rotation.set(-Math.PI / 2, 0, 0);
        }
    }
    // Freeze only the exact landing pose. Fixed steps and input continue.
    const age = now - impactAt;
    if (age >= 50 || reducedMotion.matches) impactPose = null;
    const pose = impactPose ?? snap;
    playerView.update(pose.player.parts);
    opponentView.update(pose.opponent.parts);

    const pairs = [
        [match.player.handPosition('right'), match.opponent.anchorPoint('lapel').world],
        [match.player.handPosition('left'), match.opponent.anchorPoint('right').world],
        [match.opponent.handPosition('right'), match.player.anchorPoint('lapel').world],
        [match.opponent.handPosition('left'), match.player.anchorPoint('right').world],
    ];
    gripLines.forEach((line, i) => {
        line.visible = snap.grips[i] && !impactPose;
        if (line.visible) {
            line.geometry.setFromPoints(pairs[i]);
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
    const distance = aspect < 1 ? 4.55 / Math.max(0.45, aspect) : 4.55;
    camera.position.set(focus.x + 0.35, aspect < 1 ? 3.4 : 2.65, focus.z + distance);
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
        `한판  나 ${snap.ippons} : ${snap.opponentIppons} 상대 · 낙상 ${snap.player.falls} : ${snap.opponent.falls}` +
        (snap.playerGrip
            ? ' · 잡았다!'
            : snap.opponentGrip
              ? ' · 잡혔다!'
              : snap.gripWeight > 0.25
                ? ' · 손을 뻗는 중'
                : ' · 다가가면 자동 잡기');
    renderer.render(scene, camera);
}
requestAnimationFrame(frame);

// Headless verification hook: lets tests drive the real match and read state.
globalThis.__judo = { match, command, keys, stick };
