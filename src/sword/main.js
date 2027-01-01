import { Stroke } from './stroke.js';
import { CutView } from './cut-view.js';
import * as T from 'three';
import { athleteView } from '../dojang/athlete-view.js';
/* global WORKER_CODE */
const canvas = document.querySelector('canvas'),
    status = document.querySelector('#status');
const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-3, 3, 2, -2, 0.1, 45);
const renderer = new T.WebGLRenderer({ canvas, antialias: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFShadowMap;
const V = T.Vector3;
scene.background = new T.Color(0xffe3b6);
scene.add(new T.HemisphereLight(0xfff6ea, 0xffdbc9, 1.7));
const sun = new T.DirectionalLight(0xffedcf, 2.25);
sun.position.set(-3, 6, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5 });
sun.shadow.normalBias = 0.012;
scene.add(sun);
function box(w, h, d, color, x, y, z, parent = scene, flat = false) {
    const mesh = new T.Mesh(
        new T.BoxGeometry(w, h, d),
        flat ? new T.MeshBasicMaterial({ color }) : new T.MeshStandardMaterial({ color }),
    );
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
}
const wood = 0x35222a;
box(32, 0.1, 44, wood, 0, -0.055, 0);
for (let i = -15; i < 16; i++)
    box(16, 0.04, 0.447, [0xa66949, 0x995f43, 0x985d42, 0xab7051][(i + 16) % 4], 0, -0.02, i * 0.45);
box(7, 0.01, 4.2, 0x25464d, 0, 0.005, 0);
for (let i = -3; i <= 3; i++) box(0.994, 0.012, 4.16, i % 2 ? 0x497174 : 0x51787a, i, 0.008, 0);
for (const s of [-1, 1]) {
    box(6.7, 0.004, 0.024, 0xe4ca99, 0, 0.016, s * 1.94);
    box(0.03, 0.004, 0.78, 0xfff3dd, s * 0.88, 0.016, 0);
}
const backdrop = new T.Group();
const startWall = scene.children.length;
for (let i = 0; i < 2; i++) {
    const shape = new T.Shape();
    shape.moveTo(-13, -2);
    for (let x = -13; x <= 13; x += 0.12)
        shape.lineTo(
            x,
            1.65 - i * 0.44 + 0.39 * Math.sin(x * 1.34 + i * 2) + 0.07 * Math.cos(4 * x) + 0.03 * Math.sin(13 * x),
        );
    shape.lineTo(13, -2);
    const ridge = new T.Mesh(new T.ShapeGeometry(shape), new T.MeshBasicMaterial({ color: i ? 0x839696 : 0xc1b7a2 }));
    ridge.position.z = -6 + i;
    scene.add(ridge);
}
for (let i = -7; i <= 7; i++) {
    box(0.14, 6, 0.2, wood, i * 1.8, 2, -4);
    for (let j = 1; j < 5; j++) box(0.019, 4, 0.045, 0x704332, i * 1.8 + j * 0.36, 2, -4);
}
for (let i = 1; i < 8; i++) box(25, 0.022, 0.05, 0x704332, 0, i * 0.46, -4);
box(25, 0.76, 0.25, 0x4b3030, 0, 0.36, -3.96);
for (const y of [0.72, 2.76, 3.15]) box(25, 0.13, 0.25, wood, 0, y, -3.95);
box(25, 4, 0.25, wood, 0, 5.16, -4);
backdrop.add(...scene.children.slice(startWall));
scene.add(backdrop);
const roots = [new T.Group(), new T.Group()];
scene.add(...roots);
const players = [athleteView(roots[0], 0xfff8eb, 0x086661), athleteView(roots[1], 0x24304b, 0xd66943)];
const fragments = roots.map(() => new CutView(scene, roots));
const sword = new T.Group();
scene.add(sword);
box(0.26, 0.045, 0.05, 0x151e25, -0.03, 0, 0, sword);
box(0.044, 0.28, 0.07, 0xeab96a, 0.1, 0, 0, sword);
box(0.96, 0.047, 0.04, 0x526a83, 0.58, 0, 0, sword);
box(0.96, 0.024, 0.045, 0xf7ffff, 0.58, 0.009, 0, sword, true);
const rivalSword = sword.clone();
const glow = box(0.96, 0.085, 0.08, 0x55ffed, 0.58, 0, 0, sword, true);
Object.assign(glow.material, { transparent: true, opacity: 0.48, blending: T.AdditiveBlending, depthWrite: false });
rivalSword.children[3].material = new T.MeshBasicMaterial({ color: 0xff954a });
scene.add(rivalSword);
const spar = document.querySelector('#spar');
const score = document.querySelector('#score');
const stick = document.querySelector('#stick');
let movementId = null,
    gesture = null;
function clearStick() {
    movementId = null;
    stick.firstElementChild.style.transform = '';
    send('move', new V());
}
function ring(color, r) {
    const m = new T.Mesh(
        new T.RingGeometry(r * 0.68, r, 36),
        new T.MeshBasicMaterial({ color, depthTest: false, transparent: true }),
    );
    m.renderOrder = 8;
    scene.add(m);
    m.visible = false;
    return m;
}
const guide = ring(0xffffff, 0.032);
guide.material.opacity = 0.85;
const control = ring(0x42ffdd, 0.056),
    target = ring(0xffac45, 0.075),
    impact = ring(0xffec98, 0.08);
const facing = new V(1, 0, 0);
const vertical = new V(0, 1, 0);
const directionNames = ['왼쪽', '상단', '오른쪽', '하단'];
class CutTrail {
    constructor(color) {
        const geo = new T.BufferGeometry();
        this.samples = [];
        this.vertices = new T.BufferAttribute(new Float32Array(12 * 18), 3);
        geo.setAttribute('position', this.vertices);
        this.mesh = new T.Mesh(
            geo,
            new T.MeshBasicMaterial({ color, transparent: true, opacity: 0.28, side: T.DoubleSide, depthWrite: false }),
        );
        this.mesh.frustumCulled = false;
        scene.add(this.mesh);
    }
    update(blade, now) {
        if (blade?.target && (!blade.kind || blade.cutting))
            this.samples.push({ root: new V().copy(blade.hand).lerp(blade.tip, 0.43), tip: blade.tip, time: now });
        while (this.samples.length && (this.samples.length > 13 || now - this.samples[0].time > 108))
            this.samples.shift();
        let n = 0;
        for (let i = 1; i < this.samples.length; i++) {
            const a = this.samples[i - 1],
                b = this.samples[i];
            for (const p of [a.root, a.tip, b.tip, a.root, b.tip, b.root]) this.vertices.setXYZ(n++, p.x, p.y, p.z);
        }
        this.vertices.needsUpdate = true;
        this.mesh.geometry.setDrawRange(0, n);
    }
}
const trails = [new CutTrail(0x66ffef), new CutTrail(0xff833b)];
const marks = directionNames.map((_, i) => {
    const arc = new T.Mesh(
        new T.RingGeometry(Stroke.reach - 0.035, Stroke.reach, 20, 1, Math.PI - (i * Math.PI) / 2 - 0.42, 0.84),
        new T.MeshBasicMaterial({ transparent: true, depthTest: false }),
    );
    arc.renderOrder = 6;
    const warning = new T.Mesh(
        arc.geometry,
        new T.MeshBasicMaterial({ color: 0xff683a, transparent: true, depthTest: false }),
    );
    warning.renderOrder = 7;
    arc.add(warning);
    scene.add(arc);
    return arc;
});
const sparks = Array.from({ length: 14 }, (_, i) => {
    const mesh = box(0.12, 0.014, 0.012, i % 2 ? 0xffba42 : 0xffffd2, 0, 0, 0, scene, true);
    mesh.visible = false;
    mesh.material.depthTest = false;
    mesh.material.transparent = true;
    mesh.renderOrder = 12;
    return mesh;
});
let audio;
window.addEventListener('pointerdown', () => {
    if (!window.AudioContext) return;
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume();
});
function clang() {
    if (!audio || audio.state !== 'running') return;
    for (const [frequency, gain, life] of [
        [310, 0.11, 0.07],
        [1130, 0.055, 0.18],
        [2410, 0.038, 0.28],
        [3960, 0.03, 0.22],
        [5280, 0.016, 0.11],
    ]) {
        const oscillator = audio.createOscillator(),
            level = audio.createGain(),
            t = audio.currentTime;
        oscillator.type = 'triangle';
        oscillator.frequency.value = frequency;
        level.gain.setValueAtTime(gain, t);
        level.gain.exponentialRampToValueAtTime(0.0001, t + life);
        oscillator.connect(level).connect(audio.destination);
        oscillator.start(t);
        oscillator.stop(t + life);
    }
}
const worker = new Worker(URL.createObjectURL(new Blob([WORKER_CODE], { type: 'text/javascript' })));
worker.onerror = () => (status.textContent = '연습장을 불러오지 못했어요. 새로고침해 주세요.');
const send = (type, value) => worker.postMessage({ type, value });
const keys = new Set(),
    ray = new T.Raycaster(),
    plane = new T.Plane(new V(0, 0, 1), 0);
let state,
    pointer = null,
    lastId = 0,
    flash = 0,
    ready = false;
function select(mode) {
    for (const key of ['tip', 'center']) document.getElementById(key).setAttribute('aria-pressed', key === mode);
    send('mode', mode);
}
function stop() {
    keys.clear();
    send('blade', { kind: 'cancel' });
    gesture = null;
    pointer = null;
    clearStick();
}
function reset() {
    stop();
    send('reset');
    lastId = 0;
    flash = 0;
}
for (const key of ['tip', 'center']) document.getElementById(key).onclick = () => select(key);
document.querySelector('#reset').onclick = reset;
spar.onclick = () => {
    const enabled = spar.getAttribute('aria-pressed') !== 'true';
    spar.setAttribute('aria-pressed', enabled);
    spar.textContent = enabled ? '대련' : '연습';
    stop();
    lastId = flash = 0;
    send('spar', enabled);
};
window.onblur = stop;
document.onvisibilitychange = () => {
    if (document.hidden) stop();
};

window.onkeydown = window.onkeyup = (e) => {
    if (e.repeat) return;
    const down = e.type === 'keydown';
    if (down && e.code === 'KeyR') reset();
    if (down && ['Digit1', 'Digit2'].includes(e.code)) select(e.code === 'Digit1' ? 'tip' : 'center');
    if (down) keys.add(e.code);
    else keys.delete(e.code);
    send('move', new V(keys.has('KeyD') - keys.has('KeyA'), 0, keys.has('KeyS') - keys.has('KeyW')));
};
function project(e) {
    ray.setFromCamera({ x: (2 * e.clientX) / innerWidth - 1, y: 1 - (2 * e.clientY) / innerHeight }, camera);
    const chest = new V().copy(state.players[0][1][0]).addScaledVector(facing, Stroke.guardDepth);
    plane.setFromNormalAndCoplanarPoint(facing, chest);
    const goal = ray.ray.intersectPlane(plane, new V());
    if (!goal) return;
    guide.position.copy(goal);
    const d = goal.sub(chest);
    const lateral = facing.clone().cross(vertical);
    const back = ray.ray.direction.clone().divideScalar(-ray.ray.direction.dot(facing));
    return { x: d.dot(lateral), y: d.y, rayX: back.dot(lateral), rayY: back.y };
}
function input(kind, point) {
    send('blade', { kind, point });
}
function hover(e) {
    pointer = { clientX: e.clientX, clientY: e.clientY };
    const p = project(e);
    if (p) input('hover', p);
}
canvas.oncontextmenu = (e) => e.preventDefault();

// Keep the stick and sword independent, including cancellation by the OS.
function steer(e) {
    if (movementId !== e.pointerId) return;
    const rect = stick.getBoundingClientRect(),
        limit = rect.width * 0.35;
    const v = new V(
        (e.clientX - rect.left - rect.width / 2) / limit,
        0,
        (e.clientY - rect.top - rect.height / 2) / limit,
    ).clampLength(0, 1);
    stick.firstElementChild.style.transform = 'translate(' + v.x * limit + 'px,' + v.z * limit + 'px)';
    send('move', v.length() < 0.12 ? new V() : v);
}
stick.onpointerdown = (e) => {
    if (movementId !== null) return;
    movementId = e.pointerId;
    stick.setPointerCapture(movementId);
    steer(e);
};
stick.onpointermove = steer;
stick.onpointerup =
    stick.onpointercancel =
    stick.onlostpointercapture =
        (e) => {
            if (e.pointerId === movementId) clearStick();
        };
canvas.onpointerdown = (e) => {
    if (!state || state.cut || gesture !== null) return;
    if (e.pointerType === 'mouse') {
        if (e.button === 0 || e.button === 2) input(e.button === 2 ? 'heavy' : 'light');
        return;
    }
    gesture = e.pointerId;
    canvas.setPointerCapture(gesture);
    hover(e);
};
canvas.onpointermove = (e) => {
    if (!state || state.cut) return;
    if (e.pointerType === 'mouse' || gesture === e.pointerId) hover(e);
};
canvas.onpointerleave = () => {
    if (gesture === null) pointer = null;
};
canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
        (e) => {
            if (gesture !== e.pointerId) return;
            gesture = null;
            pointer = null;
        };
for (const kind of ['light', 'heavy']) {
    const button = document.getElementById(kind);
    button.onpointerdown = (e) => {
        if (e.button === 0 && state && !state.cut) input(kind);
    };
    button.onclick = (e) => {
        if (e.detail === 0) input(kind);
    };
    button.oncontextmenu = (e) => e.preventDefault();
}
worker.onmessage = ({ data }) => {
    data.injuries = data.wounds.map((w, i) => (data.cut?.victim === i ? data.cut : w));
    data.injuries.forEach((injury, i) => {
        if (injury?.surfaces || (!injury && state?.injuries[i])) fragments[i].begin(injury);
    });
    state = data;
    if (!ready) {
        ready = true;
        frame();
    }
};
function resize() {
    renderer.setPixelRatio(Math.min(devicePixelRatio, matchMedia('(pointer:coarse)').matches ? 1.5 : 2));
    renderer.setSize(innerWidth, innerHeight, false);
}
window.onresize = resize;
resize();
function stance({ x, y }) {
    if (!state.outside) return '방어 자세 · 표시 밖에서 베기';
    const side = x < 0 ? '왼쪽' : '오른쪽';
    if (Math.abs(y) < Math.abs(x) * 0.42) return side + ' 횡베기';
    const verticalCut = y > 0 ? '내려베기' : '올려베기';
    return Math.abs(x) < Math.abs(y) * 0.42 ? verticalCut : side + ' 대각선 ' + verticalCut;
}
function frame() {
    const { players: poses, hand, tip, target: p, result, ratio } = state;
    players.forEach((v, i) => v.update(poses[i]));
    state.injuries.forEach((injury, i) => {
        roots[i].visible = !injury;
        fragments[i].update(injury);
    });
    const a = new V().copy(poses[0][0][0]),
        b = new V().copy(poses[1][0][0]),
        mid = a.clone().lerp(b, 0.5);
    const aspect = innerWidth / innerHeight,
        h = Math.max(3.45, (a.distanceTo(b) * 0.57 + 2.55) / aspect, 2.4 + a.distanceTo(b) * 0.58);
    if (state.cut) {
        const t = state.cut.seconds;
        const focus = Math.min(1, t * 6) * Math.max(0, 1 - t / 1.55);
        mid.lerp(state.cut.point, 0.48 * focus);
        mid.y = 1.16;
    }
    Object.assign(camera, { top: h / 2, bottom: -h / 2, left: (-h * aspect) / 2, right: (h * aspect) / 2 });
    facing.subVectors(b, a).setY(0).normalize();
    const right = facing.clone().cross(vertical);
    camera.position.copy(mid).addScaledVector(facing, -8.7).addScaledVector(right, 5.3).setY(5.5);
    backdrop.rotation.y = Math.atan2(-facing.x, -facing.z);
    backdrop.position.copy(mid).setY(0);
    camera.lookAt(mid.x, 1.16, mid.z);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    if (pointer && !state.cut) hover(pointer);
    sword.position.copy(hand);
    sword.quaternion.setFromUnitVectors(new V(1, 0, 0), new V().subVectors(tip, hand).normalize());
    const rival = state.opponent;
    rivalSword.visible = !!rival;
    if (rival) {
        rivalSword.position.copy(rival.hand);
        rivalSword.quaternion.setFromUnitVectors(new V(1, 0, 0), new V().subVectors(rival.tip, rival.hand).normalize());
    }
    const now = performance.now();
    trails[0].update(state, now);
    trails[1].update(rival, now);
    glow.visible = state.cutting && !state.cut;
    marks.forEach((mark, i) => {
        mark.visible = !state.cut;
        const warning = state.warning === directionNames[i] || (rival?.target && rival.lane === i - 1);
        const selected = state.mark === i;
        const lit = selected && state.cutting;
        mark.position.copy(poses[0][1][0]).addScaledVector(facing, Stroke.guardDepth);
        // Match project() even at an oblique camera angle.
        mark.quaternion.setFromUnitVectors(new V(0, 0, 1), facing.clone().negate());
        mark.material.color.set(lit ? 0xeaffff : selected ? (state.outside ? 0x3effd5 : 0x9fcfff) : 0xffffff);
        mark.material.opacity = lit ? 1 : selected ? (state.outside ? 0.88 : 0.49) : 0.28;
        mark.material.blending = lit ? T.AdditiveBlending : T.NormalBlending;
        mark.children[0].visible = Boolean(warning);
        mark.children[0].scale.setScalar(1.16 + 0.04 * Math.sin(now * 0.021));
    });
    score.hidden = !rival;
    const values = [
        (state.wounds[0] ? (state.side === 'left' ? '왼손' : '오른손') : '나') + '　' + state.score[0],
        state.score[1] +
            '　' +
            (state.wounds[1] && rival ? (rival.side === 'left' ? '상대 왼손' : '상대 오른손') : '상대'),
    ];
    values.forEach((value, i) => {
        if (score.children[i].textContent !== value) score.children[i].textContent = value;
    });
    guide.visible = !state.cut && !!pointer && !p;
    control.visible = !state.cut;
    control.material.color.set(state.outside ? 0x42ffdd : 0x9fcfff);
    control.quaternion.copy(camera.quaternion);
    guide.quaternion.copy(camera.quaternion);
    impact.quaternion.copy(camera.quaternion);
    target.quaternion.copy(camera.quaternion);
    control.position.copy(hand).lerp(tip, ratio);
    target.visible = !state.cut && !!p;
    if (p) target.position.copy(p);
    if (result && result.id !== lastId) {
        if (result.impulse) clang();
        if (result.metrics && audio?.state === 'running') {
            const t = audio.currentTime,
                tone = audio.createOscillator(),
                gain = audio.createGain();
            tone.type = 'triangle';
            tone.frequency.setValueAtTime(196, t);
            tone.frequency.exponentialRampToValueAtTime(40, t + 0.12);
            gain.gain.setValueAtTime(0.36, t);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.19);
            tone.connect(gain).connect(audio.destination);
            tone.start(t);
            tone.stop(t + 0.2);
        }
        lastId = result.id;
        flash = performance.now() + 850;
    }
    const remain = flash - performance.now();
    impact.visible = !state.cut && !!result?.pos && remain > 530;
    if (impact.visible) {
        impact.position.copy(result.pos);
        impact.scale.setScalar(1 + (850 - remain) / 125);
        impact.material.opacity = (remain - 530) / 320;
    }

    sparks.forEach((mesh, i) => {
        mesh.visible = !!result?.impulse && remain > 600;
        if (!mesh.visible) return;
        const t = (850 - remain) / 250,
            angle = i * 2.4,
            radius = (0.06 + t * 0.52) * (0.64 + (i % 4) * 0.14);
        mesh.position
            .set(radius * Math.cos(angle), radius * Math.sin(angle) - t * t * 0.13, 0)
            .applyQuaternion(camera.quaternion)
            .add(result.pos);
        mesh.quaternion.copy(camera.quaternion);
        mesh.rotateZ(angle);
        mesh.scale.x = (1 - t) * 1.35;
        mesh.material.opacity = 1 - t * t;
    });
    const incoming = !state.cut && (state.warning || rival?.target);
    const action = state.kind === 'heavy' ? '강베기' : '베기';
    const label = state.cut
        ? result.label
        : state.warning
          ? state.warning + '에서 공격'
          : rival?.target
            ? '상대 공격'
            : state.phase === 'draw'
              ? state.outside
                  ? action + ' 준비'
                  : '거리 부족 · 표시 밖에서 시작'
              : state.phase === 'swing'
                ? !state.outside
                    ? '거리 부족 · 표시 밖에서 시작'
                    : state.cutting
                      ? action + ' · 절단 가능'
                      : action
                : state.phase === 'recover' && !(remain > 0 && result)
                  ? '자세 회복'
                  : remain > 0 && result
                    ? result.label + (result.impulse && rival?.stun && !state.stun ? ' · 반격 기회' : '')
                    : stance(state.pose);
    const tone =
        incoming || label.includes('피격')
            ? 'warning'
            : label.startsWith('막기') || label.startsWith('쳐내기') || label.includes('적중')
              ? 'good'
              : '';
    for (const kind of ['light', 'heavy']) {
        const button = document.getElementById(kind);
        const busy = !!(state.phase || state.stun || state.cut);
        if (button.disabled !== busy) button.disabled = busy;
    }
    if (status.dataset.tone !== tone) status.dataset.tone = tone;
    if (status.textContent !== label) status.textContent = label;
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
}
