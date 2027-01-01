import { Vector3 } from 'three';
import { JudoMatch, HZ, TUNING } from './world.js';
import { startHook, hookCommand } from './foot-aim.js';
import { LessonProgress } from './lesson.js';

const duration = 60 * HZ;
const neutral = {};
function command(view, state, input = neutral) {
    const { x = 0, z = 0, px = 0, pz = 0, dx = 0, dy = 0, dz = 0, leg = 0, turn = false } = input;
    const move = new Vector3(x, 0, z).clampLength(0, 1).multiplyScalar(TUNING.walkSpeed);
    const pull = px || pz ? new Vector3(px, 0, pz).clampLength(0, 1) : null;
    const cmd = { move, pull, turn, aim: {}, kick: null };
    if (!leg || view.player.recovering || view.player.down) {
        state.hook = null;
        state.leg = 0;
        return cmd;
    }
    if (state.leg !== leg) {
        state.leg = leg;
        state.hook = startHook(view, leg % 2 ? 'left' : 'right', leg > 2);
    }
    state.hook.pivot = turn;
    const drag = new Vector3(dx, 0, dz).clampLength(0, 0.65).setY(Math.max(0, Math.min(0.85, dy)));
    const action = hookCommand(view, state.hook, drag);
    if (action.reap) action.reap.drive = move.clone();
    if (!move.lengthSq() && action.step) move.copy(action.step);
    return Object.assign(cmd, action);
}

// Every match uses a single world. Rotate only the guest presentation by
// pi about Y so the local athlete starts on the left on both devices.
function position(p, guest) {
    return { x: guest ? -p.x : p.x, y: p.y ?? 0, z: guest ? -p.z : p.z };
}
function athlete(raw, body, guest) {
    const parts = raw.parts.map(([p, q]) => [
        position(p, guest),
        guest ? { x: q.z, y: q.w, z: -q.x, w: -q.y } : { x: q.x, y: q.y, z: q.z, w: q.w },
    ]);
    return {
        ...raw,
        parts,
        root: position(raw.root, guest),
        upright: body.upright(),
        onMat: body.onMat,
        recovering: body.recovering,
    };
}

export class JudoRound {
    elapsed = 0;
    seats = [
        { leg: 0, hook: null },
        { leg: 0, hook: null },
    ];
    ended = false;
    constructor(mode = 'online') {
        this.mode = mode;
        this.game = new JudoMatch({
            opponentMode:
                mode === 'online' || mode === 'lesson' || mode === 'practice' || mode === 'demo' ? 'idle' : 'ai',
        });
        if (mode === 'lesson') this.lesson = new LessonProgress();
        this.competitive = mode === 'online' || mode === 'ai';
    }
    get world() {
        return this.game.world;
    }
    step([first, second] = []) {
        if (this.ended) return;
        const g = this.game;
        const a = command(g.seat(0), this.seats[0], this.mode === 'demo' && this.elapsed < 40 ? { x: 0.65 } : first);
        const b =
            this.mode === 'online'
                ? command(g.seat(1), this.seats[1], second)
                : this.mode === 'demo'
                  ? command(g.seat(1), this.seats[1], this.elapsed < 40 ? { x: -0.65 } : {})
                  : undefined;
        const snap = g.step(a, b);
        this.elapsed++;
        this.lesson?.observe(snap, a);
        this.ended = this.competitive && (!!(snap.ippons || snap.opponentIppons) || this.elapsed >= duration);
    }
    frame(index = 0) {
        const g = this.game,
            v = g.seat(index),
            s = g.snapshot(),
            guest = index === 1;
        const me = athlete(guest ? s.opponent : s.player, v.player, guest);
        const other = athlete(guest ? s.player : s.opponent, v.opponent, guest);
        const ippons = guest ? s.opponentIppons : s.ippons,
            opponentIppons = guest ? s.ippons : s.opponentIppons;
        const diff = ippons - opponentIppons || other.falls - me.falls;
        const dir = v.blockDirection,
            throwDir = v.throwDirection;
        return {
            tick: this.elapsed / 2,
            time: s.time,
            seconds: Math.max(0, Math.ceil((duration - this.elapsed) / HZ)),
            score: [
                other.falls + Number(this.ended && ippons > 0),
                me.falls + Number(this.ended && opponentIppons > 0),
            ],
            ended: this.ended,
            result: this.ended ? (diff > 0 ? 'win' : diff < 0 ? 'loss' : 'draw') : null,
            player: me,
            opponent: other,
            ippons,
            opponentIppons,
            landingImpulse: guest ? s.landingImpulse.slice().reverse() : s.landingImpulse,
            playerGrip: guest ? s.opponentGrip : s.playerGrip,
            opponentGrip: guest ? s.playerGrip : s.opponentGrip,
            gripped: s.gripped,
            gripWeight: s.gripWeight,
            tensions: s.tensions,
            gripStrength: TUNING.gripStrength,
            ipponImpulse: TUNING.ipponImpulse,
            segments: s.grips.map((on, i) => (on ? g.gripSegment(i).map((p) => position(p, guest)) : null)),
            hooked: v.hooked,
            reaping: v.reaping,
            blockDirection: dir ? position(dir, guest) : null,
            shoulderReady: v.shoulderReady,
            throwDirection: throwDir ? position(throwDir, guest) : null,
            fired: !!this.seats[index].hook?.fired,
            walked: this.lesson?.walked,
            stage: this.lesson?.stage ?? null,
        };
    }
    capture() {
        return { game: this.game.capture(), elapsed: this.elapsed, ended: this.ended, seats: this.seats };
    }
    restore(bytes, state) {
        this.game.restore(bytes, state.game);
        this.elapsed = state.elapsed;
        this.ended = state.ended;
        this.seats = state.seats;
    }
    close() {
        this.world.free();
    }
}
