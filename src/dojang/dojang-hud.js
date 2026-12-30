import { BoardHud } from './board-hud.js';
import { IntroHints } from './intro-hints.js';
import { ActionHints } from '../../sdk/hud.js';
import { CombatRules, FINISHERS, STAMINA_MAX } from './combat.js';

// DOM presentation owner. All rendering/labels are read-only views of game
// authority; this class never decides a hit, movement, pause or result.
export class DojangHud {
    #id;
    #canvas;
    #result;
    #actionLabel;
    #guide;
    #hints;
    #boards;
    get movingBest() {
        return this.#boards.movingBest;
    }
    get boardBest() {
        return this.#boards.best;
    }
    get recordsReady() {
        return this.#boards.ready;
    }
    #damageAnimations = new Map();
    #announced = 0;
    #until = 0;
    constructor(canvas, element) {
        this.#canvas = canvas;
        this.#id = element;
        this.#hints = new IntroHints(element);
        this.#boards = new BoardHud(element, canvas);
        this.#result = element('result');
        this.#actionLabel = element('action-label');
        this.#guide = new ActionHints({
            root: element('next-moves'),
            caption: element('chain-hint'),
            actions: [
                { id: 'light', key: '평' },
                { id: 'heavy', key: '강' },
            ],
            emptyText: '평타나 강타로 새 연계를 시작하세요',
            pendingText: '입력 대기',
            describeContext: (chain) => (chain ? chain + ' → 평/강' : '커맨드 연계'),
            describe: (chain, _id, key) => CombatRules.finisher(chain, key)?.label ?? '연계 준비',
        });
        for (const [sequence, technique] of Object.entries(FINISHERS)) {
            const row = document.createElement('div');
            const keys = document.createElement('b');
            keys.textContent = sequence;
            row.append(keys, technique.label);
            element('move-list').append(row);
        }
    }
    action(label, combo = '', kind = '') {
        if (this.#actionLabel.textContent !== label) this.#actionLabel.textContent = label;
        this.#actionLabel.hidden = !label;
        if (this.#id('combo').textContent !== combo) this.#id('combo').textContent = combo;
        this.#id('combo').hidden = !combo;
        this.#result.dataset.kind = kind;
        this.#result.hidden = !label && !combo;
    }
    health(side, health, maxHealth) {
        const meter = this.#id(side + '-health-meter');
        const fill = this.#id(side + '-health-fill');
        const echo = fill.previousElementSibling;
        const gauge = meter.parentElement;
        const loss = this.#id(side + '-loss');
        if (health === null) {
            this.#id(side + '-health').textContent = '—';
            this.#clearDamage(side);
            loss.textContent = '';
            gauge.removeAttribute('data-critical');
            meter.style.removeProperty('--hp');
            delete meter.dataset.health;
            echo.style.transition = 'none';
            echo.style.transform = 'scaleX(0)';
            delete meter.dataset.maxHealth;
            for (const attribute of ['aria-valuemin', 'aria-valuemax', 'aria-valuenow'])
                meter.removeAttribute(attribute);
            fill.style.transform = 'scaleX(0)';
            return;
        }
        if (meter.dataset.health === String(health) && meter.dataset.maxHealth === String(maxHealth)) return;
        this.#id(side + '-health').textContent = String(Math.ceil(health));
        const damage = Number(meter.dataset.health) - health;
        this.#clearDamage(side);
        const ratio = Math.max(0, Math.min(1, health / maxHealth));
        gauge.toggleAttribute('data-critical', health > 0 && ratio <= 0.25);
        meter.style.setProperty('--hp', ratio * 100 + '%');
        echo.style.transition = damage > 0 ? '' : 'none';
        if (damage > 0) {
            loss.textContent = '−' + damage;
            const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            const animations = [
                loss.animate(
                    [
                        { opacity: 1, transform: reduced ? 'none' : 'scale(1.23)' },
                        { opacity: 1, transform: 'none', offset: 0.25 },
                        { opacity: 1, offset: 0.74 },
                        { opacity: 0 },
                    ],
                    { duration: 680, easing: 'ease-out' },
                ),
            ];
            if (!reduced) {
                animations.push(
                    meter
                        .querySelector('.hp-edge')
                        .animate(
                            [
                                { transform: 'translateX(-50%) scaleX(4)', boxShadow: '0 0 15px 5px #fff9bd' },
                                { transform: 'translateX(-50%) scaleX(1)' },
                            ],
                            { duration: 230, easing: 'ease-out' },
                        ),
                );
                animations.push(
                    fill.animate([{ filter: 'brightness(1.65)' }, { filter: 'none' }], {
                        duration: 180,
                        easing: 'ease-out',
                    }),
                );
            }
            this.#damageAnimations.set(side, animations);
        }
        meter.dataset.health = String(health);
        meter.dataset.maxHealth = String(maxHealth);
        meter.setAttribute('aria-valuemin', '0');
        meter.setAttribute('aria-valuemax', String(maxHealth));
        meter.setAttribute('aria-valuenow', String(health));
        fill.style.transform = 'scaleX(' + ratio + ')';
        echo.style.transform = fill.style.transform;
    }
    #clearDamage(side) {
        for (const animation of this.#damageAnimations.get(side) ?? []) animation.cancel();
        this.#damageAnimations.delete(side);
    }
    poise(side, poise, practice) {
        const meter = this.#id(side + '-poise-meter');
        const fill = this.#id(side + '-poise-fill');
        const label = this.#id(side + '-poise-label');
        const value = this.#id(side + '-poise-value');
        const name = practice ? (side === 'player' ? '내 강인도' : '대상 강인도') : '강인도';
        const key = side === 'player' ? 'poise' : 'targetPoise';
        const data = this.#canvas.dataset;
        if (!poise) {
            for (const suffix of ['', 'Max', 'Broken']) delete data[key + suffix];
            label.textContent = name;
            value.textContent = '—';
            for (const key of ['value', 'max', 'broken']) delete meter.dataset[key];
            for (const attribute of ['aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext'])
                meter.removeAttribute(attribute);
            fill.style.transform = 'scaleX(0)';
            return;
        }
        const broken = String(!!poise.broken);
        // Confirmed health/contact can precede a consumable pose. Keep the
        // diagnostic canvas and real meter on the same authoritative value.
        const raw = String(poise.value),
            max = String(poise.max);
        if (data[key] !== raw) data[key] = raw;
        if (data[key + 'Max'] !== max) data[key + 'Max'] = max;
        if (data[key + 'Broken'] !== broken) data[key + 'Broken'] = broken;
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
    #stamina(side, fighter) {
        const bar = this.#id(side + '-stamina');
        const level = fighter?.stamina;
        if (!Number.isFinite(level)) {
            bar.hidden = true;
            return;
        }
        if (bar.hidden) bar.hidden = false;
        const empty = String(!!fighter.exhausted);
        if (bar.dataset.empty !== empty) bar.dataset.empty = empty;
        const value = Math.floor(level);
        const track = bar.querySelector('[role=meter]');
        if (track.getAttribute('aria-valuenow') === String(value)) return;
        track.setAttribute('aria-valuemax', STAMINA_MAX);
        track.setAttribute('aria-valuenow', value);
        track.firstElementChild.style.transform = 'scaleX(' + value / STAMINA_MAX + ')';
        bar.lastElementChild.textContent = value;
    }
    match(match, previousPhase) {
        this.health('player', match.playerHealth, match.maxHealth);
        this.health('opponent', match.opponentHealth, match.maxHealth);
        const seconds = Math.max(0, Math.ceil(match.remaining));
        const timer = this.#id('match-time');
        const readout = String(seconds).padStart(2, '0');
        if (timer.textContent !== readout) {
            timer.textContent = readout;
            timer.setAttribute('aria-label', '남은 시간 ' + seconds + '초');
            timer.parentElement.toggleAttribute('data-urgent', seconds <= 10);
        }
        this.#canvas.dataset.playerHealth = String(match.playerHealth);
        this.#canvas.dataset.opponentHealth = String(match.opponentHealth);
        this.#canvas.dataset.maxHealth = String(match.maxHealth);
        this.#canvas.dataset.matchPhase = match.phase;
        if (match.ring) {
            for (const side of ['player', 'opponent']) {
                const outside = match.ring[side + 'Outside'];
                const panel = this.#id(side + '-health-meter').parentElement;
                if (panel.hasAttribute('data-outside') !== outside) panel.toggleAttribute('data-outside', outside);
            }
            this.#canvas.dataset.ringLoss = match.ring.loss ?? '';
            this.#canvas.dataset.ringFall = match.ring.playerFalling
                ? match.ring.opponentFalling
                    ? 'both'
                    : 'player'
                : match.ring.opponentFalling
                  ? 'opponent'
                  : '';
        }
        this.#canvas.dataset.matchReason = match.reason ?? '';
        this.#canvas.dataset.winner = match.winner ?? '';
        if (match.phase === previousPhase) return;
        const ringOut = match.reason === 'ring';
        const reason =
            match.reason === 'ring-ko'
                ? '추락 · K.O. 동시 판정'
                : ringOut
                  ? '장외'
                  : match.reason === 'ko'
                    ? 'K.O.'
                    : '시간 종료';
        this.#id('finish-call').hidden = match.phase !== 'ending';
        if (match.phase === 'ending')
            this.#id('finish-call').textContent = ringOut
                ? { player: '장외패', opponent: '장외승', both: '동시 추락' }[match.ring.loss]
                : reason;
        if (match.phase === 'result') {
            this.#id('match-result-title').textContent = { player: '승리!', opponent: '패배', draw: '무승부' }[
                match.winner
            ];
            this.#id('match-result-reason').textContent = ringOut
                ? match.ring.loss === 'both'
                    ? '두 선수 모두 추락'
                    : match.ring.loss === 'player'
                      ? '절벽 아래로 떨어졌어요'
                      : '상대가 절벽 아래로 떨어졌어요'
                : reason;
            this.#id('final-player-health').textContent = String(Math.ceil(match.playerHealth));
            this.#id('final-opponent-health').textContent = String(Math.ceil(match.opponentHealth));
        }
    }
    feedback(f) {
        if (f.match?.phase === 'ending' || f.match?.phase === 'result') return;
        const L = f.last;
        if (L && L.hit && this.#announced !== L.id) {
            this.#announced = L.id;
            this.#until = f.clock + 0.52;
        }
        const HIT = L?.hit && f.clock < this.#until;
        const LABEL = {
            impact: '피격',
            fall: '넘어짐',
            rise: '일어나는 중',
            settle: '균형 회복',
        }[f.recovery];
        this.#canvas.dataset.demo = f.demo ?? '';
        if (f.demo) {
            this.#id('cue').hidden = true;
            this.#id('aim').hidden = true;
            this.action('시범 · ' + f.demo);
            return;
        }
        if (f.boards && f.boards.last && L?.hit && !LABEL) {
            this.action('');
            return;
        }
        const special = L?.technique && (f.phase || HIT);
        if (f.exhausted && !LABEL && !special) {
            this.action('기력 부족', f.combo ?? '');
            return;
        }
        const label = LABEL
            ? LABEL + (f.queued ? ' · 발차기 대기' : '')
            : L && (f.phase || HIT || f.combo)
              ? (L.air ? '공중 ' : '') +
                (special ? '✦ ' : L.side === 1 ? '오른발 ' : '왼발 ') +
                L.label +
                (HIT
                    ? L.counter
                        ? ' · ' + (L.counter === '맞받기' ? '맞받기!' : L.counter + ' 반격!')
                        : ' · 적중!'
                    : f.phase > 0.78 && !L.hit
                      ? ' · 빗나감'
                      : '')
              : '';
        const broke = !!f.poise?.broken || (!!f.targetPoise?.broken && HIT);
        this.action(
            label + (broke ? (label ? ' · ' : '') + '균형 붕괴!' : ''),
            f.combo ?? '',
            broke ? 'break' : special ? 'technique' : HIT ? 'hit' : '',
        );
    }
    cuePlaced() {
        this.#hints.cuePlaced();
    }
    reset(mode) {
        this.#hints.reset(mode);
        this.#announced = this.#until = 0;
        this.#stamina('player');
        this.#stamina('target');
        this.#guide.update();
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
            'simulationClock',
            'netTick',
            'netConfirmed',
            'netRollbacks',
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
            delete this.#canvas.dataset[key];
        }

        this.#id('match-hud').hidden = mode === 'main' || mode === 'break' || mode === 'moving';
        this.#boards.reset(mode);
        this.#id('finish-call').hidden = true;
        delete this.#canvas.dataset.ringLoss;
        delete this.#canvas.dataset.ringFall;
        for (const side of ['player', 'opponent'])
            this.#id(side + '-health-meter').parentElement.removeAttribute('data-outside');
        this.#id('menu-error').hidden = true;
        // Loading is not an authoritative reset acknowledgement.
        this.#id('hits').textContent = '—';
        this.health('player', null, null);
        this.health('opponent', null, null);
        this.poise('player', null, mode === 'practice');
        this.poise('target', null, mode === 'practice');
        this.#id('match-time').textContent = '—';
        this.#id('match-time').setAttribute('aria-label', '남은 시간');
        this.#id('match-time').parentElement.removeAttribute('data-urgent');
        this.#id('cue').hidden = true;
        this.#id('cue').firstElementChild.textContent =
            mode === 'ring'
                ? '상대를 절벽 밖으로 날려요'
                : mode === 'moving'
                  ? '깨고 발자국을 따라가요'
                  : mode === 'break'
                    ? '한 발에 몇 장?'
                    : mode === 'practice'
                      ? '샌드백을 눌러요'
                      : '상대를 눌러요';
        this.#id('aim').hidden = true;
        this.action(mode === 'main' ? '' : '도장 준비 중…');
    }
    charge(point, duration) {
        const ring = this.#id('charge');
        ring.hidden = !point;
        if (!point) return;
        ring.style.translate = point.x + 'px ' + point.y + 'px';
        if (duration) ring.style.setProperty('--hold', duration + 'ms');
    }
    #series(score) {
        const result = this.#id('series-result');
        result.hidden = !score;
        for (const side of ['player', 'opponent']) {
            const wins = this.#id(side + '-wins');
            wins.hidden = !score;
            wins.textContent = score ? score[side] + '승' : '';
            this.#id('series-' + side).textContent = String(score?.[side] ?? 0);
        }
        const draws = this.#id('series-draws');
        draws.hidden = !score?.draw;
        draws.textContent = score?.draw ? score.draw + '무' : '';
    }
    rematch(duel) {
        this.#series(duel?.series);
        const status = this.#id('rematch-status'),
            again = this.#id('restart-match'),
            change = this.#id('rematch-switch'),
            other = this.#id('online-other');
        const state = duel?.rematchState;
        const left = state === 'left',
            busy = state === 'starting';
        const refocus =
            left && this.#id('match-result').open && [document.body, again, change].includes(document.activeElement);
        other.hidden = status.hidden = !duel;
        change.hidden = !duel || left;
        again.disabled = change.disabled = busy || left;
        // Keep each mode in the same slot even when proposals cross.
        const highlighted = left
            ? other
            : duel && (duel.offeredMode ?? duel.requestedMode) === duel.alternateMode
              ? change
              : again;
        for (const button of [again, change, other]) {
            button.classList.toggle('primary', button === highlighted);
            button.classList.toggle('secondary', button !== highlighted);
        }
        if (!duel) {
            delete status.dataset.state;
            again.textContent = '다시 겨루기';
            return;
        }
        const names = { sparring: '기본 겨루기', ring: '장외전' };
        const { mode, alternateMode, requestedMode, offeredMode } = duel;
        const label = (choice) => {
            if (busy) return choice === (requestedMode ?? mode) ? '준비 중…' : names[choice];
            if (choice === requestedMode) return '신청 취소';
            if (choice === offeredMode) return choice === mode ? '재대전 수락' : names[choice] + ' 수락';
            return choice === mode && !offeredMode ? '한 판 더' : names[choice] + ' 제안';
        };
        again.textContent = left ? '재대전 불가' : label(mode);
        change.textContent = label(alternateMode);
        // Follow the default action when an offer arrives or is withdrawn.
        // Never steal focus from Home, search, or a pending cancellation.
        const defaultFocused =
            state === 'offered' && status.dataset.state === 'available' && document.activeElement === again;
        const withdrawn =
            state === 'available' && status.dataset.state === 'offered' && document.activeElement === change;
        status.dataset.state = state;
        status.textContent = {
            available: '같은 상대와 다시 겨뤄요',
            waiting: names[requestedMode] + ' · 상대의 수락을 기다리는 중…',
            offered: '상대가 ' + names[offeredMode] + (offeredMode === 'ring' ? '을' : '를') + ' 제안했어요',
            conflict: '상대의 제안 · ' + names[offeredMode],
            starting: names[requestedMode ?? mode] + ' 준비 중…',
            left: '상대가 나갔어요',
        }[state];
        if (refocus) other.focus({ preventScroll: true });
        else if (defaultFocused || withdrawn) highlighted.focus({ preventScroll: true });
    }
    matchmaking(status, mode) {
        const labels = {
            search: '매칭 중…',
            waiting: '상대를 기다리는 중…',
            pair: '도장 연결 중…',
            disconnected: '상대와 연결이 끊겼습니다.',
            failed: '연결하지 못했습니다. 다시 시도해 주세요.',
        };
        const start = this.#id('online-start'),
            cancel = this.#id('online-cancel');
        const waiting = ['search', 'waiting', 'pair'].includes(status);
        const restore = document.activeElement === cancel;
        start.hidden = waiting;
        cancel.hidden = !waiting;
        this.#id('online-status').textContent = waiting
            ? (mode === 'ring' ? '장외전' : '기본 겨루기') + ' · ' + labels[status]
            : (labels[status] ?? '');
        if (status === 'search') cancel.focus({ preventScroll: true });
        else if (!waiting && restore) start.focus({ preventScroll: true });
    }
    #dialog(id, open) {
        const panel = this.#id(id);
        if (panel.open === open) return;
        if (open) {
            panel.hidden = false;
            panel.showModal();
        } else {
            panel.close();
            panel.hidden = true;
        }
    }
    modal({ inGame, menuOpen, closing, ended, loading, arcade }) {
        const blocked = menuOpen || closing || ended || (inGame && loading);
        const wasBlocked = this.#canvas.inert;
        const visible = menuOpen && inGame && !closing && !ended;
        const panel = this.#id('pause-panel');
        if (visible !== panel.open) {
            this.#id('game-menu').setAttribute('aria-expanded', String(visible));
            for (const section of panel.querySelectorAll('details[open]')) section.open = false;
            this.#dialog('pause-panel', visible);
            if (visible) {
                this.#hints.dismiss();
                panel.querySelector('.dialog').scrollTop = 0;
            }
        }
        this.#dialog('match-result', ended && !arcade);
        this.#dialog('arcade-result', ended && arcade);
        for (const node of [
            this.#canvas,
            document.querySelector('header'),
            document.querySelector('footer'),
            this.#id('touch'),
            this.#id('push'),
            this.#id('heavy'),
            this.#id('show'),
        ]) {
            node.inert = blocked;
        }
        this.#canvas.tabIndex = inGame && !blocked ? 0 : -1;
        if (inGame && wasBlocked && !blocked) this.#canvas.focus({ preventScroll: true });
    }
    frame(f, practice, mark) {
        if (f.boards) this.#boards.paint(f.boards, f.clock);
        this.#stamina('player', f);
        this.#stamina('target', f.opponent);
        this.#guide.update(
            practice || f.boards || f.match?.phase === 'fighting' ? f.chain || null : null,
            f.queuedKind,
        );
        this.poise('player', f.poise, practice);
        this.poise('target', f.targetPoise, practice);
        this.#canvas.dataset.combo = f.combo ?? '';
        this.#canvas.dataset.lastLabel = f.last?.label ?? '';
        this.#canvas.dataset.lastKind = f.last?.kind ?? '';
        this.#canvas.dataset.lastId = String(f.last?.id ?? 0);
        this.#canvas.dataset.queued = String(f.queued);
        if (practice) this.#id('hits').textContent = String(f.hits).padStart(2, '0');
        this.#id('aim').hidden =
            !mark ||
            (f.last?.hit && f.last.id > mark.afterId) ||
            mark.end <= f.clock ||
            f.match?.phase === 'ending' ||
            f.match?.phase === 'result';
        this.#canvas.dataset.x = f.root[0].toFixed(3);
        this.#canvas.dataset.z = f.root[2].toFixed(3);
        this.#canvas.dataset.recovery = f.recovery;
        this.#canvas.dataset.down = String(f.groundedFall);
        this.#canvas.dataset.push = String(f.sincePush < 0.6);
        this.#id('push').classList.toggle('active', f.sincePush < 0.3);
        this.#id('push').textContent = f.sincePush < 0.3 ? '충격!' : 'Q · 충격';
        this.#canvas.dataset.jumps = f.airCount;
        this.#canvas.dataset.height = f.root[1].toFixed(3);
        this.#canvas.dataset.phase = String(f.phase);
        this.#canvas.dataset.simulationClock = String(f.clock);
        if (f.opponent) {
            this.#canvas.dataset.opponentRootX = f.opponent.root[0].toFixed(3);
            this.#canvas.dataset.opponentRootY = f.opponent.root[1].toFixed(3);
            this.#canvas.dataset.opponentRootZ = f.opponent.root[2].toFixed(3);
            this.#canvas.dataset.opponentRecovery = f.opponent.recovery ?? '';
            this.#canvas.dataset.opponentDown = String(f.opponent.groundedFall);
        }
        this.feedback(f);
        // Resolve what is actually visible after the loading label releases the
        // shared bottom slot on short landscape screens.
        this.#hints.update(f, practice, mark);
    }
    confirmed(f, practice) {
        if (f.boards) this.#boards.observe(f.boards);
        this.#stamina('player', f);
        this.#stamina('target', f.opponent);
        this.#guide.update(
            practice || f.boards || f.match?.phase === 'fighting' ? f.chain || null : null,
            f.queuedKind,
        );
        this.poise('player', f.poise, practice);
        this.poise('target', f.targetPoise, practice);
        this.#canvas.dataset.lastId = String(f.last?.id ?? 0);
        this.#canvas.dataset.lastLabel = f.last?.label ?? '';
        this.#canvas.dataset.lastKind = f.last?.kind ?? '';
        if (practice) this.#id('hits').textContent = String(f.hits).padStart(2, '0');
        this.feedback(f);
    }
}
