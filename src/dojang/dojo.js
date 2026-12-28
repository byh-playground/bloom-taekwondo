import { SpatialHud } from './spatial-hud.js';
import { DojangHost } from './dojang-host.js';
import { PeerPoseView } from './online-pose.js';
import { OnlineDuel } from './online-room.js';
import { AttackBuffer } from './combat.js';
import { createScene } from './scene.js';
import { createNavigation } from '../../sdk/navigation.js';
import { createScenario } from '../../sdk/scenario.js';

const ID = (id) => document.getElementById(id);
const CANVAS = document.querySelector('canvas');
const HUD = ID('result');
const ACTION_LABEL = ID('action-label');
const SCENE = createScene(CANVAS);
const spatialHud = new SpatialHud(SCENE, CANVAS, ID);
const host = new DojangHost({ receive: receiveFrame, event: (event) => online.event(event), error: fail });

const navigation = createNavigation({
    normalize: ({ screen }) => ({ screen: ['main', 'practice', 'match'].includes(screen) ? screen : 'main' }),
});
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const version = document.querySelector('meta[name="bloom-version"]')?.content;
ID('version').textContent = version ? 'v' + version : '';

let state = null,
    paused = false,
    failed = false,
    pending = null,
    epoch = 0,
    reset = false,
    show = false,
    push = null,
    pushIndex = 0,
    jump = false,
    clearAttack = false,
    stamp = 0,
    mark,
    announced = 0,
    until = 0;
const attacks = new AttackBuffer();
const KEYS = new Set(),
    STICK = { x: 0, z: 0, id: null };
const screen = () => document.body.dataset.screen;
let onlinePose;
const online = new OnlineDuel(
    (status) => {
        const labels = {
            search: '매칭 중…',
            waiting: '상대를 기다리는 중…',
            pair: '도장 연결 중…',
            disconnected: '상대와 연결이 끊겼습니다.',
            failed: '연결하지 못했습니다. 다시 시도해 주세요.',
        };
        if (status === 'pair') {
            preview.stop();
            pending = null;
        } else if (status === 'failed' || status === 'disconnected' || status === 'idle') {
            if (screen() === 'main') {
                reset = true;
                startPreview();
            }
        }
        ID('online-status').textContent = labels[status] ?? '';
        ID('online-cancel').hidden = !['search', 'waiting', 'pair'].includes(status);
        if (status === 'disconnected' && screen() !== 'main') navigation.navigate({ screen: 'main' });
        ID('online-start').disabled = !!online.pending;
    },
    () => {
        onlinePose = new PeerPoseView();
        navigation.navigate({ screen: 'match' });
        ID('online-cancel').hidden = true;
        document.body.dataset.seat = online.guest ? 'red' : 'blue';
        ID('restart-match').textContent = '다시 매칭';
        ID('mode-title').textContent = online.guest ? '온라인 · 홍' : '온라인 · 청';
    },
    (frame) => {
        const now = performance.now();
        const first = !onlinePose.presented;
        onlinePose.capture(frame, now);
        CANVAS.dataset.netTick = frame.net.tick;
        CANVAS.dataset.netConfirmed = frame.net.confirmed;
        CANVAS.dataset.netRollbacks = frame.net.rollbacks;
        paintFrame(frame);
        // Navigation, authority and the first aimable pose become available
        // in the same task. A touch never waits for the next display callback.
        if (first) presentOnline(now);
    },
    host,
    undefined,
    applyOnlineConfirmed,
);
const inGame = () => screen() !== 'main';
// 경기 종료 연출(ending) 중에도 Worker는 계속 물리를 진행한다.
const ending = () => state?.match?.phase === 'ending';
const result = () => state?.match?.phase === 'result';
const canStep = () => inGame() && !paused && !failed && !result() && !document.hidden;
const active = () => canStep() && !ending();
const inPractice = () => screen() === 'practice';

