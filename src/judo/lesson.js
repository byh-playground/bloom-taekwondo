import { Vector3 } from 'three';

const key = 'bloom.judo.blockLesson.v3';
const partner = { move: new Vector3(), aim: {} };
// A blocked leg can slip free before the mat registers the landing.
const landingWindow = 1.5;

export class LessonProgress {
    stage = 0;
    walked = false;
    pending = null;

    observe(snap, cmd) {
        if (this.stage === null || this.stage === 4) return;
        if (this.stage === 0) {
            this.walked ||= cmd.move.lengthSq() > 0.01 && !cmd.hook;
            if (this.walked && snap.playerGrip) this.stage = 1;
            return;
        }
        if (this.stage === 1) {
            if (snap.playerGrip && cmd.pull?.length() > 0.45) this.stage = 2;
            return;
        }
        if (cmd.turn || cmd.kick) {
            this.pending = null;
            this.stage = 2;
            return;
        }
        if (this.pending && snap.time > this.pending.until) this.pending = null;
        if (this.pending && snap.opponent.falls > this.pending.falls) {
            this.stage = 4;
            this.pending = null;
            return;
        }
        if (snap.hooked && snap.reaping) {
            this.pending = { falls: snap.opponent.falls, until: snap.time + landingWindow };
        }
        this.stage = snap.hooked || this.pending ? 3 : 2;
    }
}

export class Lesson {
    progress = new LessonProgress();
    panel = document.querySelector('#coach');
    button = document.querySelector('#lesson');
    mobile = matchMedia('(pointer:coarse)');
    constructor(reset) {
        try {
            if (localStorage.getItem(key) === 'done') this.progress.stage = null;
        } catch {
            /* Standalone files may have no persistent storage. */
        }
        this.button.onclick = () => {
            this.progress.stage = this.stage === null ? 0 : null;
            reset();
            this.button.blur();
        };
        this.draw();
    }
    get stage() {
        return this.progress.stage;
    }
    get opponent() {
        return this.stage === null ? undefined : partner;
    }
    restart() {
        if (this.stage !== null) this.progress = new LessonProgress();
        this.draw();
    }
    observe(snap, cmd) {
        const before = this.stage;
        this.progress.observe(snap, cmd);
        if (before === this.stage) return;

        if (this.stage === 4) {
            try {
                localStorage.setItem(key, 'done');
            } catch {
                /* Completion is still visible in this session. */
            }
        }
    }
    instruction(gestures, snap) {
        const mobile = this.mobile.matches;
        if (this.stage === 0) {
            if (this.progress.walked) return (mobile ? '스틱' : 'WASD') + '으로 파란 선수에게 더 가까이 가세요.';
            return (mobile ? '왼쪽 스틱을 오른쪽으로 밀어' : 'D 키를 눌러') + ' 파란 선수에게 다가가면 도복을 잡아요.';
        }
        if (this.stage === 4) {
            return (
                (mobile ? '‘등 돌리기’를 누른 채' : 'Space를 누른 채') +
                ' 파란 도복을 내 쪽으로 끌면 어깨 너머로 메쳐요.'
            );
        }
        if (this.stage === 3) {
            if (!snap.hooked)
                return gestures.match.opponent.upright()
                    ? '상대가 버티면 손을 떼고 다른 쪽 다리를 노려 보세요.'
                    : '상대가 매트에 닿을 때까지 내 균형을 잡아요.';
            if (snap.reaping) return '그대로 한 걸음 더 밀어요. 상대가 버티면 반대발을 노려 보세요.';
            return (mobile ? '손을 떼지 말고 스틱으로' : '우클릭을 유지하고 이동 키로') + ' 화살표 쪽으로 밀어요.';
        }
        const leg = gestures.leg;
        if (!snap.playerGrip && !leg) return '파란 선수에게 다시 다가가 도복을 잡으세요.';
        if (this.stage === 1)
            return (mobile ? '파란 도복을' : '파란 도복을 마우스 왼쪽 버튼으로') + ' 잡고 옆으로 끌어 보세요.';
        if (leg?.hook.fired) return '손을 떼고 다시 걸어 보세요. 이번에는 발을 낮게 유지하세요.';
        if (leg && snap.time - leg.hook.start > 1)
            return '발이 안 걸렸어요. 손을 떼고 더 가까운 발목을 다시 노려 보세요.';
        return (
            '○ 밭다리  ·  ◇ 안다리  —  ' + (mobile ? '한 곳을' : '한 곳을 우클릭으로') + ' 초록색이 될 때까지 누르세요.'
        );
    }
    draw(gestures, snap) {
        const n = this.stage;
        this.panel.hidden = n === null;
        const button = n === null ? '조작 배우기' : n === 4 ? '자유 연습 시작' : '자유 연습으로';
        if (this.button.textContent !== button) this.button.textContent = button;
        if (n === null) return;
        const title = ['도복 잡기', '상체 흔들기', '발목 걸기', '걸린 쪽으로 밀기', '발을 걸어 넘겼어요!'][n];
        const hint = this.instruction(gestures, snap);
        if (this.hint === hint && this.title === title) return;
        this.title = title;
        this.hint = hint;
        this.panel.querySelector('span').textContent = n === 4 ? '✓' : n + 1 + ' / 4';
        this.panel.querySelector('b').textContent = title;
        this.panel.querySelector('p').textContent = hint;
    }
}
