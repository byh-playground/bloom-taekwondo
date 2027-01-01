import { FriendInvites } from './friend-invites.js';
import { DojangSound } from './sound.js';
import { RIVALS } from './rivals.js';
import { MatchFeel } from './match-feel.js';
import { FinishReplay } from './finish-replay.js';
import { DojangTour } from './tour.js';
import { enableInstallation } from './installation.js';
import { SpatialHud } from './spatial-hud.js';
import { DojangHud } from './dojang-hud.js';
import { DojangHost } from './dojang-host.js';
import { LocalDojang } from './local-dojang.js';
import { PeerPoseView } from './online-pose.js';
import { OnlineDuel } from './online-room.js';
import { DojangInput } from './dojang-input.js';
import { DojangScene } from './scene.js';
import { createNavigation } from '../../sdk/navigation.js';
import { FramePacer } from '../../sdk/simloop.js';

// Application owns navigation, scene admission and controls; simulation,
// input collection and HUD are independent composed owners.
class DojangApplication {
    #element;
    #canvas;
    #hud;
    #scene;
    #spatialHud;
    #sound;
    #feel;
    #showcase;
    #replay;
    #host;
    #local;
    #navigation;
    #pacer;
    #reducedMotion;
    #version;
    #state;
    #menuOpen;
    #failed;
    #epoch;
    #mark;
    #steering = false;
    #screen;
    #onlinePose;
    #localPose;
    #localPoseGeneration;
    #online;
    #invites;
    #inGame;
    #ending;
    #result;
    #canStep;
    #active;
    #inPractice;
    #input;
    #goHome;
    #tour;
    #stage;
    #ringStage;
    constructor() {
        this.#element = (id) => document.getElementById(id);
        this.#canvas = this.#element('arena');
        this.#hud = new DojangHud(this.#canvas, this.#element);
        this.#scene = new DojangScene(this.#canvas);
        this.#spatialHud = new SpatialHud(this.#scene, this.#canvas, this.#element, () => this.#hud.cuePlaced());
        this.#host = new DojangHost({ receive: this.#receiveFrame, event: this.#receiveEvent, error: this.#fail });
        this.#local = new LocalDojang(this.#host, this.#receiveLocal, this.#applyLocalConfirmed, this.#fail);
        // Navigation canonicalizes the hash immediately, so capture the incoming link first.
        const entryUrl = location.href;
        this.#navigation = createNavigation({
            normalize: ({ screen, item }) => ({
                screen: ['main', 'practice', 'break', 'moving', 'match', 'ring', 'tour', 'challenge'].includes(screen)
                    ? screen
                    : 'main',
                item: screen === 'challenge' || screen === 'ring' ? item : null,
            }),
        });
        this.#pacer = new FramePacer({ minHz: 60 });
        this.#reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
        this.#sound = new DojangSound();
        this.#feel = new MatchFeel(this.#scene, this.#element('strike-fx'), this.#sound, this.#reducedMotion);
        // Preview and replay share the live renderer, but never its hit counters
        // or audio. FinishReplay owns the single audible second-angle strike.
        this.#showcase = new MatchFeel(
            this.#scene,
            this.#element('strike-fx'),
            { play() {}, stop() {} },
            this.#reducedMotion,
        );
        this.#replay = new FinishReplay(this.#element('replay'), this.#showcase, this.#sound, this.#scene, () => {
            this.#feel.finish(this.#state.match);
            this.#updateModal();
        });
        this.#version = document.querySelector('meta[name="bloom-version"]')?.content;
        this.#element('version').textContent = this.#version ? 'v' + this.#version : '';
        this.#state = null;
        this.#menuOpen = false;
        this.#failed = false;
        this.#epoch = 0;
        this.#screen = () => document.body.dataset.screen;
        this.#online = new OnlineDuel(
            (status) => {
                if (status === 'rematch') {
                    this.#hud.rematch(this.#online);
                    return;
                }
                this.#invites.update(status);
                if (status === 'pair') {
                    this.#local.close();
                } else if (['failed', 'disconnected', 'idle', 'retry-invite', 'cancelled-invite'].includes(status)) {
                    if (this.#screen() === 'main') {
                        this.#startPreview();
                    }
                }
                this.#syncOnlineButton();
                this.#hud.matchmaking(this.#invites.open ? 'idle' : status, this.#online.mode);
                if (status === 'disconnected' && this.#screen() !== 'main')
                    this.#navigation.navigate({ screen: 'main' });
            },
            () => {
                this.#invites.entered();
                this.#onlinePose = new PeerPoseView({ delayMs: 25 });
                this.#pacer.rebase();
                // Rematches reuse the current route, but need a fresh HUD and input cycle.
                if (this.#screen() === 'match') this.#activate('match');
                else this.#navigation.navigate({ screen: 'match' });
                this.#hud.matchmaking('active');
            },
            (frame) => {
                const now = performance.now();
                const first = !this.#onlinePose.presented;
                this.#scene.response.receive(frame.phase);
                this.#onlinePose.capture(frame, now);
                this.#canvas.dataset.netTick = frame.net.tick;
                this.#canvas.dataset.netConfirmed = frame.net.confirmed;
                this.#canvas.dataset.netRollbacks = frame.net.rollbacks;
                this.#paintFrame(frame);
                // Navigation, authority and the first aimable pose become available
                // in the same task. A touch never waits for the next display callback.
                if (first) this.#presentOnline(now);
            },
            this.#host,
            undefined,
            this.#applyOnlineConfirmed,
        );
        this.#inGame = () => this.#screen() !== 'main';
        this.#ending = () => this.#state?.match?.phase === 'ending';
        this.#result = () => this.#state?.match?.phase === 'result' || !!this.#state?.boards?.arcade?.ended;
        this.#canStep = () => this.#inGame() && !this.#menuOpen && !this.#failed && !this.#result() && !document.hidden;
        this.#active = () =>
            this.#canStep() && !this.#ending() && !!this.#state && (this.#online.active || this.#local.active);
        this.#inPractice = () => this.#screen() === 'practice';
        this.#input = new DojangInput(this.#canvas, this.#element('stick'), {
            active: this.#active,
            inGame: () => this.#inGame() && !this.#result(),
            menu: () => this.#setMenu(!this.#menuOpen),
            shove: this.#shove,
            clear: this.#clear,
            aim: this.#aimAttack,
            preview: (point, duration) => this.#hud.charge(point, duration),
            changed: this.#submitInput,
        });
        this.#goHome = () => {
            if (this.#ending()) return;
            if (this.#stage !== undefined) this.#navigation.replace({ screen: 'main' });
            else this.#navigation.navigate({ screen: 'main' });
        };
        this.#tour = new DojangTour(
            this.#element,
            (stage) => this.#navigation.replace({ screen: 'challenge', item: String(stage) }),
            () => this.#navigation.replace({ screen: 'main' }),
            this.#sound,
        );
        this.#invites = new FriendInvites(
            this.#element,
            this.#version ?? 'dev',
            (invite, match, signal) => {
                if (invite.mode === 'ring') this.#scene.prepareCliff();
                this.#online.join(invite.version, invite.mode, { match, signal, expiresAt: invite.expiresAt });
            },
            () => this.#online.leave(),
        );
        this.#bindControls();
        this.#run();
        this.#invites.accept(entryUrl, true);
        // A popstate listener can already have normalized location.hash.
        // The hashchange event still carries the original invitation.
        window.addEventListener('hashchange', ({ newURL }) => {
            if (!/^#invite(?:=|$)/.test(new URL(newURL).hash) || this.#invites.owns(newURL)) return;
            this.#online.leave();
            this.#navigation.replace({ screen: 'main' }, { force: true });
            this.#invites.accept(newURL);
        });
    }
    #bindControls() {
        this.#element('pause-home').onclick = this.#goHome;
        this.#element('result-home').onclick = this.#goHome;
        this.#element('arcade-home').onclick = this.#goHome;
        this.#element('arcade-result').oncancel = (event) => {
            event.preventDefault();
            this.#goHome();
        };
        this.#element('arcade-retry').onclick = () => {
            if (this.#state?.boards?.arcade?.ended) this.#activate('moving');
        };
        this.#element('restart-match').onclick = () => {
            if (!this.#result()) return;
            if (this.#stage !== undefined && this.#state.match.winner === 'player') {
                this.#navigation.replace({ screen: 'tour' });
            } else if (this.#online.active) {
                this.#online.rematch();
            } else this.#activate(this.#screen());
        };
        window.addEventListener('offline', this.#syncOnlineButton);
        window.addEventListener('online', this.#syncOnlineButton);
        this.#syncOnlineButton();
        const onlinePicker = this.#element('online-select');
        this.#element('online-start').onclick = () => {
            this.#invites.select(false);
            onlinePicker.showModal();
        };
        this.#element('online-close').onclick = () => onlinePicker.close();
        const findOpponent = (mode) => {
            // Build and upload the cliff before either peer starts its first simulation tick.
            if (mode === 'ring') this.#scene.prepareCliff();
            this.#online.join(this.#version ?? 'dev', mode);
        };
        for (const mode of ['sparring', 'ring']) {
            this.#element('online-' + mode).onclick = () => {
                onlinePicker.close();
                if (this.#invites.friends) this.#invites.host(mode);
                else findOpponent(mode);
            };
        }
        this.#element('rematch-switch').onclick = () => {
            if (!this.#online.active || !this.#result()) return;
            const mode = this.#online.alternateMode;
            if (mode === 'ring' && this.#online.requestedMode !== mode) this.#scene.prepareCliff();
            this.#online.rematch(mode);
        };
        this.#element('online-other').onclick = () => {
            if (!this.#online.active || !this.#result()) return;
            const mode = this.#online.mode;
            this.#navigation.navigate({ screen: 'main' });
            findOpponent(mode);
        };
        this.#element('online-cancel').onclick = () => this.#online.leave();
        this.#element('tour-start').onclick = () => {
            this.#online.leave();
            this.#navigation.navigate({ screen: 'tour' });
        };
        this.#element('match-start').onclick = () => {
            this.#online.leave();
            this.#navigation.navigate({ screen: 'match' });
        };
        this.#element('ring-start').onclick = () => {
            this.#online.leave();
            this.#navigation.navigate({ screen: 'ring', item: '1' });
        };
        this.#element('ring-next').onclick = () => {
            if (this.#ringStage !== undefined && this.#result())
                this.#navigation.replace({ screen: 'ring', item: String((this.#ringStage + 1) % RIVALS.length) });
        };
        const picker = this.#element('board-select');
        this.#element('boards-open').onclick = () => {
            this.#online.leave();
            picker.showModal();
        };
        this.#element('boards-close').onclick = () => picker.close();
        for (const screen of ['break', 'moving']) {
            this.#element(screen + '-start').onclick = () => {
                picker.close();
                this.#navigation.navigate({ screen });
            };
        }
        this.#element('break-practice').onclick = () => {
            this.#navigation.replace({ screen: this.#inPractice() ? 'break' : 'practice' });
        };
        this.#element('practice-start').onclick = () => {
            this.#online.leave();
            this.#navigation.navigate({ screen: 'practice' });
        };
        const menu = this.#element('game-menu');
        menu.onclick = () => this.#setMenu(true);
        // A stick drag followed by rotation can suppress the browser's synthetic
        // click. Consume touchend once, before the close button appears beneath it.
        menu.addEventListener(
            'touchend',
            (event) => {
                const touch = event.changedTouches[0];
                event.preventDefault();
                if (touch && menu.contains(document.elementFromPoint(touch.clientX, touch.clientY))) menu.click();
            },
            { passive: false },
        );
        this.#element('open-guide').onclick = () => {
            this.#setMenu(true);
            if (this.#menuOpen) this.#element('guide-details').open = true;
        };
        this.#element('pause-panel').onclick = (event) => {
            if (event.target === event.currentTarget) this.#setMenu(false);
        };
        this.#element('resume').onclick = () => this.#setMenu(false);
        this.#element('pause-panel').oncancel = (event) => {
            event.preventDefault();
            this.#setMenu(false);
        };
        this.#element('match-result').oncancel = (event) => {
            event.preventDefault();
            this.#goHome();
        };
        this.#element('reload').onclick = () => location.reload();
        document.addEventListener('click', (e) => {
            if (
                e.target.closest(
                    '#boards-open, #boards-close, #tour-stamps button, #tour-photo, #online-start, #invite-public, #invite-friends, #invite-copy, #invite-share, #invite-cancel, #online-sparring, #online-ring, #online-close, #online-cancel, #online-other, #rematch-switch, body[data-seat] #restart-match, #resume, #game-menu, #result-home, #pause-home, #tour-close, #show',
                )
            )
                this.#sound.play('select', 0.63);
        });
        this.#element('show').onclick = () => {
            if (this.#active() && this.#inPractice()) this.#input.show();
        };
        this.#element('match-start').disabled = this.#element('practice-start').disabled = false;
        this.#element('tour-start').disabled = false;
        this.#element('boards-open').disabled = this.#element('ring-start').disabled = false;
        this.#navigation.subscribe(
            ({ screen, item }) => {
                const next = this.#stage === undefined ? undefined : this.#stage + 1;
                this.#stage = undefined;
                this.#ringStage = undefined;
                if (screen === 'ring') {
                    const stage = Number(item);
                    this.#ringStage = item !== null && Number.isInteger(stage) && RIVALS[stage] ? stage : 1;
                    this.#activate('match');
                } else if (screen === 'challenge') {
                    const stage = Number(item);
                    if (item === null || !this.#tour.unlocked(stage)) {
                        this.#navigation.replace({ screen: 'tour' });
                        return;
                    }
                    this.#stage = stage;
                    this.#activate('match');
                } else if (screen === 'tour') {
                    this.#activate('main');
                    this.#tour.open(next);
                } else this.#activate(screen);
            },
            { immediate: true },
        );
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                this.#replay.finish();
                this.#feel.clearImpact();
                this.#showcase.clearImpact();
                this.#local.pause(true);
                if (this.#online.active && !this.#result()) this.#online.leave('disconnected');
                else if (this.#inGame()) this.#setMenu(true);
            } else {
                this.#pacer.rebase();
                this.#startPreview();
            }
        });
        this.#reducedMotion.addEventListener('change', () => {
            if (this.#screen() !== 'main') return;
            this.#local.close();
            this.#startPreview();
        });
        this.#element('push').onclick = () => this.#shove(4.4);
        this.#element('heavy').onclick = () => this.#shove(10);
        this.#element('jump').onpointerdown = () => {
            if (this.#active()) this.#input.jump();
        };
        window.addEventListener('pagehide', (event) => {
            if (!event.persisted) {
                this.#online.leave('idle', !this.#invites.open);
                this.#local.close();
                this.#input.dispose();
                this.#sound.dispose();
                void this.#host.close();
            }
        });
    }
    #run() {
        requestAnimationFrame(this.#loop);
        Promise.all([this.#host.start(), this.#hud.recordsReady])
            .then(() => {
                this.#canvas.dataset.simulationMode = this.#host.mode;
                if (this.#screen() === 'main') this.#startPreview();
                else this.#startLocal();
            })
            .catch(this.#fail);
    }
    #clear = () => {
        this.#input.clear();
        this.#mark = null;
        this.#element('aim').hidden = true;
    };

    #updateModal = () => {
        this.#hud.modal({
            inGame: this.#inGame(),
            menuOpen: this.#menuOpen,
            closing: this.#inGame() && (this.#ending() || this.#replay.active),
            ended: this.#inGame() && this.#result() && !this.#replay.active,
            arcade: this.#screen() === 'moving',
            loading: !this.#state,
        });
    };

    #setMenu = (on) => {
        if (!this.#inGame() || this.#ending() || this.#result() || on === this.#menuOpen) return;
        this.#menuOpen = on;
        this.#clear();
        if (!this.#online.active) {
            if (on) this.#sound.stop();
            this.#sound.score(on ? 'pause' : 'fight');
            this.#local.pause(on || document.hidden);
        }
        // In a live duel the other fighter keeps playing. Release held movement immediately.
        if (!on || this.#online.active) this.#submitInput();
        this.#updateModal();
    };

    #newLocalPose = () => {
        this.#localPose = new PeerPoseView({ stepMs: 1000 / 60, delayMs: 1000 / 60, local: true });
        this.#localPoseGeneration = undefined;
        this.#pacer.rebase();
    };

    #startLocal = () => {
        if (!this.#host.mode || this.#online.pairing || this.#online.active) return;
        this.#newLocalPose();
        this.#local.start(
            this.#ringStage !== undefined ? 'ring' : this.#screen() === 'main' ? 'preview' : this.#screen(),
            this.#epoch,
            this.#menuOpen || document.hidden || (this.#screen() === 'main' && this.#reducedMotion.matches),
            this.#ringStage ?? this.#stage,
            this.#screen() === 'break'
                ? this.#hud.boardBest
                : this.#screen() === 'moving'
                  ? this.#hud.movingBest
                  : undefined,
        );
    };

    #startPreview = () => {
        if (
            this.#navigation.snapshot().screen === 'tour' ||
            this.#screen() !== 'main' ||
            document.hidden ||
            this.#failed ||
            this.#online.pairing ||
            this.#online.active ||
            !this.#host.mode
        )
            return;
        if (this.#local.epoch !== this.#epoch) this.#startLocal();
        else this.#local.pause(this.#reducedMotion.matches);
    };

    #activate = (mode) => {
        this.#replay.cancel();
        this.#local.close();
        if (mode === 'main' && this.#online.pending) this.#online.leave();
        const online = this.#online.active;
        if (!online) {
            this.#onlinePose = null;
            delete document.body.dataset.seat;
        } else document.body.dataset.seat = this.#online.guest ? 'red' : 'blue';
        this.#hud.rematch(online ? this.#online : null);
        this.#epoch++;
        this.#tour.enter(this.#ringStage ?? this.#stage);
        const localRing = this.#ringStage !== undefined;
        const ring = localRing || (online && this.#online.mode === 'ring');
        document.body.toggleAttribute('data-ring', ring);
        this.#element('ring-next').hidden = !localRing;
        if (online) {
            this.#element('opponent-name').dataset.name = '상대';
            this.#element('opponent-name').textContent = ring ? '장외전 · 상대' : '상대';
        }
        if (localRing) {
            this.#element('ring-next').textContent =
                '다음 상대 · ' + RIVALS[(this.#ringStage + 1) % RIVALS.length].name;
            this.#element('opponent-name').dataset.name = RIVALS[this.#ringStage].name;
            this.#element('opponent-name').textContent = '장외전 · ' + RIVALS[this.#ringStage].name;
        }
        this.#sound.score(
            mode === 'main' ? (this.#navigation.snapshot().screen === 'tour' ? 'tour' : 'home') : 'fight',
        );
        this.#scene.setTourStage(this.#ringStage ?? this.#stage ?? null);
        this.#feel.reset();
        this.#showcase.reset();
        this.#state = null;
        this.#failed = false;
        this.#menuOpen = false;
        this.#input.resetCycle();
        this.#mark = null;
        this.#clear();
        this.#element('board-select').close();
        this.#element('online-select').close();
        this.#invites.close();
        document.body.dataset.screen = mode;
        this.#element('mode-title').textContent = online
            ? '온라인 ' + (ring ? '장외전' : '겨루기') + ' · ' + (this.#online.guest ? '홍' : '청')
            : ring
              ? '장외전'
              : mode === 'match'
                ? '겨루기'
                : mode === 'break'
                  ? '송판 격파'
                  : mode === 'moving'
                    ? '이동 격파'
                    : '자유 연습';
        this.#element('break-practice').textContent = mode === 'practice' ? '고정 송판 격파' : '자유 연습';
        document.title = 'BLOOM 태권도' + (mode === 'main' ? '' : ' · ' + this.#element('mode-title').textContent);
        this.#canvas.setAttribute(
            'aria-label',
            mode === 'main' ? '태권도 시연' : '태권도 ' + this.#element('mode-title').textContent,
        );
        this.#hud.reset(ring ? 'ring' : mode);
        this.#updateModal();
        if (mode === 'main') {
            this.#element('match-start').focus({ preventScroll: true });
            this.#startPreview();
        } else {
            if (!this.#online.active) this.#startLocal();
        }
    };

    #rememberAttack = (kind, point) => {
        if (!this.#active() || !this.#state || !point) return;
        const target = { x: point.x, y: point.y, z: point.z };
        // Worker가 처리 중인 동안에도 마지막 입력 하나만 보존한다.
        this.#input.attack(kind, target, performance.now());
        this.#mark = { point: target, afterId: this.#state.last?.id ?? 0, end: this.#state.clock + 0.67 };
        this.#element('aim').dataset.kind = kind;
        // Discrete commands do not wait for a render callback when the Worker is free.
        this.#submitInput();
    };

    #aimAttack = (event, kind) => {
        if (!this.#state || !this.#active()) return;
        this.#canvas.focus({ preventScroll: true });
        const visible = this.#online.active ? this.#onlinePose?.presented : this.#localPose?.presented;
        if (visible) {
            const point = this.#scene.target(event.x, event.y, visible);
            if (this.#online.active && point && !this.#state.phase)
                this.#scene.response.press(event.x, event.y, kind === 'heavy');
            this.#rememberAttack(kind, point);
        }
    };

    #shove = (strength) => {
        if (!this.#active() || !this.#inPractice() || !this.#state) return;
        this.#input.shove(strength);
    };

    #fail = (error) => {
        if (error) console.error(error);
        this.#failed = true;
        this.#local.pause(true);
        this.#clear();
        if (this.#inGame()) this.#hud.action('실행 오류 · 새로고침해 주세요');
        else this.#element('menu-error').hidden = false;
    };

    #displayMatch = (match, previousPhase) => {
        if (match.phase !== previousPhase && match.phase !== 'fighting') {
            this.#clear();
            this.#menuOpen = false;
            this.#mark = null;
            this.#hud.action('');
            this.#element('cue').hidden = this.#element('aim').hidden = true;
        }
        if (match.phase === 'result' && previousPhase !== 'result') {
            this.#sound.score('result');
            if (match.replay) {
                // Keep the transient pose buffer out of live state, even if no final pose arrives.
                const { replay, ...result } = match;
                this.#state.match = result;
                if (this.#stage === undefined) this.#replay.begin(replay);
            }
        }
        if (this.#stage !== undefined && match.phase === 'result' && previousPhase !== 'result') {
            this.#sound.stop();
            this.#tour.result(this.#stage, match.winner, () => this.#feel.finish(match, this.#stage));
        }
        if (this.#online.active && match.phase === 'result' && previousPhase !== 'result')
            this.#hud.rematch(this.#online);
        this.#hud.match(match, previousPhase);
        if (this.#stage === undefined && !this.#replay.active) this.#feel.finish(match);
        if (match.phase !== previousPhase) {
            this.#updateModal();
        }
    };

    #applyOnlineConfirmed = (stable, confirmed) => {
        if (!this.#state || !this.#online.active) return;
        const previous = this.#state.match?.phase;
        const { opponent, match, ...own } = stable;
        if (this.#state.match && match.playerHealth < this.#state.match.playerHealth) this.#input.clearAttack();
        this.#state = {
            ...this.#state,
            ...own,
            opponent: { ...this.#state.opponent, ...opponent },
            targetPoise: opponent.poise,
            match,
            net: { ...this.#state.net, confirmed },
        };
        this.#canvas.dataset.netConfirmed = confirmed;
        this.#displayMatch(match, previous);
        this.#hud.confirmed(this.#state, this.#inPractice());
        this.#feel.confirmed(stable, this.#onlinePose?.presented?.clock ?? this.#state.clock, this.#online.guest);
    };

    #applyLocalConfirmed = (stable) => {
        if (!this.#state || this.#online.active) return;
        if (!this.#inGame()) {
            if (stable.poseGeneration === this.#localPoseGeneration)
                this.#showcase.confirmed(stable, this.#state.clock, false);
            return;
        }
        const previous = this.#state.match?.phase;
        const { opponent, ...own } = stable;
        if (this.#state.match && stable.match && stable.match.playerHealth < this.#state.match.playerHealth)
            this.#input.clearAttack();
        this.#state = {
            ...this.#state,
            ...own,
            ...(opponent ? { opponent: { ...this.#state.opponent, ...opponent } } : {}),
        };
        if (stable.match) this.#displayMatch(stable.match, previous);
        this.#hud.confirmed(this.#state, this.#inPractice());
        this.#feel.confirmed(stable, this.#localPose?.presented?.clock ?? this.#state.clock, false);
    };

    #receiveFrame = (frame, context) => {
        if (context.type === 'online') this.#online.frame(frame, context.generation);
        else this.#local.frame(frame, context);
    };

    #receiveEvent = (event) => {
        if (!this.#local.event(event)) this.#online.event(event);
    };

    #receiveLocal = (frame) => {
        if (this.#online.active || this.#online.pairing) return;
        if (!this.#localPose || this.#localPoseGeneration !== frame.poseGeneration) {
            if (this.#inGame() && this.#localPoseGeneration !== frame.poseGeneration) this.#feel.reset();
            if (!this.#inGame()) this.#showcase.reset();
            this.#newLocalPose();
            this.#localPoseGeneration = frame.poseGeneration;
        }
        const first = !this.#localPose.presented;
        const now = performance.now();
        this.#localPose.capture(frame, now);
        this.#paintFrame(frame);
        if (first) {
            this.#presentLocal(now);
            // A fresh local world has no queued attack to cancel. Sending the loading
            // clear before admission would occupy the edge lane until its ACK.
            this.#input.consume();
            this.#updateModal();
        }
    };

    #paintFrame = (f) => {
        const previousMatchPhase = this.#state?.match?.phase;
        // Clear click intent that arrived while the Worker was resolving a hit.
        if (
            (f.recovery && !this.#state?.recovery) ||
            (this.#state?.match && f.match?.playerHealth < this.#state.match.playerHealth)
        ) {
            this.#input.clearAttack();
        }
        this.#state = f;
        if (!this.#inGame()) {
            this.#showcase.confirmed(f, f.clock, false);
            return;
        }
        const view = this.#online.active ? this.#onlinePose : this.#localPose;
        this.#feel.confirmed(f, view?.presented?.clock ?? f.clock, f.redSeat);
        // 처리 중 이미 끝난 경기가 있었다면 일시정지 오버레이 대신 결과를 표시한다.
        if (f.match) this.#displayMatch(f.match, previousMatchPhase);
        if (f.boards?.arcade?.ended && !this.#element('arcade-result').open) {
            this.#clear();
            this.#menuOpen = false;
            this.#sound.score('result');
            this.#sound.play('bell', 0.9);
            this.#hud.frame(f, false, null);
            this.#updateModal();
            return;
        }
        if (this.#menuOpen && !this.#online.active) return;
        this.#hud.frame(f, this.#inPractice(), this.#mark);
    };

    #submitInput = () => {
        if (!this.#inGame() || this.#failed || (!this.#online.active && !this.#local.active)) return;
        const axes = this.#input.sample(performance.now(), this.#active());
        this.#steering = this.#screen() === 'moving' && !!(axes.x || axes.z);
        const command = this.#steering ? this.#scene.chaseMovement(axes) : axes;
        if (this.#online.active ? this.#online.sendInput(command) : this.#local.sendInput(command))
            this.#input.consume();
    };

    #presentLocal = (now) => {
        const pose = this.#localPose?.sample(now);
        if (pose) {
            if (this.#inGame()) {
                this.#feel.present(pose);
                this.#spatialHud.present(pose, this.#inPractice(), this.#mark);
                // Reproject held axes when the view moves without a new device event.
                if (this.#steering && pose.boards?.moving && this.#active()) this.#submitInput();
            } else this.#showcase.present(pose);
        }
    };

    #presentOnline = (now) => {
        const pose = this.#onlinePose?.sample(now);
        if (pose) {
            this.#feel.present(pose);
            this.#spatialHud.present(pose, this.#inPractice(), this.#mark);
        }
    };

    #syncOnlineButton = () => {
        const button = this.#element('online-start');
        button.disabled = !navigator.onLine || !!this.#online.pending;
        this.#element('online-ring').disabled = this.#element('online-sparring').disabled = button.disabled;
        this.#element('online-other').disabled = !navigator.onLine;
        this.#element('online-label').textContent = navigator.onLine ? '온라인 1대1' : '오프라인';
    };

    #loop = (now) => {
        requestAnimationFrame(this.#loop);
        if (!this.#pacer.accept(now)) return;
        if (this.#replay.active) return this.#replay.present(now);
        // Cooperative fallback only: do not start another expensive draw
        // ahead of a fresh edge on the same Main-thread host. At most one
        // frame is skipped per submitted edge, even if its ACK is delayed.
        if (
            this.#host.mode === 'inline' &&
            (this.#online.active ? this.#online.takePresentationYield() : this.#local.takePresentationYield())
        )
            return;
        if (this.#online.active) this.#presentOnline(now);
        else this.#presentLocal(now);
    };
}
new DojangApplication();
enableInstallation();