function displayAction(label, combo = '', kind = '') {
    if (ACTION_LABEL.textContent !== label) ACTION_LABEL.textContent = label;
    ACTION_LABEL.hidden = !label;
    if (ID('combo').textContent !== combo) ID('combo').textContent = combo;
    ID('combo').hidden = !combo;
    HUD.dataset.kind = kind;
    HUD.hidden = !label && !combo;
}
function clear() {
    push = null;
    show = false;
    KEYS.clear();
    STICK.x = STICK.z = 0;
    STICK.id = null;
    ID('stick').firstElementChild.style.transform = '';
    jump = false;
    attacks.clear();
    clearAttack = true;
    mark = null;
    ID('aim').hidden = true;
}
function updateModal() {
    const ended = inGame() && result();
    const closing = inGame() && ending();
    const blocked = paused || closing || ended;
    ID('pause-panel').hidden = !paused || !inGame() || closing || ended;
    ID('match-result').hidden = !ended;
    for (const node of [
        CANVAS,
        document.querySelector('header'),
        document.querySelector('footer'),
        ID('touch'),
        ID('push'),
        ID('heavy'),
        ID('show'),
    ]) {
        node.inert = blocked;
    }
    CANVAS.tabIndex = inGame() && !blocked ? 0 : -1;
}
function pause(on) {
    if (online.active) return;
    if (!inGame() || ending() || result()) return;
    clear();
    paused = on;
    stamp = 0;
    ID('icon').setAttribute('d', on ? 'M8 5L18 12L8 19Z' : 'M8 5v14M16 5v14');
    ID('pause').setAttribute('aria-label', on ? '계속하기' : '일시 정지');
    displayAction(on ? '일시 정지' : '');
    updateModal();
    (on ? ID('resume') : CANVAS).focus({ preventScroll: true });
}
function requestFrame(command) {
    if (pending || failed || online.pairing || online.active) return false;
    if (
        !host.send({
            type: 'local-frame',
            epoch,
            command: {
                mode: screen() === 'match' ? 'match' : 'practice',
                ...command,
                reset,
            },
        })
    )
        return false;
    pending = { epoch };
    reset = false;
    return true;
}

