import { createScene } from './scene.js';
import { createNavigation } from '../../sdk/navigation.js';
import { createScenario } from '../../sdk/scenario.js';

const ID = (id) => document.getElementById(id);
const CANVAS = document.querySelector('canvas');
const HUD = ID('result');
const SCENE = createScene(CANVAS);
const SOURCE = globalThis.__motionLabSource;
const WORKER_URL = SOURCE ? URL.createObjectURL(new Blob([SOURCE], { type: 'text/javascript' })) : './worker.js';
const SIM = new Worker(WORKER_URL, { type: SOURCE ? 'classic' : 'module' });
if (SOURCE) URL.revokeObjectURL(WORKER_URL);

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
    target = null,
    stamp = 0,
    mark,
    announced = 0,
    until = 0;
const KEYS = new Set(),
    STICK = { x: 0, z: 0, id: null };
const screen = () => document.body.dataset.screen;
const inGame = () => screen() !== 'main';
const active = () => inGame() && !paused && !failed && !state?.match?.winner;
const inPractice = () => screen() === 'practice';

function clear() {
    push = null;
    show = false;
    KEYS.clear();
    STICK.x = STICK.z = 0;
    STICK.id = null;
    ID('stick').firstElementChild.style.transform = '';
    jump = false;
    target = null;
}
function updateModal() {
    const ended = inGame() && !!state?.match?.winner;
    const blocked = paused || ended;
    ID('pause-panel').hidden = !paused || !inGame() || ended;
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
    if (!inGame() || state?.match?.winner) return;
    clear();
    paused = on;
    stamp = 0;
    ID('icon').setAttribute('d', on ? 'M8 5L18 12L8 19Z' : 'M8 5v14M16 5v14');
    ID('pause').setAttribute('aria-label', on ? '계속하기' : '일시 정지');
    HUD.textContent = on ? '일시 정지' : '';
    HUD.dataset.kind = '';
    updateModal();
    (on ? ID('resume') : CANVAS).focus({ preventScroll: true });
}
function requestFrame(command) {
    if (pending || failed) return false;
    // 이전 경기에서 아직 이동 중인 응답은 새 경기의 상태가 아니다.
    pending = { epoch };
    SIM.postMessage({ mode: screen() === 'match' ? 'match' : 'practice', ...command, reset });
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
                    target: aim ? { ...aim, y: aim.y + (command.kick === 'high' ? 0.45 : 0) } : null,
                });
            },
            dispose() {},
        };
    },
});
function startPreview() {
    if (screen() !== 'main' || document.hidden || failed) return;
    if (reducedMotion.matches) {
        preview.stop();
        if (!state && !pending) requestFrame({ mode: 'match', x: 0, z: 0, dt: 1 / 60 });
    } else {
        preview.play();
    }
}
function activate(mode) {
    preview.stop();
    epoch++;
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
        'opponentX',
        'opponentY',
    ]) {
        delete CANVAS.dataset[key];
    }
    document.body.dataset.screen = mode;
    ID('mode-title').textContent = mode === 'match' ? '겨루기' : '자유 연습';
    document.title = 'BLOOM 태권도' + (mode === 'main' ? '' : ' · ' + ID('mode-title').textContent);
    CANVAS.setAttribute('aria-label', mode === 'main' ? '태권도 시연' : '태권도 ' + ID('mode-title').textContent);
    ID('match-score').hidden = mode !== 'match';
    ID('menu-error').hidden = true;
    // A loading HUD is not an authoritative reset acknowledgement.
    ID('hits').textContent = '—';
    ID('player-score').textContent = '—';
    ID('opponent-score').textContent = '—';
    ID('match-time').textContent = '—';
    ID('match-goal').textContent = '남은 시간';
    ID('cue').hidden = true;
    ID('aim').hidden = true;
    ID('icon').setAttribute('d', 'M8 5v14M16 5v14');
    ID('pause').setAttribute('aria-label', '일시 정지');
    HUD.textContent = mode === 'main' ? '' : '도장 준비 중…';
    HUD.dataset.kind = '';
    updateModal();
    if (mode === 'main') {
        ID('match-start').focus({ preventScroll: true });
        startPreview();
    } else {
        CANVAS.focus({ preventScroll: true });
    }
}
const goHome = () => navigation.navigate({ screen: 'main' });
for (const id of ['home', 'pause-home', 'result-home']) ID(id).onclick = goHome;
for (const id of ['reset', 'pause-restart', 'restart-match']) {
    ID(id).onclick = () => {
        if (inGame()) activate(screen());
    };
}
ID('match-start').onclick = () => navigation.navigate({ screen: 'match' });
ID('practice-start').onclick = () => navigation.navigate({ screen: 'practice' });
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
        if (inGame()) pause(true);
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
CANVAS.onpointerdown = (e) => {
    if (!state || !active() || e.button !== 0) return;
    CANVAS.focus();
    target = SCENE.target(e.clientX, e.clientY, state);
    mark = { point: target, end: state.clock + 0.67 };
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
ID('push').onclick = () => shove(440);
ID('heavy').onclick = () => shove(780);
ID('jump').onpointerdown = () => {
    if (active()) jump = true;
};

function move(id, point) {
    const [X, Y] = SCENE.project(point);
    ID(id).style.left = X + 'px';
    ID(id).style.top = Y + 'px';
}
function fail(error) {
    if (error) console.error(error);
    failed = true;
    pending = null;
    preview.pause();
    clear();
    if (inGame()) HUD.textContent = '실행 오류 · 새로고침해 주세요';
    else ID('menu-error').hidden = false;
}
SIM.onerror = fail;
function displayMatch(match) {
    ID('player-score').textContent = String(match.playerScore);
    if (match.points) ID('match-goal').textContent = match.points + '점 선취';
    ID('opponent-score').textContent = String(match.opponentScore);
    const seconds = Math.max(0, Math.ceil(match.remaining));
    ID('match-time').textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    if (!match.winner) return;
    clear();
    CANVAS.dataset.winner = match.winner;
    ID('match-result-title').textContent = { player: '승리!', opponent: '패배', draw: '무승부' }[match.winner];
    ID('final-player-score').textContent = String(match.playerScore);
    ID('final-opponent-score').textContent = String(match.opponentScore);
    updateModal();
    ID('restart-match').focus({ preventScroll: true });
}
SIM.onmessage = ({ data: f }) => {
    const request = pending;
    pending = null;
    if (request?.epoch !== epoch) {
        startPreview();
        return;
    }
    if (f.error) {
        fail(f.error);
        return;
    }
    state = f;
    SCENE.paint(f);
    if (!inGame()) return;
    // 처리 중 이미 끝난 경기가 있었다면 일시정지 오버레이 대신 결과를 표시한다.
    if (f.match) displayMatch(f.match);
    if (paused && !f.match?.winner) return;
    ID('hits').textContent = String(f.hits).padStart(2, '0');
    ID('cue').hidden = !!f.recovery || !!f.last || !!f.match?.winner || f.clock > 5 || !!mark;
    ID('cue').firstElementChild.textContent = inPractice() ? '차고 싶은 곳을 눌러봐!' : '상대를 눌러 발차기!';
    move('cue', { ...f.bag, y: f.bag.y + (inPractice() ? 0.91 : 0.55) });
    ID('aim').hidden = !mark || mark.end <= f.clock;
    if (!ID('aim').hidden) move('aim', mark.point);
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
        const [x, y] = SCENE.project(f.opponent.parts[1][0]);
        CANVAS.dataset.opponentX = String(x);
        CANVAS.dataset.opponentY = String(y);
    }
    const L = f.last;
    if (L && L.hit && announced !== L.id) {
        announced = L.id;
        until = f.clock + 0.52;
    }
    const HIT = L?.hit && f.clock < until;
    HUD.dataset.kind = HIT ? 'hit' : '';
    const LABEL = { step: '받쳐 딛기', fall: '넘어짐', rise: '일어나는 중', settle: '균형 회복', close: '거리 좁히기' }[
        f.recovery
    ];
    CANVAS.dataset.demo = f.demo ?? '';
    if (f.demo) {
        ID('cue').hidden = true;
        ID('aim').hidden = true;
        HUD.textContent = '시범 · ' + f.demo;
        return;
    }
    HUD.textContent = LABEL
        ? LABEL + (f.queued ? ' · 발차기 대기' : '')
        : L && (f.phase || HIT)
          ? (L.air ? '공중 ' : '') +
            (L.side === 1 ? '오른발 ' : '왼발 ') +
            L.label +
            (HIT ? ' · 적중!' : f.phase > 0.78 && !L.hit ? ' · 빗나감' : '')
          : '';
};
function loop(now) {
    requestAnimationFrame(loop);
    if (!active() || pending) return;
    if (
        requestFrame({
            x: Number(KEYS.has('KeyD')) - Number(KEYS.has('KeyA')) + STICK.x,
            z: Number(KEYS.has('KeyS')) - Number(KEYS.has('KeyW')) + STICK.z,
            show,
            push,
            jump,
            target,
            dt: stamp && !reset ? (now - stamp) / 1000 : 1 / 60,
        })
    ) {
        push = null;
        show = false;
        stamp = now;
        jump = false;
        target = null;
    }
}
requestAnimationFrame(loop);
