import { Vector3 } from 'three';

const key = 'bloom.judo.dragLesson.v1';
const partner = { move: new Vector3(), aim: {} };
function firstVisit() {
    try {
        return localStorage.getItem(key) !== 'done';
    } catch {
        return true;
    }
}

export class Lesson {
    stage = firstVisit() ? 0 : null;
    panel = document.querySelector('#coach');
    button = document.querySelector('#lesson');
    mobile = matchMedia('(pointer:coarse)');
    constructor(reset) {
        this.button.onclick = () => {
            if (this.stage === null) this.stage = 0;
            else {
                this.stage = null;
                try {
                    localStorage.setItem(key, 'done');
                } catch {
                    /* Storage may be disabled in standalone files. */
                }
            }
            reset();
            this.button.blur();
        };
        this.draw();
    }
    get opponent() {
        return this.stage === null ? undefined : partner;
    }
    restart() {
        this.walked = false;
        if (this.stage !== null) this.stage = 0;
        this.draw();
    }
    observe(snap, cmd, gestures) {
        if (this.stage === null) return;
        this.walked ||= cmd.move.lengthSq() > 0.01 && !cmd.hook;
        const success = [
            this.walked && snap.playerGrip,
            snap.playerGrip && cmd.pull?.length() > 0.45,
            gestures.leg?.swept,
            cmd.kick,
            cmd.turn && gestures.match.player.turnProgress > 0.85,
        ][this.stage];
        if (success) this.stage++;
    }
    draw(gestures, snap) {
        const n = this.stage;
        this.panel.hidden = n === null;
        const button = n === null ? '조작 배우기' : n === 5 ? '자유 연습 시작' : '건너뛰기';
        if (this.button.textContent !== button) this.button.textContent = button;
        if (n === null) return;
        const mobile = this.mobile.matches;
        const leg = mobile ? '손가락으로' : '마우스 오른쪽 버튼으로';
        const instructions = [
            [
                '도복 잡기',
                this.walked
                    ? (mobile ? '스틱' : 'WASD') + '으로 파란 선수에게 더 가까이 가세요.'
                    : (mobile ? '왼쪽 스틱을 오른쪽으로 밀어' : 'D 키를 눌러') +
                      ' 파란 선수에게 다가가세요. 가까워지면 자동으로 잡아요.',
            ],
            [
                '상체 흔들기',
                (mobile ? '파란 도복을' : '파란 도복을 마우스 왼쪽 버튼으로') + ' 잡고 옆으로 끌어 보세요.',
            ],
            [
                '발 걸기',
                gestures?.leg?.hook.fired
                    ? '손을 떼고 다시 시도하세요. 이번에는 위로 들지 말고 옆으로 쓸어요.'
                    : gestures?.leg?.touched
                      ? '발이 닿았어요! 누른 채 옆으로 쓸어 보세요.'
                      : leg + ' 표시된 발목을 꾹 누르세요. 초록색이 되면 옆으로 끌어요.',
            ],
            [
                '들어 올리기',
                gestures?.leg?.swept
                    ? '먼저 손을 떼고 발을 회수하세요.'
                    : leg + ' 발목을 꾹 누른 뒤 위로 끌어 올리세요.',
            ],
            [
                '등 돌리기',
                (mobile ? '‘등 돌리기’를' : '스페이스바를') +
                    ' 누르고 있어 보세요. 등을 돌린 채 발을 올릴 수도 있어요.',
            ],
            ['준비 끝!', '자유 연습에서는 상대도 반격해요. 상대가 발을 내딛는 순간을 노려 보세요.'],
        ];
        const [title, detail] = instructions[n];
        const separated = n > 0 && n < 4 && snap && !snap.playerGrip && !gestures?.leg;
        const missed = n === 2 && gestures?.leg && !gestures.leg.touched && snap.time - gestures.leg.hook.start > 1;
        const hint = missed
            ? '발이 빗나갔어요. 손을 떼고 한 걸음 더 다가가 다시 걸어 보세요.'
            : separated
              ? '파란 선수에게 다시 다가가 도복을 잡으세요.'
              : detail;
        if (this.hint === hint && this.title === title) return;
        this.title = title;
        this.hint = hint;
        this.panel.querySelector('span').textContent = n === 5 ? '✓' : n + 1 + ' / 5';
        this.panel.querySelector('b').textContent = title;
        this.panel.querySelector('p').textContent = hint;
    }
}
