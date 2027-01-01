import { WorkerPacketRoute } from '../../../sdk/simulation-host.js';
import { Duel } from '../session/online.js';
import { Panel } from './panel.js';
import { Replay } from '../view/replay.js';
/* global GAME_VERSION */
const id = (name) => document.getElementById(name);
export class Arena {
    epoch = 0;
    panel = new Panel();
    replay = new Replay();
    mode = 'demo';
    get online() {
        return this.mode === 'host' || this.mode === 'guest';
    }
    get playing() {
        return document.body.dataset.screen === 'play' && !this.panel.element.open && !this.paused;
    }
    constructor(worker, render, stop, volume) {
        this.worker = worker;
        this.render = render;
        this.stop = stop;
        this.duel = new Duel({
            start: (...args) => this.start(...args),
            wait: (message, url) => {
                this.post('paused', true);
                this.panel.show('온라인 1대1', [['취소', () => this.home()]], message);
                if (url) this.panel.link(url);
            },
            packet: (message) => this.post('packet', message),
            lost: () => {
                this.home();
                this.panel.show(
                    '연결이 끊겼어요',
                    [
                        ['다시 찾기', () => this.duel.search()],
                        ['처음으로', () => this.home()],
                    ],
                    '네트워크 상태와 초대 링크의 유효 시간을 확인해 주세요.',
                );
            },
            suspend: (paused) => {
                if (paused) this.stop();
                this.paused = paused;
                if (paused) this.panel.show('다시 연결하는 중', [['처음으로', () => this.home()]]);
                else if (this.latest?.ended) this.result();
                else this.panel.close();
            },
        });
        id('match-start').onclick = () => this.start('ai');
        id('practice').onclick = () => this.start('practice');
        id('menu').onclick = () => this.menu();
        id('online').onclick = () =>
            this.panel.show('온라인 1대1', [
                ['공개 매칭', () => this.duel.search()],
                ['친구 초대', () => this.duel.friend(false)],
                ['취소', () => this.home()],
            ]);
        id('guide-open').onclick = () => this.guide(() => this.panel.close());
        id('angle').onclick = () => this.replay.next();
        id('finish').onclick = () => this.result();
        id('volume').oninput = () => volume(+id('volume').value);
        id('mute').onclick = () => volume(+id('volume').value ? 0 : 75);
        this.panel.element.oncancel = (e) => {
            e.preventDefault();
            if (this.mode === 'demo') this.home();
            else if (!this.latest?.ended && !this.paused) this.resume();
        };
        worker.onmessage = ({ data }) => {
            if (data.ready) {
                id('match-start').disabled = false;
                id('version').textContent = 'v' + GAME_VERSION;
                if (!this.epoch) this.start('demo');
                if (location.hash.startsWith('#invite='))
                    this.panel.show('친구 대전', [
                        ['입장', () => this.duel.friend(true)],
                        ['취소', () => this.home()],
                    ]);
                return;
            }
            if (data.epoch !== this.epoch) return;
            if (data.packet) return this.duel.link?.receive(data.packet);
            if (data.failed) return this.duel.fail();
            const local = data.local;
            if (!local) return;
            if (local.ended && this.mode === 'demo') return this.restartDemo();
            this.latest = local;
            for (const frame of data.confirmed ?? []) {
                this.bindInjuries(frame);
                this.replay.record(frame);
            }
            this.bindInjuries(local);
            this.render(local);
            if (!local.net && this.mode !== 'demo') this.replay.record(local);
            if (!local.ended) return;

            this.result();
        };
    }
    bindInjuries(frame) {
        frame.injuries = frame.wounds.map((w, i) => (frame.cut?.victim === i ? frame.cut : w));
        frame.injuries.forEach((w, i) => {
            if (w && !w.surfaces) w.surfaces = this.previous?.[i]?.surfaces;
        });
        this.previous = frame.injuries;
    }
    restartDemo() {
        this.previous = null;
        this.post('start', 'demo');
    }
    post(type, value, seat = 0) {
        this.worker.postMessage({ type, value, seat, epoch: this.epoch });
    }
    input(type, value) {
        if (!this.playing || !this.latest || this.latest.cut) return;
        this.post(type, value);
    }
    start(mode, roundId, connection, round) {
        this.stop();
        this.epoch++;
        this.latest = this.previous = null;
        this.mode = mode;
        this.paused = false;
        this.replay = new Replay();
        this.panel.close();
        id('main-menu').hidden = mode !== 'demo';
        id('watching').hidden = true;
        document.body.dataset.screen = mode === 'demo' ? 'home' : 'play';
        document.body.dataset.mode = mode;
        const start = (channel, transfer) =>
            this.worker.postMessage({ type: 'start', value: mode, epoch: this.epoch, id: roundId, channel }, transfer);
        if (!WorkerPacketRoute.offer(connection, 32 + round, start)) start();
        clearTimeout(this.hint);
        id('tip').hidden = true;
        if (!this.taught && ['ai', 'practice'].includes(mode)) {
            this.taught = true;
            if (matchMedia('(any-pointer: coarse)').matches)
                id('tip').textContent = '안쪽은 막기 · 바깥은 탭해 베기, 꾹 눌러 강베기';
            id('tip').hidden = false;
            this.hint = setTimeout(() => (id('tip').hidden = true), 2600);
        }
    }
    home() {
        this.duel.close();
        if (location.hash.startsWith('#invite=')) history.replaceState(null, '', location.pathname + location.search);
        this.start('demo');
    }
    guide(back) {
        const mobile = matchMedia('(any-pointer:coarse)').matches;
        this.panel.show(
            '검날 중심으로 조준',
            [['확인', back]],
            '주황색 표시 안에 검을 두면 막습니다. 표시 밖으로 검을 빼고 베면 그 방향에서 공격합니다. 몸통이나 머리 등으로 결정타를 내면 승리합니다. ' +
                (mobile
                    ? '왼쪽 스틱으로 이동하세요. 표시 안을 터치하면 막고, 바깥을 탭하면 그 위치에서 벱니다. 바깥을 꾹 누르면 강베기가 한 번 나갑니다.'
                    : 'WASD로 이동하고 마우스로 조준하세요. 왼쪽 클릭은 베기, 오른쪽 클릭은 강베기입니다.'),
        );
    }
    menu() {
        if (!this.playing) return;
        this.stop();
        if (!this.online) this.post('paused', true);
        const actions = [
            ['계속하기', () => this.resume()],
            ['조작법', () => this.guide(() => this.resume())],
            [
                '효과음 ' + (+id('volume').value ? '끄기' : '켜기'),
                () => {
                    id('mute').click();
                    this.resume();
                },
            ],
        ];
        if (!this.online) actions.push(['다시 배치', () => this.start(this.mode)]);
        this.panel.show(
            this.online ? '온라인 대전 중' : '일시정지',
            [...actions, ['처음으로', () => this.home()]],
            this.online ? '메뉴를 열어도 경기는 계속됩니다.' : '',
        );
    }
    resume() {
        this.panel.close();
        if (!this.online) this.post('paused', false);
    }
    result() {
        this.duel.finished = true;
        id('tip').hidden = true;
        id('watching').hidden = true;
        this.replay.angle = 0;
        this.render(this.latest);
        document.body.dataset.screen = 'result';
        const again = () => {
            if (!this.online) return this.start(this.mode);
            this.panel.show('재대결 요청 중', [['처음으로', () => this.home()]], '상대가 수락하면 바로 시작합니다.');
            this.duel.again();
        };
        const replay = () => {
            this.panel.close();
            document.body.dataset.screen = 'replay';
            id('watching').hidden = false;
            this.replay.play(performance.now());
        };
        this.panel.show(
            this.mode === 'practice' ? '연습 완료' : this.latest.cut.victim ? '승리' : '패배',
            [
                [this.mode === 'practice' ? '다시 연습' : '재대결', again],
                ['결정타 다시 보기', replay],
                ['처음으로', () => this.home()],
            ],
            this.latest.result.label + '　·　적중 ' + this.latest.score.join(' 대 '),
        );
    }
    review(now) {
        if (!this.replay.angle) return;
        const frame = this.replay.sample(now);
        if (frame) this.render(frame);
        else this.result();
    }
}
