import { SteelEffects } from './view/steel-effects.js';
import { createDOMInput } from '../../sdk/input.js';
import { DuelResponse } from '../shared/duel-response.js';
import { SwordFace } from './view/face.js';
import { Arena } from './ui/arena.js';
import { changeVolume, impactSound, swing } from './audio/steel.js';
import { PracticeHall } from './view/hall.js';
import { SwordRingView } from './view/ring-view.js';
import { Stroke } from './simulation/stroke.js';
import { BladeGeometry } from './simulation/geometry.js';
import { CutView } from './view/cut-view.js';
import { FruitView } from './view/fruit-view.js';
import * as T from 'three';
import { fighter as athleteView } from './view/fighter.js';
/* global WORKER_CODE */
const canvas = document.querySelector('canvas'),
    status = document.querySelector('#status');
const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-3, 3, 2, -2, 0.1, 65);
const renderer = new T.WebGLRenderer({ canvas, antialias: true });
const response = new DuelResponse(canvas);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFShadowMap;
const V = T.Vector3;
scene.background = new T.Color(0x121b30);
scene.add(new T.HemisphereLight(0xfff6ea, 0xd6b2a2, 1.53));
const sun = new T.DirectionalLight(0xffedcf, 2.48);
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
const hall = new PracticeHall();
scene.add(hall);
const ringView = new SwordRingView(scene, hall);
const roots = [new T.Group(), new T.Group()];
scene.add(...roots);
const fruitViews = [new FruitView(), new FruitView()];
scene.add(...fruitViews);
const faces = roots.map((_, i) => new SwordFace(scene, i));
const players = [athleteView(roots[0], 0xfff8eb, 0x086661), athleteView(roots[1], 0x24304b, 0xd66943)];
const fragments = roots.map(() => new CutView(scene, roots));
const sword = new T.Group();
scene.add(sword);
box(0.26, 0.045, 0.05, 0x151e25, -0.03, 0, 0, sword);
box(0.044, 0.28, 0.07, 0xeab96a, BladeGeometry.guard, 0, 0, sword);
box(
    BladeGeometry.edgeLength,
    BladeGeometry.width,
    BladeGeometry.thickness,
    0x526a83,
    BladeGeometry.center,
    0,
    0,
    sword,
);
box(BladeGeometry.edgeLength, 0.024, 0.045, 0xf7ffff, BladeGeometry.center, 0.009, 0, sword, true);
const rivalSword = sword.clone();
const glow = box(BladeGeometry.edgeLength, 0.085, 0.08, 0x55ffed, BladeGeometry.center, 0, 0, sword, true);
Object.assign(glow.material, { transparent: true, opacity: 0.48, blending: T.AdditiveBlending, depthWrite: false });
rivalSword.children[3].material = new T.MeshBasicMaterial({ color: 0xff954a });
scene.add(rivalSword);
const bladeMeshes = [sword, rivalSword].map((group) => group.children.slice(2, 4));
const bladeMaterials = bladeMeshes.map((meshes) => meshes.map((mesh) => mesh.material));
const woodenMaterials = [
    new T.MeshStandardMaterial({ color: 0x9e6034, roughness: 0.93 }),
    new T.MeshStandardMaterial({ color: 0xd9a05c, roughness: 0.95 }),
];

