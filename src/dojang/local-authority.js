import { createDeadlineScheduler } from '../../sdk/simloop.js';
import { AttackBuffer, ATTACK_BUFFER_SECONDS } from './combat.js';
import { Dojang } from './simulation.js';
import { ReplayHistory } from './replay-history.js';
import { InputTiming } from './input-timing.js';
import { LobbyScenario } from './lobby-scenario.js';
import { Demonstration } from './showcase.js';

const STEP = 1 / 60;
// Worker-owned nominal 60Hz local clock, each step is the existing two 120Hz
// physics substeps. Fresh inputs arrive independently of display publication.
export class LocalAuthority {
    #game;
    #lobby;
    #demo;
    #nextDemo;
    #mode;
    #publish;
    #event;
    #scheduler;
    #frame;
    #published = false;
    #admitted;
    #paused;
    #closed = false;
    #time = 0;
    #timing = new InputTiming(STEP);
    #held = { x: 0, z: 0 };
    #pending = new AttackBuffer();
    #jumpAt = -Infinity;
    #cancel = false;
    #push = null;
    #show = false;
    #critical = null;
    #history;
    constructor({ mode, paused, publish, event, nextDemo, tourStage, best }) {
        this.#nextDemo = nextDemo;
        this.#mode = mode;
        this.#admitted = mode === 'preview';
        this.#paused = paused;
        this.#publish = publish;
        this.#event = event;
        if (mode === 'preview') {
            this.#lobby = new LobbyScenario();
            this.#frame = this.#lobby.step();
        } else {
            if (mode === 'ring' || (mode === 'match' && tourStage === undefined)) this.#history = new ReplayHistory();
            this.#game = new Dojang({ mode, tourStage, best, history: this.#history });
            this.#frame = this.#game.advance({ dt: STEP, x: 0, z: 0 });
        }
        this.#scheduler = createDeadlineScheduler({
            getIntervalMs: () => STEP * 1000,
            maxBacklogTicks: 6,
            pulse: (now, { due }) => {
                try {
                    this.#tick(now, due);
                } catch (error) {
                    this.#event({ type: 'local-error', error });
                    this.close();
                }
            },
        });
        this.#sendPose();
        this.#refreshClock();
    }
    input(command) {
        if (this.#closed || this.#paused || !this.#admitted || this.#mode === 'preview') return;
        const now = performance.now();
        command = InputTiming.arrive(command, performance.timeOrigin + now);
        this.#held = { x: command.x, z: command.z };
        if (command.clearAttack) {
            this.#pending.clear();
            this.#jumpAt = -Infinity;
            this.#push = null;
            this.#show = false;
            this.#cancel = true;
        }
        if (command.attack) this.#pending.put(command.attack, now / 1000);
        if (command.jump) this.#jumpAt = now - 1000 * (command.jumpAge ?? 0);
        if (command.push) this.#push = command.push;
        if (command.show) this.#show = true;
    }
    pause(paused) {
        if (this.#closed) return;
        this.#paused = paused;
        this.#held = { x: 0, z: 0 };
        this.#pending.clear();
        this.#jumpAt = -Infinity;
        this.#cancel = true;
        this.#push = null;
        this.#show = false;
        this.#timing.reset();
        this.#refreshClock(true);
    }
    // Only local gameplay admission is tied to one coherent visible pose.
    // It is never paced by subsequent rendering or pose acknowledgements.
    admit() {
        if (this.#closed || this.#admitted) return;
        this.#admitted = true;
        this.#timing.reset();
        this.#refreshClock(true);
    }
    #canAdvance() {
        return (
            this.#admitted &&
            !this.#paused &&
            (this.#lobby || (this.#frame.match?.phase !== 'result' && !this.#frame.boards?.arcade?.ended))
        );
    }
    #refreshClock(rebase = false) {
        if (this.#published && !this.#canAdvance()) this.#scheduler.stop();
        else if (!this.#scheduler.running) this.#scheduler.start();
        else if (rebase) this.#scheduler.rebase();
    }
    #input(now, elapsed) {
        const input = {
            ...this.#held,
            inputElapsed: elapsed,
            dt: STEP,
            attack: this.#pending.take(now / 1000),
            jump: now - this.#jumpAt < ATTACK_BUFFER_SECONDS * 1000,
            clearAttack: this.#cancel,
            push: this.#push,
            show: this.#show,
        };
        this.#jumpAt = -Infinity;
        this.#cancel = this.#show = false;
        this.#push = null;
        return input;
    }
    #advance(input) {
        if (
            this.#demo &&
            (this.#demo.done || input.show || input.attack || input.jump || input.push || input.x || input.z)
        ) {
            this.#demo.dispose();
            this.#demo = null;
        }
        if (input.show && this.#mode === 'practice') this.#demo = new Demonstration(this.#nextDemo());
        if (!this.#demo) return this.#game.advance(input);
        const frame = this.#game.advance({
            dt: 0,
            x: 0,
            z: 0,
            inputElapsed: input.inputElapsed,
            clearAttack: input.clearAttack,
        });
        const take = this.#demo.step(STEP);
        return { ...frame, root: [-0.55, 0, 0], bag: { x: 1.13, y: 1.29, z: 0 }, parts: take.parts, demo: take.label };
    }
    #tick(now, due) {
        if (this.#closed) return;
        if (this.#canAdvance()) {
            const elapsed = this.#timing.elapsed(now);
            for (let i = 0; i < Math.max(1, due); i++) {
                this.#frame = this.#lobby ? this.#lobby.step() : this.#advance(this.#input(now, i === 0 ? elapsed : 0));
                this.#time += STEP * 1000;
                this.#confirmed();
                if (!this.#canAdvance()) break;
            }
            this.#published = false;
        }
        if (!this.#published) this.#sendPose();
        if (this.#published && !this.#canAdvance()) this.#scheduler.stop();
    }
    #confirmed() {
        // A display slot can be busy at contact, including during the lobby loop.
        const contactPose = (this.#lobby ?? this.#game).contactPose;
        if (this.#lobby && !contactPose) return;
        const f = this.#frame,
            match = f.match;
        const key = JSON.stringify([
            f.poseGeneration,
            f.last?.id,
            f.last?.hit,
            f.hits,
            f.boards?.last?.id,
            f.boards?.last?.score,
            f.boards?.last?.finished,
            f.boards?.ready,
            f.boards?.streak,
            f.boards?.misses,
            f.boards?.arcade?.ended,
            f.poise.broken,
            match?.phase,
            match?.playerHealth,
            match?.opponentHealth,
            f.opponent?.hits,
            f.opponent?.poise.broken,
        ]);
        if (key === this.#critical) return;
        this.#critical = key;
        const replay = match?.phase === 'result' && this.#history?.take(match);
        const stats = (body) => ({ last: body.last, hits: body.hits, poise: body.poise });
        this.#event({
            type: 'local-confirmed',
            presentationMs: this.#time,
            stable: {
                ...stats(f),
                ...(contactPose && { contactPose }),
                ...(this.#lobby && { poseGeneration: f.poseGeneration }),
                ...(f.boards ? { boards: f.boards } : {}),
                ...(f.opponent ? { opponent: stats(f.opponent) } : {}),
                targetPoise: f.targetPoise,
                match: replay ? { ...match, replay } : match,
            },
        });
    }
    #sendPose() {
        this.#published = this.#publish({ ...this.#frame, presentationMs: this.#time });
    }
    close() {
        if (this.#closed) return;
        this.#closed = true;
        this.#scheduler?.stop();
        this.#demo?.dispose();
        this.#game?.free();
        this.#lobby?.close();
    }
}
