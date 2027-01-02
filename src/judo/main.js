/* global WORKER_CODE */
import { createHall } from './view/hall.js';
import { effects, impact, resetFeedback, sound } from './view/feedback.js';
import { PoseBuffer } from './view/pose.js';
import { controls } from './input/controls.js';
import { Lesson } from './ui/lesson.js';
import { Menu } from './ui/menu.js';
import { Duel } from './session/online.js';

const canvas = document.querySelector('#view'),
    hud = document.querySelector('#hud');
const hall = createHall(canvas);
const script = URL.createObjectURL(new Blob([WORKER_CODE], { type: 'text/javascript' }));
const worker = new Worker(script);
let epoch = 0,
    mode = 'demo',
    online = false,
    ready = false,
    paused = false,
    frames,
    lastInput;
const post = (type, value, id) => worker.postMessage({ epoch, type, value, id });
const enabled = () => !!frames?.frame && !paused && !menu.blocked && !frames.frame.ended;
const { gestures, sample, clear } = controls(canvas, hall.camera, enabled, reset);
const lesson = new Lesson(start);
const duel = new Duel({
    start,
    packet: (message) => post('packet', message),
    wait: (text, url) => {
        post('paused', true);
        menu.wait(text, url);
    },
    lost: () => {
        home();
        menu.lost();
    },
    suspend: (value) => {
        pause(value);
        menu.suspend(value);
    },
});
const menu = new Menu({
    home,
    start,
    pause,
    sound,
    status: (signal) => duel.status(signal),
    search: () => duel.search(),
    friend: (join) => duel.friend(join),
    again: () => duel.again(),
});
function pause(value) {
    paused = value;
    clear();
    lastInput = null;
    post('input', {});
    if (!online) post('paused', value);
}
function start(next, id) {
    mode = next;
    online = !!id;
    lesson.select(mode);
    menu.play(online ? 'online' : mode);
    beginRound(id);
}
function beginRound(id) {
    epoch++;
    paused = false;
    lastInput = null;
    clear();
    gestures.hide();
    resetFeedback();
    hall.reset();
    frames = new PoseBuffer(online);
    hud.textContent = '';
    post('start', mode, id);
}
function home() {
    duel.close();
    if (location.hash.startsWith('#invite=')) history.replaceState(null, '', location.pathname + location.search);
    start('demo');
}
function reset() {
    if (!online && !menu.blocked) start(mode);
}
document.querySelector('#reset').onclick = reset;
function flush() {
    if (!enabled()) return;
    const sampleNow = sample(mode === 'guest' ? -1 : 1);
    if (lastInput && Object.keys(sampleNow).every((key) => lastInput[key] === sampleNow[key])) return;
    lastInput = sampleNow;
    post('input', sampleNow);
}
for (const event of [
    'keydown',
    'keyup',
    'pointerdown',
    'pointermove',
    'pointercancel',
    'pointerup',
    'lostpointercapture',
    'blur',
])
    addEventListener(event, flush);
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    clear();
    flush();
    if (!online && enabled()) menu.pause();
});
addEventListener('hashchange', () => {
    if (ready && mode === 'demo' && location.hash.startsWith('#invite=')) duel.friend(true);
});
worker.onerror = () => {
    if (online) duel.fail();
    else
        document.querySelector('#version').textContent = hud.textContent =
            '도장을 불러오지 못했어요. 새로고침해 주세요.';
};
worker.onmessage = ({ data }) => {
    if (data.ready) {
        URL.revokeObjectURL(script);
        ready = true;
        menu.ready();
        start('demo');
        if (location.hash.startsWith('#invite=')) duel.friend(true);
        else duel.restore();
        return;
    }
    if (data.epoch !== epoch) return;
    if (data.packet) return duel.link?.receive(data.packet);
    if (data.failed) return duel.fail();
    const f = data.local;
    if (!f) return;
    const now = performance.now();
    frames.accept(f, now);
    effects(f, now);
    if (mode === 'demo' && f.ended) {
        // Let the final pose and its impact play out without closing an open menu.
        setTimeout(() => {
            if (epoch !== data.epoch) return;
            beginRound();
        }, 1600);
    }
    if (online && f.ended && !duel.finished) {
        duel.finished = true;
        duel.agree();
    }
    menu.update(f);
};
function frame(now) {
    requestAnimationFrame(frame);
    if (!ready || !frames.frame) return;
    const f = frames.sample(now);
    const hit = impact(now);
    hall.render(hit.pose ?? f, mode === 'demo', hit.rebound, !!hit.pose);
    if (mode === 'demo') return;
    if (menu.blocked) {
        if (gestures.match) gestures.hide();
        return;
    }
    gestures.draw(f.stage, f);
    lesson.draw(gestures, f);
    const hint = f.shoulderReady
        ? lesson.mobile.matches
            ? '메치기 · 도복을 화살표 쪽으로 끌어요'
            : '메치기 · 왼쪽 버튼으로 도복을 화살표 쪽으로 끌어요'
        : f.playerGrip
          ? '도복 잡음'
          : f.opponentGrip
            ? '잡혔어요'
            : f.gripWeight > 0.25
              ? '손을 뻗는 중'
              : '다가가면 도복을 잡아요';
    if (hud.textContent !== hint) hud.textContent = hint;
    flush();
}
requestAnimationFrame(frame);