// 실제 겨루기 Worker의 고정 장면 시연. 메뉴와 본게임은 같은 Worker를
// 재초기화하므로 동시에 실행되거나 타격 수를 공유하지 않는다.
const preview = createScenario({
    definition: {
        seed: 1,
        tickRate: 60,
        endTick: 540,
        loop: true,
        timeline: [
            { tick: 2, kick: 'body' },
            { tick: 180, jump: true },
            { tick: 181, kick: 'high' },
            { tick: 360, move: true },
            { tick: 390, move: false, kick: 'body' },
        ],
    },
    canAdvance: () => !pending && !document.hidden && !failed && !reducedMotion.matches && screen() === 'main',
    createRun() {
        let moving = false;
        reset = true;
        return {
            step({ dtMs, events }) {
                let command = {};
                for (const event of events) {
                    if (event.move !== undefined) moving = event.move;
                    command = { ...command, ...event };
                }
                const aim = command.kick && state?.bag;
                requestFrame({
                    mode: 'match',
                    x: 0,
                    z: moving ? 1 : 0,
                    dt: dtMs / 1000,
                    jump: !!command.jump,
                    attack: aim
                        ? {
                              kind: command.kick === 'high' ? 'heavy' : 'light',
                              target: { ...aim, y: aim.y + (command.kick === 'high' ? 0.45 : 0) },
                          }
                        : null,
                });
            },
            dispose() {},
        };
    },
});
function startPreview() {
    if (screen() !== 'main' || document.hidden || failed || online.pairing || online.active || !host.mode) return;
    if (reducedMotion.matches) {
        preview.stop();
        if (!state && !pending) requestFrame({ mode: 'match', x: 0, z: 0, dt: 1 / 60 });
    } else {
        preview.play();
    }
}
function activate(mode) {
    preview.stop();
    if (mode === 'main' && online.pending) online.leave();
    if (!online.active) {
        onlinePose = null;
        delete document.body.dataset.seat;
        ID('restart-match').textContent = '다시 겨루기';
    }
    epoch++;
    SCENE.resetImpact?.();
    state = null;
    failed = false;
    paused = false;
    reset = true;
    pushIndex = 0;
    mark = null;
    announced = 0;
    until = 0;
    stamp = 0;
    clear();
    for (const key of [
        'x',
        'z',
        'recovery',
        'down',
        'push',
        'jumps',
        'height',
        'demo',
        'winner',
        'phase',
        'playerScreenX',
        'presentedClock',
        'opponentX',
        'opponentY',
        'opponentRootX',
        'opponentRootY',
        'opponentRootZ',
        'opponentRecovery',
        'opponentDown',
        'playerHealth',
        'opponentHealth',
        'maxHealth',
        'matchPhase',
        'matchReason',
        'poise',
        'poiseMax',
        'poiseBroken',
        'targetPoise',
        'targetPoiseMax',
        'targetPoiseBroken',
        'combo',
        'lastLabel',
        'lastKind',
        'lastId',
        'queued',
    ]) {
        delete CANVAS.dataset[key];
    }
    document.body.dataset.screen = mode;
    ID('mode-title').textContent = mode === 'match' ? '겨루기' : '자유 연습';
    document.title = 'BLOOM 태권도' + (mode === 'main' ? '' : ' · ' + ID('mode-title').textContent);
    CANVAS.setAttribute('aria-label', mode === 'main' ? '태권도 시연' : '태권도 ' + ID('mode-title').textContent);
    ID('match-hud').hidden = mode === 'main';
    ID('finish-call').hidden = true;
    ID('menu-error').hidden = true;
    // A loading HUD is not an authoritative reset acknowledgement.
    ID('hits').textContent = '—';
    displayHealth('player', null, null);
    displayHealth('opponent', null, null);
    displayPoise('player', null);
    displayPoise('target', null);
    ID('match-time').textContent = '—';
    ID('cue').hidden = true;
    ID('aim').hidden = true;
    ID('icon').setAttribute('d', 'M8 5v14M16 5v14');
    ID('pause').setAttribute('aria-label', '일시 정지');
    displayAction(mode === 'main' ? '' : '도장 준비 중…');
    updateModal();
    if (mode === 'main') {
        ID('match-start').focus({ preventScroll: true });
        startPreview();
    } else {
        CANVAS.focus({ preventScroll: true });
    }
}
const goHome = () => {
    if (!ending()) navigation.navigate({ screen: 'main' });
};
for (const id of ['home', 'pause-home', 'result-home']) ID(id).onclick = goHome;
for (const id of ['reset', 'pause-restart', 'restart-match']) {
    ID(id).onclick = () => {
        if (online.active) {
            if (result()) {
                navigation.navigate({ screen: 'main' });
                online.join(version ?? '0.4.3');
            }
            return;
        }
        if (inGame() && !ending()) activate(screen());
    };
}
ID('online-start').onclick = () => online.join(version ?? '0.4.3');
ID('online-cancel').onclick = () => online.leave();
ID('match-start').onclick = () => {
    online.leave();
    navigation.navigate({ screen: 'match' });
};
ID('practice-start').onclick = () => {
    online.leave();
    navigation.navigate({ screen: 'practice' });
};
ID('pause').onclick = () => pause(!paused);
ID('resume').onclick = () => pause(false);
ID('reload').onclick = () => location.reload();
ID('show').onclick = () => {
    if (active() && inPractice()) show = true;
};
navigation.subscribe(({ screen: mode }) => activate(mode), { immediate: true });
ID('match-start').disabled = ID('practice-start').disabled = false;
window.addEventListener('blur', clear);
document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        preview.pause();
        stamp = 0;
        if (online.active) online.leave('disconnected');
        else if (inGame()) pause(true);
    } else {
        startPreview();
    }
});
reducedMotion.addEventListener('change', () => {
    if (screen() !== 'main') return;
    if (reducedMotion.matches) preview.stop();
    startPreview();
});
window.addEventListener('keydown', (e) => {
    if (!inGame() || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.code === 'Escape' || e.code === 'KeyP') {
        e.preventDefault();
        if (!e.repeat) pause(!paused);
        return;
    }
    if (!active() || (e.code === 'Space' && e.target.closest?.('button'))) return;
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyR', 'KeyQ', 'KeyE'].includes(e.code)) {
        e.preventDefault();
        if (e.repeat) return;
        if (e.code === 'KeyR') {
            ID('reset').click();
        } else {
            if (e.code === 'Space') jump = true;
            if (inPractice() && e.code === 'KeyE') ID('heavy').click();
            if (inPractice() && e.code === 'KeyQ') ID('push').click();
            KEYS.add(e.code);
        }
    }
});
window.addEventListener('keyup', (e) => KEYS.delete(e.code));
function rememberAttack(kind, point) {
    if (!active() || !state || !point) return;
    const target = { x: point.x, y: point.y, z: point.z };
    // Worker가 처리 중인 동안에도 마지막 입력 하나만 보존한다.
    attacks.put({ kind, target }, performance.now() / 1000);
    mark = { point: target, end: state.clock + 0.67 };
    ID('aim').dataset.kind = kind;
    // Discrete commands do not wait for a render callback when the Worker is free.
    submitFrame();
}
function aimAttack(event, kind) {
    if (!state || !active()) return;
    event.preventDefault();
    CANVAS.focus();
    const visible = online.active ? onlinePose?.presented : state;
    if (visible) rememberAttack(kind, SCENE.target(event.clientX, event.clientY, visible));
}
// 마우스는 chord(좌·우 버튼을 연속/동시 누름)에서도 버튼마다 발생하는
// mousedown을 쓴다. 터치는 한 번의 pointerdown만 처리한다.
CANVAS.addEventListener('mousedown', (event) => {
    if (event.button === 0 || event.button === 2) aimAttack(event, event.button === 2 ? 'heavy' : 'light');
});
CANVAS.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'mouse' && (event.button === 0 || event.button === 2)) {
        event.preventDefault(); // 터치 호환 mousedown의 중복 공격 방지
        aimAttack(event, event.button === 2 ? 'heavy' : 'light');
    }
});
document.addEventListener('contextmenu', (event) => {
    if (inGame()) event.preventDefault();
});
function autoHeavy() {
    const visible = online.active ? onlinePose?.presented : state;
    if (visible) rememberAttack('heavy', visible.bag);
}
ID('attack-heavy').onpointerdown = (event) => {
    if (event.button === 0) autoHeavy();
};
ID('attack-heavy').onclick = (event) => {
    // 키보드로 버튼을 활성화할 때만 click을 별도 처리한다.
    if (event.detail === 0) autoHeavy();
};
function joystick(e) {
    if (STICK.id !== e.pointerId) return;
    const B = ID('stick').getBoundingClientRect(),
        X = e.clientX - B.x - B.width / 2,
        Z = e.clientY - B.y - B.height / 2,
        L = Math.max(B.width * 0.29, Math.hypot(X, Z));
    STICK.x = X / L;
    STICK.z = Z / L;
    ID('stick').firstElementChild.style.transform = 'translate(' + STICK.x * 26 + 'px,' + STICK.z * 26 + 'px)';
}
ID('stick').onpointerdown = (e) => {
    if (!active()) return;
    STICK.id = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    joystick(e);
};
ID('stick').onpointermove = joystick;
ID('stick').onlostpointercapture = (e) => {
    if (STICK.id === e.pointerId) {
        STICK.id = null;
        STICK.x = STICK.z = 0;
        ID('stick').firstElementChild.style.transform = '';
    }
};
function shove(strength) {
    if (!active() || !inPractice() || !state) return;
    const ANGLE = Math.PI + (pushIndex * Math.PI) / 2;
    push = { x: strength * Math.cos(ANGLE), z: strength * Math.sin(ANGLE) };
    pushIndex = (pushIndex + 1) % 4;
}
ID('push').onclick = () => shove(4.4);
ID('heavy').onclick = () => shove(10);
ID('jump').onpointerdown = () => {
    if (active()) jump = true;
};