const score = document.querySelector('#score');
const stick = document.querySelector('#stick');
let movementId = null,
    gesture = null,
    eligible = null;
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
const directionNames = Stroke.directions;
const steel = new SteelEffects(scene);
const marks = directionNames.map((_, i) => {
    const arc = new T.Mesh(
        new T.RingGeometry(
            Stroke.reach - Stroke.markWidth,
            Stroke.reach,
            20,
            1,
            Math.PI - (i * Math.PI) / 2 - 0.42,
            0.84,
        ),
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
const worker = new Worker(URL.createObjectURL(new Blob([WORKER_CODE], { type: 'text/javascript' })));
worker.onerror = () =>
    (document.querySelector('#version').textContent = status.textContent =
        '도장을 불러오지 못했어요. 새로고침해 주세요.');
const send = (type, value) => arena.input(type, value);
const keys = new Set(),
    ray = new T.Raycaster(),
    plane = new T.Plane(new V(0, 0, 1), 0);
let state,
    pointer = null,
    lastId = 0,
    flash = 0,
    ready = false;
function stop() {
    keys.clear();
    send('blade', { kind: 'cancel' });
    touch.releaseAll();
    gesture = eligible = null;
    pointer = null;
    clearStick();
}
const arena = new Arena(worker, present, stop, changeVolume, () => ringView.prepare(renderer, camera));
window.onblur = stop;
document.onvisibilitychange = () => {
    if (document.hidden) stop();
};

window.onkeydown = window.onkeyup = (e) => {
    if (e.repeat) return;
    const down = e.type === 'keydown';
    if (down && e.code === 'Escape' && arena.playing) {
        e.preventDefault();
        arena.menu();
        return;
    }
    if (!arena.playing) return;
    if (down && e.code === 'KeyR' && !arena.online) return arena.start(arena.mode);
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
function strike(kind, sample) {
    if (!sample || !Stroke.outside(sample)) return;
    if (arena.online && !state.phase && !state.stun) response.press(pointer.clientX, pointer.clientY, kind === 'heavy');
    send('blade', { kind });
}
function hover(e) {
    pointer = { clientX: e.clientX, clientY: e.clientY };
    const p = project(e);
    if (p) send('blade', { kind: 'hover', point: p });
    return p;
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
    if (!arena.playing || !state || state.cut || gesture !== null || e.pointerType !== 'mouse') return;
    if (e.button === 0 || e.button === 2) strike(e.button === 2 ? 'heavy' : 'light', hover(e));
};
canvas.onpointermove = (e) => {
    if (arena.playing && state && !state.cut && e.pointerType === 'mouse' && gesture === null) hover(e);
};
canvas.onpointerleave = () => {
    if (gesture === null) pointer = null;
};
// GameKit resolves a hold once, or a tap on release. A guard drag only aims.
const touch = createDOMInput({
    target: canvas,
    touchAction: 'none',
    excludeTarget: (_, e) => e.pointerType === 'mouse' || !arena.playing || !state || state.cut || gesture !== null,
    gestures: { tap: 'light', hold: 'heavy', holdMs: 220, track: true },
    onPointer({ type, pointerId, originalEvent: e }) {
        if (type === 'down') {
            gesture = pointerId;
            const sample = hover(e);
            eligible = sample && Stroke.outside(sample) && !state.phase && !state.stun ? pointerId : null;
        } else if (pointerId === gesture) {
            if (type === 'move') {
                const sample = hover(e);
                if (!sample || !Stroke.outside(sample)) eligible = null;
            } else if (type === 'up' || type === 'cancel') {
                if (type === 'cancel') eligible = null;
                gesture = null;
                pointer = null;
            }
        }
    },
    onGesture({ pointerId, x, y, action }) {
        if (eligible !== pointerId || !arena.playing || !state || state.cut) return;
        eligible = null;
        strike(action, hover({ clientX: x, clientY: y }));
        if (gesture === null) pointer = null;
    },
});
function present(data) {
    if (data === state) return;
    if (data.tick < (state?.tick || 0)) {
        lastId = flash = 0;
        steel.reset();
        fruitViews.forEach((view) => view.clearFruit());
    }
    if (data.phase === 'swing' && state?.phase !== 'swing') swing(data.kind === 'heavy');

    data.injuries.forEach((injury, i) => {
        if (injury?.surfaces !== state?.injuries[i]?.surfaces) fragments[i].begin(injury);
    });
    if (data.net) response.receive(data.phase);
    steel.record(data);
    if (!!data.ring !== !!state?.ring) {
        ringView.select(data.ring);
        bladeMeshes.forEach((meshes, i) =>
            meshes.forEach((mesh, j) => (mesh.material = data.ring ? woodenMaterials[j] : bladeMaterials[i][j])),
        );
    }
    state = data;
    if (!ready) {
        ready = true;
        frame();
    }
}
function resize() {
    const mobile = matchMedia('(pointer:coarse)').matches;
    renderer.setPixelRatio(
        Math.min(
            devicePixelRatio,
            mobile ? 1.5 : 2,
            Math.sqrt((mobile ? 1400000 : 3500000) / (innerWidth * innerHeight)),
        ),
    );
    renderer.setSize(innerWidth, innerHeight, false);
}
window.onresize = resize;
resize();
function stance({ x, y }) {
    if (!state.outside) return state.fruit ? '표시 밖에서 베기' : '방어 자세 · 표시 밖에서 베기';
    const side = x < 0 ? '왼쪽' : '오른쪽';
    if (Math.abs(y) < Math.abs(x) * 0.42) return side + ' 횡베기';
    const verticalCut = y > 0 ? '내려베기' : '올려베기';
    return Math.abs(x) < Math.abs(y) * 0.42 ? verticalCut : side + ' 대각선 ' + verticalCut;
}
function frame() {
    if (arena.panel.element.open && arena.mode === 'demo') {
        requestAnimationFrame(frame);
        return;
    }
    arena.review(performance.now());
    const demo = arena.mode === 'demo',
        angle = arena.replay.angle;
    const controls = !demo && !angle && !state.ring?.loss && !state.fruit?.finished;

    const { players: poses, hand, tip, target: p, result, ratio } = state;
    players.forEach((v, i) => v.update(poses[i]));
    state.injuries.forEach((injury, i) => {
        roots[i].visible = !injury && !(i === 1 && state.fruit);
        fragments[i].update(injury);
    });
    const a = new V().copy(poses[0][0][0]),
        b = new V().copy(poses[1][0][0]),
        mid = a.clone().lerp(b, 0.5);
    const aspect = innerWidth / innerHeight,
        h = Math.max(
            demo || state.ring ? 4.8 : 3.45,
            (a.distanceTo(b) * 0.57 + 2.55) / aspect,
            2.4 + a.distanceTo(b) * 0.58,
        );
    if (state.cut) {
        const t = state.cut.seconds;
        const focus = Math.min(1, t * 6) * Math.max(0, 1 - t / 1.55);
        mid.lerp(state.cut.point, 0.48 * focus);
        mid.y = 1.16;
    }
    Object.assign(camera, { top: h / 2, bottom: -h / 2, left: (-h * aspect) / 2, right: (h * aspect) / 2 });
    facing.subVectors(b, a).setY(0).normalize();
    const right = facing.clone().cross(vertical);
    const orbit = demo
        ? 1.1 + Math.sin(performance.now() / 4400) * 0.24
        : angle
          ? [0, 1.48, -0.87, 2.88][angle]
          : 0.547;
    camera.position
        .copy(mid)
        .addScaledVector(facing, -10.19 * Math.cos(orbit))
        .addScaledVector(right, 10.19 * Math.sin(orbit))
        .setY(demo ? 3.4 : angle === 2 ? 7 : 5.5);
    if (demo) camera.position.y += 0.1;
    if (state.cut && !angle)
        camera.position.addScaledVector(
            right,
            Math.sin(state.cut.seconds * 67) * Math.max(0, 0.12 - state.cut.seconds) * 0.48,
        );

    camera.lookAt(mid.x, state.ring?.loss ? Math.min(0.5, mid.y) : 1.16, mid.z);
    if (state.ring) {
        const heading = Math.atan2(camera.position.x - mid.x, camera.position.z - mid.z);
        ringView.paint(state, camera, aspect, arena.replay, heading);
    } else {
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
    }
    faces.forEach((face, i) => {
        face.paint(camera, state);
        if (i === 1 && state.fruit) face.head.visible = false;
    });
    fruitViews.forEach((view, i) => view.update(state.fruit?.targets[i]));
    if (arena.playing && pointer && !state.cut) hover(pointer);
    sword.position.copy(hand);
    sword.quaternion.setFromUnitVectors(new V(1, 0, 0), new V().subVectors(tip, hand).normalize());
    const rival = state.opponent;
    rivalSword.visible = !!rival;
    if (rival) {
        rivalSword.position.copy(rival.hand);
        rivalSword.quaternion.setFromUnitVectors(new V(1, 0, 0), new V().subVectors(rival.tip, rival.hand).normalize());
    }
    const now = performance.now();
    steel.update(state, camera);
    glow.visible = state.cutting && !state.cut;
    glow.scale.set(1, state.fruit ? BladeGeometry.width / 0.085 : 1, state.fruit ? BladeGeometry.thickness / 0.08 : 1);
    marks.forEach((mark, i) => {
        mark.visible = controls && !state.cut;
        const warning = state.warning === directionNames[i];
        const selected = state.mark === i;
        const lit = selected && state.cutting;
        mark.position.copy(poses[0][1][0]).addScaledVector(facing, Stroke.guardDepth);
        // Match project() even at an oblique camera angle.
        mark.quaternion.setFromUnitVectors(new V(0, 0, 1), facing.clone().negate());
        mark.material.color.set(lit ? 0xeaffff : selected ? (state.outside ? 0x3effd5 : 0x9fcfff) : 0xffffff);
        mark.material.opacity = lit ? 1 : selected ? (state.outside ? 0.88 : 0.49) : 0.28;
        mark.material.blending = lit ? T.AdditiveBlending : T.NormalBlending;
        mark.children[0].visible = Boolean(warning);
        if (warning) mark.children[0].rotation.z = state.warningAngle - (Math.PI - (i * Math.PI) / 2);
        mark.children[0].material.opacity = 0.75 + 0.25 * Math.sin(now * 0.021);
    });
    score.hidden = !rival && !state.fruit;
    const values = [
        (state.wounds[0] ? (state.side === 'left' ? '왼손' : '오른손') : '나') + '　' + state.score[0],
        state.score[1] +
            '　' +
            (state.wounds[1] && rival ? (rival.side === 'left' ? '상대 왼손' : '상대 오른손') : '상대'),
    ];
    if (state.fruit) {
        values[0] = '자른 과일 ' + state.fruit.cuts + ' / ' + state.fruit.total;
        values[1] = state.fruit.target
            ? state.fruit.target.whole
                ? state.fruit.target.name + ' · ' + Math.ceil(state.fruit.target.remaining / 1000) + '초'
                : state.fruit.target.name + ' 베기 성공'
            : state.fruit.finished
              ? '종료'
              : '다음 과일 준비';
    }
    values.forEach((value, i) => {
        if (score.children[i].textContent !== value) score.children[i].textContent = value;
    });
    guide.visible = controls && !state.cut && !!pointer && !p;
    control.visible = controls && !state.cut;
    control.material.color.set(state.outside ? 0x42ffdd : 0x9fcfff);
    control.quaternion.copy(camera.quaternion);
    guide.quaternion.copy(camera.quaternion);
    impact.quaternion.copy(camera.quaternion);
    target.quaternion.copy(camera.quaternion);
    control.position.copy(hand).lerp(tip, ratio);
    target.visible = controls && !state.cut && !!p;
    if (p) target.position.copy(p);
    if (result && result.id !== lastId) {
        impactSound(result);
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

    const incoming = !state.cut && (state.warning || rival?.target);
    const action = state.kind === 'heavy' ? '강베기' : '베기';
    const label = state.ring?.loss
        ? '장외'
        : state.ring?.playerOutside
          ? '장외 위험 · 안쪽으로 이동'
          : state.cut
            ? result.label
            : state.warning
              ? Math.min(Math.abs(Math.cos(state.warningAngle)), Math.abs(Math.sin(state.warningAngle))) > 0.38
                  ? (Math.cos(state.warningAngle) < 0 ? '왼쪽' : '오른쪽') +
                    (Math.sin(state.warningAngle) > 0 ? ' 위' : ' 아래') +
                    '에서 공격'
                  : state.warning + '에서 공격'
              : rival?.target
                ? '상대 공격'
                : state.phase === 'draw'
                  ? action + ' 준비'
                  : state.phase === 'swing'
                    ? state.cutting
                        ? action + (state.ring ? ' · 타격 가능' : state.fruit ? ' · 베기 가능' : ' · 절단 가능')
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
    if (status.dataset.tone !== tone) status.dataset.tone = tone;
    if (status.textContent !== label) status.textContent = label;
    renderer.render(scene, camera);
    if (state.ring) {
        arena.presentedRing(state);
        arena.completeRing(ringView.finishedFall);
    }
    requestAnimationFrame(frame);
}
