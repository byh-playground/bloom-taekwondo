import { Vector3, Quaternion } from 'three';
import { BladeGeometry } from '../simulation/geometry.js';
import { ReplayTimeline } from '../../dojang/finish-replay.js';
import { ReplayCamera } from '../../dojang/replay-camera.js';
import { ReplayHistory } from '../../dojang/replay-history.js';
import { RingPose } from './ring-view.js';

// Retain confirmed samples only for online matches. The cliff finish uses
// Taekwondo's two-shot timeline, speed ramps, camera selection and slide test.
export class Replay {
    history = [];
    angle = 0;
    cut = 0;
    record(frame) {
        const last = this.history.at(-1);
        if (last && frame.tick <= last.tick) return;
        const changed = frame.injuries.some((injury, i) => injury?.surfaces !== last?.injuries[i]?.surfaces);
        if (!frame.ring && last && frame.tick - last.tick < 2 && !frame.ended && !changed) return;
        this.history.push(frame);
        if (this.history.length > (frame.ring ? 320 : 126)) this.history.shift();
    }
    prepareRing() {
        if (this.prepared) return !!this.timeline;
        this.prepared = true;
        const loss = this.history.at(-1)?.ring?.loss;
        if (!['player', 'opponent'].includes(loss)) return false;
        const attacker = loss === 'player' ? 'opponent' : 'player';
        const victim = loss === 'player' ? 0 : 1;
        const finishIndex = this.history.findIndex((f) => f.ring?.loss);
        if (finishIndex < 1) return false;
        const finish = this.history[finishIndex].tick / 60;
        let index = finishIndex;
        while (index > 0) {
            const row = this.history[index],
                previous = this.history[index - 1];
            if (row.result?.transfer > 0 && row.result.victim === victim && row.result.id !== previous.result?.id)
                break;
            index--;
        }
        if (!index) return false;
        const hit = this.history[index].tick / 60;
        if (finish - hit > 2) return false;
        let start = index;
        while (start > 0 && this.history[start - 1].tick / 60 >= hit - 0.75) start--;
        const frames = this.history.slice(start).map(RingPose.from);
        if (!ReplayHistory.ringSlide(frames.slice(index - start, finishIndex - start + 1), attacker)) return false;
        const impact = this.history[index].result.pos;
        const contact = frames[index - start];
        (attacker === 'player' ? contact : contact.opponent).last = { impact };
        try {
            const timeline = new ReplayTimeline({ frames, hit, finish, attacker, impact, ring: true });
            const camera = new ReplayCamera(timeline.clip);
            this.timeline = timeline;
            this.shotCamera = camera;
            return true;
        } catch (error) {
            console.warn('Ring replay unavailable', error);
            return false;
        }
    }
    get camera() {
        return this.angle && this.timeline ? this.shotCamera : null;
    }
    play(now) {
        this.start = now;
        this.angle = 1;
        this.cut = 0;
    }
    next() {
        if (!this.timeline) this.angle = (this.angle % 3) + 1;
    }
    static blade(a, b, t) {
        const hand = new Vector3().copy(a.hand).lerp(b.hand, t);
        const axis = new Vector3(1, 0, 0);
        const rotation = (blade) =>
            new Quaternion().setFromUnitVectors(axis, new Vector3().subVectors(blade.tip, blade.hand).normalize());
        const direction = axis.applyQuaternion(rotation(a).slerp(rotation(b), t));
        return { ...a, hand, tip: hand.clone().addScaledVector(direction, BladeGeometry.length) };
    }
    sample(now) {
        if (this.timeline) {
            const elapsed = (now - this.start) / 1000;

            const { pose, cut, contact } = this.timeline.sample(Math.min(elapsed, this.timeline.duration));
            this.cut = cut;
            const frames = this.timeline.clip.frames;
            const next = frames.findIndex((f) => f.clock >= pose.clock);
            const upper = next < 0 ? frames.length - 1 : Math.max(1, next);
            const b = frames[upper],
                a = frames[upper - 1];
            const t = Math.max(0, Math.min(1, (pose.clock - a.clock) / (b.clock - a.clock)));
            const own = Replay.blade(a.snapshot, b.snapshot, t);
            const other = Replay.blade(a.snapshot.opponent, b.snapshot.opponent, t);
            // Keep blade and body on the same interpolated source clock.
            return {
                ...own,
                tick: Math.round(pose.clock * 60),
                players: [pose.parts, pose.opponent.parts],
                opponent: other,
                ring: pose.match.ring,
                ended: elapsed >= this.timeline.duration,
                result: contact?.snapshot.result ?? a.snapshot.result,
            };
        }
        const first = this.history[0].tick;
        const tick = first + (now - this.start) * 0.036;
        return this.history.find((frame) => frame.tick >= tick);
    }
}