function fail(error) {
    if (error) console.error(error);
    failed = true;
    pending = null;
    preview.pause();
    clear();
    if (inGame()) displayAction('실행 오류 · 새로고침해 주세요');
    else ID('menu-error').hidden = false;
}
function displayHealth(side, health, maxHealth) {
    const meter = ID(side + '-health-meter');
    const fill = ID(side + '-health-fill');
    if (health === null) {
        ID(side + '-health').textContent = '—';
        delete meter.dataset.health;
        delete meter.dataset.maxHealth;
        for (const attribute of ['aria-valuemin', 'aria-valuemax', 'aria-valuenow']) meter.removeAttribute(attribute);
        fill.style.transform = 'scaleX(0)';
        return;
    }
    if (meter.dataset.health === String(health) && meter.dataset.maxHealth === String(maxHealth)) return;
    ID(side + '-health').textContent = String(Math.ceil(health));
    meter.dataset.health = String(health);
    meter.dataset.maxHealth = String(maxHealth);
    meter.setAttribute('aria-valuemin', '0');
    meter.setAttribute('aria-valuemax', String(maxHealth));
    meter.setAttribute('aria-valuenow', String(health));
    fill.style.transform = 'scaleX(' + Math.max(0, Math.min(1, health / maxHealth)) + ')';
}
function displayPoise(side, poise) {
    const meter = ID(side + '-poise-meter');
    const fill = ID(side + '-poise-fill');
    const label = ID(side + '-poise-label');
    const value = ID(side + '-poise-value');
    const name = inPractice() ? (side === 'player' ? '내 강인도' : '대상 강인도') : '강인도';
    if (!poise) {
        label.textContent = name;
        value.textContent = '—';
        for (const key of ['value', 'max', 'broken']) delete meter.dataset[key];
        for (const attribute of ['aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext'])
            meter.removeAttribute(attribute);
        fill.style.transform = 'scaleX(0)';
        return;
    }
    const broken = String(!!poise.broken);
    if (
        meter.dataset.value === String(poise.value) &&
        meter.dataset.max === String(poise.max) &&
        meter.dataset.broken === broken
    )
        return;
    meter.dataset.value = String(poise.value);
    meter.dataset.max = String(poise.max);
    meter.dataset.broken = broken;
    value.textContent = String(Math.ceil(poise.value));
    label.textContent = poise.broken ? name + ' 붕괴' : name;
    meter.setAttribute('aria-valuemin', '0');
    meter.setAttribute('aria-valuemax', String(poise.max));
    meter.setAttribute('aria-valuenow', String(poise.value));
    meter.setAttribute('aria-valuetext', poise.broken ? '균형 붕괴' : String(poise.value));
    fill.style.transform = 'scaleX(' + Math.max(0, Math.min(1, poise.max > 0 ? poise.value / poise.max : 0)) + ')';
}
function displayMatch(match, previousPhase) {
    displayHealth('player', match.playerHealth, match.maxHealth);
    displayHealth('opponent', match.opponentHealth, match.maxHealth);
    const seconds = Math.max(0, Math.ceil(match.remaining));
    ID('match-time').textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    CANVAS.dataset.playerHealth = String(match.playerHealth);
    CANVAS.dataset.opponentHealth = String(match.opponentHealth);
    CANVAS.dataset.maxHealth = String(match.maxHealth);
    CANVAS.dataset.matchPhase = match.phase;
    CANVAS.dataset.matchReason = match.reason ?? '';
    CANVAS.dataset.winner = match.winner ?? '';
    if (match.phase === previousPhase) return;
    if (match.phase !== 'fighting') {
        // 입력 처리 중 끝난 경기라 해도 종료·물리 연출은 계속하고,
        // 일시정지 및 이전 조작을 결과 화면에 이월하지 않는다.
        clear();
        paused = false;
        mark = null;
        displayAction('');
        ID('cue').hidden = ID('aim').hidden = true;
    }
    const reason = match.reason === 'ko' ? 'K.O.' : '시간 종료';
    ID('finish-call').hidden = match.phase !== 'ending';
    if (match.phase === 'ending') ID('finish-call').textContent = reason;
    if (match.phase === 'result') {
        ID('match-result-title').textContent = { player: '승리!', opponent: '패배', draw: '무승부' }[match.winner];
        ID('match-result-reason').textContent = reason;
        ID('final-player-health').textContent = String(Math.ceil(match.playerHealth));
        ID('final-opponent-health').textContent = String(Math.ceil(match.opponentHealth));
    }
    updateModal();
    if (match.phase === 'result') ID('restart-match').focus({ preventScroll: true });
}
function applyOnlineConfirmed(stable, confirmed) {
    if (!state || !online.active) return;
    const previous = state.match?.phase;
    const { opponent, match, ...own } = stable;
    if (state.match && match.playerHealth < state.match.playerHealth) attacks.clear();
    state = {
        ...state,
        ...own,
        opponent: { ...state.opponent, ...opponent },
        targetPoise: opponent.poise,
        match,
        net: { ...state.net, confirmed },
    };
    CANVAS.dataset.netConfirmed = confirmed;
    displayMatch(match, previous);
    displayPoise('player', state.poise);
    displayPoise('target', state.targetPoise);
    CANVAS.dataset.lastId = String(state.last?.id ?? 0);
    CANVAS.dataset.lastLabel = state.last?.label ?? '';
    CANVAS.dataset.lastKind = state.last?.kind ?? '';
    SCENE.confirmedImpact?.(stable, onlinePose?.presented?.clock ?? state.clock, online.guest);
    displayFeedback(state);
}
function receiveFrame(f, context) {
    if (context.type === 'online') {
        online.frame(f, context.generation);
        return;
    }
    if (pending?.epoch === context.epoch) pending = null;
    if (context.epoch !== epoch) {
        startPreview();
        return;
    }
    if (online.active || online.pairing) return;
    paintFrame(f);
}
function paintFrame(f) {
    const previousMatchPhase = state?.match?.phase;
    // Clear click intent that arrived while the Worker was resolving a hit.
    if (f.recovery || (state?.match && f.match?.playerHealth < state.match.playerHealth)) {
        attacks.clear();
    }
    state = f;
    // Deliver a fresh click waiting for the Worker before potentially expensive paint.
    if (active() && attacks.peek(performance.now() / 1000)) submitFrame();
    if (!online.active) SCENE.paint(f);
    if (!inGame()) return;
    // 처리 중 이미 끝난 경기가 있었다면 일시정지 오버레이 대신 결과를 표시한다.
    if (f.match) displayMatch(f.match, previousMatchPhase);
    if (paused) return;
    displayPoise('player', f.poise);
    displayPoise('target', f.targetPoise);
    CANVAS.dataset.poise = f.poise?.value ?? '';
    CANVAS.dataset.poiseMax = f.poise?.max ?? '';
    CANVAS.dataset.poiseBroken = String(!!f.poise?.broken);
    CANVAS.dataset.targetPoise = f.targetPoise?.value ?? '';
    CANVAS.dataset.targetPoiseMax = f.targetPoise?.max ?? '';
    CANVAS.dataset.targetPoiseBroken = String(!!f.targetPoise?.broken);
    CANVAS.dataset.combo = f.combo ?? '';
    CANVAS.dataset.lastLabel = f.last?.label ?? '';
    CANVAS.dataset.lastKind = f.last?.kind ?? '';
    CANVAS.dataset.lastId = String(f.last?.id ?? 0);
    CANVAS.dataset.queued = String(f.queued);
    if (inPractice()) ID('hits').textContent = String(f.hits).padStart(2, '0');
    ID('cue').hidden = !!f.recovery || !!f.last || ending() || result() || f.clock > 5 || !!mark;
    ID('cue').firstElementChild.textContent = '대상을 눌러 평타!';
    ID('aim').hidden = !mark || mark.end <= f.clock || ending() || result();
    if (!online.active) spatialHud.present(f, inPractice(), mark);
    CANVAS.dataset.x = f.root[0].toFixed(3);
    CANVAS.dataset.z = f.root[2].toFixed(3);
    CANVAS.dataset.recovery = f.recovery;
    CANVAS.dataset.down = String(f.groundedFall);
    CANVAS.dataset.push = String(f.sincePush < 0.6);
    ID('push').classList.toggle('active', f.sincePush < 0.3);
    ID('push').textContent = f.sincePush < 0.3 ? '충격!' : 'Q · 충격';
    CANVAS.dataset.jumps = f.airCount;
    CANVAS.dataset.height = f.root[1].toFixed(3);
    CANVAS.dataset.phase = String(f.phase);
    if (f.opponent) {
        CANVAS.dataset.opponentRootX = f.opponent.root[0].toFixed(3);
        CANVAS.dataset.opponentRootY = f.opponent.root[1].toFixed(3);
        CANVAS.dataset.opponentRootZ = f.opponent.root[2].toFixed(3);
        CANVAS.dataset.opponentRecovery = f.opponent.recovery ?? '';
        CANVAS.dataset.opponentDown = String(f.opponent.groundedFall);
    }
    displayFeedback(f);
}
function displayFeedback(f) {
    if (ending() || result()) return;
    const L = f.last;
    if (L && L.hit && announced !== L.id) {
        announced = L.id;
        until = f.clock + 0.52;
    }
    const HIT = L?.hit && f.clock < until;
    const LABEL = {
        impact: '피격',
        fall: '넘어짐',
        rise: '일어나는 중',
        settle: '균형 회복',
    }[f.recovery];
    CANVAS.dataset.demo = f.demo ?? '';
    if (f.demo) {
        ID('cue').hidden = true;
        ID('aim').hidden = true;
        displayAction('시범 · ' + f.demo);
        return;
    }
    const label = LABEL
        ? LABEL + (f.queued ? ' · 발차기 대기' : '')
        : L && (f.phase || HIT || f.combo)
          ? (L.air ? '공중 ' : '') +
            (L.side === 1 ? '오른발 ' : '왼발 ') +
            L.label +
            (HIT ? ' · 적중!' : f.phase > 0.78 && !L.hit ? ' · 빗나감' : '')
          : '';
    const broke = !!f.poise?.broken || (!!f.targetPoise?.broken && HIT);
    displayAction(
        label + (broke ? (label ? ' · ' : '') + '균형 붕괴!' : ''),
        f.combo ?? '',
        broke ? 'break' : HIT ? 'hit' : '',
    );
}
function submitFrame() {
    if (!canStep() || (pending && !online.active)) return;
    // Both edge-triggered dispatch and RAF share the same elapsed clock.
    const now = performance.now();
    const acceptsInput = active();
    const attack = acceptsInput ? attacks.peek(now / 1000) : null;
    const command = {
        x: acceptsInput ? Number(KEYS.has('KeyD')) - Number(KEYS.has('KeyA')) + STICK.x : 0,
        z: acceptsInput ? Number(KEYS.has('KeyS')) - Number(KEYS.has('KeyW')) + STICK.z : 0,
        show: acceptsInput && show,
        push: acceptsInput ? push : null,
        jump: acceptsInput && jump,
        clearAttack,
        attack,
        sentAtMs: performance.timeOrigin + now,
        dt: stamp && !reset ? (now - stamp) / 1000 : 1 / 60,
    };
    if (online.active ? online.sendInput(command) : requestFrame(command)) {
        push = null;
        show = false;
        stamp = now;
        jump = false;
        attacks.clear();
        clearAttack = false;
    }
}
function presentOnline(now) {
    const pose = onlinePose?.sample(now);
    if (pose) {
        SCENE.paint(pose);
        spatialHud.present(pose, inPractice(), mark);
    }
}
function loop() {
    requestAnimationFrame(loop);
    submitFrame();
    if (online.active) presentOnline(performance.now());
}
requestAnimationFrame(loop);

host.start()
    .then(() => {
        CANVAS.dataset.simulationMode = host.mode;
        startPreview();
    })
    .catch(fail);

window.addEventListener('pagehide', (event) => {
    if (!event.persisted) {
        online.leave();
        void host.close();
    }
});
