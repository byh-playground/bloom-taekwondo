import { Quaternion } from 'three';

const EXIT_BEAT_MS = 125;

// Each leg of a shot ramps between two playback rates. Integrate the
// velocity, so hitting a speed boundary never jumps the source clock.
class Shot {
    #segments = [];
    #clock;
    #speed;
    duration = 0;
    constructor(clock, speed) {
        this.#clock = clock;
        this.#speed = speed;
    }
    to(clock, speed) {
        if (clock <= this.#clock) return;
        const length = (2 * (clock - this.#clock)) / (this.#speed + speed);
        this.#segments.push({
            at: this.duration,
            length,
            clock: this.#clock,
            speed: this.#speed,
            change: speed - this.#speed,
        });
        this.#clock = clock;
        this.#speed = speed;
        this.duration += length;
    }
    sample(time) {
        for (const part of this.#segments) {
            const dt = time - part.at;
            if (dt < part.length) return part.clock + dt * (part.speed + (0.5 * part.change * dt) / part.length);
        }
        return this.#clock;
    }
}

export class ReplayTimeline {
    #pose;
    #rotation = new Quaternion();
    #target = new Quaternion();
    #wide;
    #close;
    #cut;
    #next;
    constructor(clip) {
        const { frames, hit, finish, ring, impact } = clip;
        const start = Math.max(frames[0].clock, hit - 0.72);
        const last = frames.at(-1).clock;
        const loser = (f) => (clip.attacker === 'player' ? f.opponent : f);
        // Give the floor reaction room, without lingering on a motionless KO.
        const landed = !ring && frames.find((f) => f.clock >= hit && loser(f).groundedFall);
        const end = ring ? last : Math.min(last, landed ? Math.max(hit + 0.76, landed.clock + 0.28) : hit + 1.05);
        if (
            ![start, end, hit, finish, impact.x, impact.y, impact.z].every(Number.isFinite) ||
            hit - start < 0.12 ||
            finish < hit ||
            end < finish + 0.12 ||
            frames.some(
                ({ clock }, i) =>
                    !Number.isFinite(clock) ||
                    (i && (clock <= frames[i - 1].clock || clock - frames[i - 1].clock > 0.1)),
            )
        )
            throw new Error('Incomplete finish replay');
        // Cut on the recoil, before the wide shot starts repeating the fall.
        const wideEnd = Math.min(end, hit + 0.33, ring ? finish + 0.18 : Infinity);
        const closeStart = Math.max(start, hit - 0.36);
        this.clip = { ...clip, start, end, wideEnd, closeStart };
        this.#wide = new Shot(start, 1);
        this.#wide.to(hit - 0.23, 1);
        this.#wide.to(hit, 0.72);
        this.#wide.to(wideEnd, 0.84);
        this.#close = new Shot(closeStart, 1);
        this.#close.to(hit - 0.12, 0.32);
        this.#close.to(hit + 0.12, 0.32);
        this.#close.to(Math.min(end, hit + 0.34), 0.95);
        if (ring) {
            // Recover time only on a long slide. Return to regular speed at the lip.
            if (finish - hit > 0.95) {
                const speed = Math.min(1.95, (finish - hit) / 0.83);
                this.#close.to(hit + 0.54, speed);
                this.#close.to(finish - 0.22, speed);
                this.#close.to(finish, 1);
            } else this.#close.to(finish, 1);
        }
        this.#close.to(end, ring ? 1.12 : 0.85);
        this.duration = this.#wide.duration + this.#close.duration;
        this.#pose = structuredClone(frames[0]);
    }
    #blend(out, a, b, t, clock) {
        out.clock = clock;
        out.recovery = a.recovery;
        out.last = a.last;
        out.phase = a.phase;
        out.hits = a.hits;
        out.stepId = a.stepId;
        out.airborne = a.airborne;
        out.groundedFall = a.groundedFall;
        out.poise = a.poise;
        for (let i = 0; i < 3; ++i) out.root[i] = a.root[i] + (b.root[i] - a.root[i]) * t;
        for (let i = 0; i < out.parts.length; ++i) {
            const [p, q] = out.parts[i];
            const [from, r] = a.parts[i];
            const [to, s] = b.parts[i];
            for (const axis of ['x', 'y', 'z']) p[axis] = from[axis] + (to[axis] - from[axis]) * t;
            const rotation = this.#rotation.copy(r).slerp(this.#target.copy(s), t);
            q.x = rotation.x;
            q.y = rotation.y;
            q.z = rotation.z;
            q.w = rotation.w;
        }
    }
    poseAt(clock) {
        const { frames } = this.clip;
        let lo = 0,
            hi = frames.length - 1;
        while (hi - lo > 1) {
            const mid = (hi + lo) >> 1;
            if (frames[mid].clock <= clock) lo = mid;
            else hi = mid;
        }
        const a = frames[lo],
            b = frames[hi];
        const t = (clock - a.clock) / (b.clock - a.clock);
        this.#blend(this.#pose, a, b, t, clock);
        this.#blend(this.#pose.opponent, a.opponent, b.opponent, t, clock);
        this.#pose.match = a.match;
        return this.#pose;
    }
    sample(seconds) {
        const { frames, start, closeStart } = this.clip;
        const cut = seconds < this.#wide.duration ? 0 : 1;
        const clock =
            seconds >= this.duration
                ? this.clip.end
                : cut
                  ? this.#close.sample(seconds - this.#wide.duration)
                  : this.#wide.sample(seconds);
        const pose = this.poseAt(clock);
        // The cut revisits the same hit. Deliver its exact sample once per
        // angle even if the display skipped over the physical contact tick.
        if (this.#cut !== cut) {
            this.#cut = cut;
            this.#next = 0;
            const from = cut ? closeStart : start;
            while (frames[this.#next]?.clock < from) this.#next++;
        }
        const first = this.#next;
        let contact;
        while (frames[this.#next]?.clock <= clock + 1e-7) {
            const frame = frames[this.#next++];
            if (frame.last?.impact || frame.opponent.last?.impact) contact = frame;
        }
        return { pose, cut, contact, first, next: this.#next };
    }
}

export class FinishReplay {
    #timeline;
    #started;
    #scene;
    #lastFrame;
    #liveClock;
    #sounded;
    #dialog;
    #feel;
    #sound;
    #done;
    constructor(dialog, feel, sound, scene, done) {
        this.#scene = scene;
        this.#dialog = dialog;
        this.#feel = feel;
        this.#sound = sound;
        this.#done = done;
        // A release from a held kick has no matching press inside this modal.
        dialog.onclick = () => this.finish();
        dialog.onkeydown = (event) => {
            if (event.repeat && ['Space', 'Enter', 'Escape'].includes(event.code)) event.preventDefault();
        };
        dialog.oncancel = (event) => {
            event.preventDefault();
            this.finish();
        };
    }
    get active() {
        return !!this.#timeline;
    }
    begin(clip) {
        if (!clip || document.hidden) return;
        try {
            this.#timeline = new ReplayTimeline(clip);
            this.#started = undefined;
            this.#sounded = false;
            this.#lastFrame = performance.now();
            this.#liveClock = Math.max(clip.finish, this.#scene.fall?.clock ?? clip.finish);
        } catch (error) {
            this.cancel();
            console.warn('Replay unavailable', error);
        }
    }
    // The result message may beat the last visible pose, especially online.
    // Continue showing only the unpresented part of the confirmed fall with
    // the live camera. This does not advance the game or emit the hit again.
    #completeFall(now, dt) {
        const fall = this.#scene.fall;
        if (fall?.outAt !== undefined) return now - fall.outAt >= EXIT_BEAT_MS;
        const { end } = this.#timeline.clip;
        if (this.#liveClock >= end) {
            if (!fall) return true;
            this.#scene.finishFall(dt);
            return false;
        }
        this.#liveClock = Math.min(end, this.#liveClock + dt);
        this.#scene.paint(this.#timeline.poseAt(this.#liveClock));
        return false;
    }
    present(now) {
        try {
            const dt = Math.min(0.075, Math.max(0, (now - this.#lastFrame) / 1000));
            this.#lastFrame = now;
            if (this.#started === undefined) {
                if (this.#timeline.clip.ring && !this.#completeFall(now, dt)) return;
                this.#started = now;
                this.#dialog.dataset.cut = '0';
                this.#dialog.showModal();
            }
            const elapsed = Math.max(0, (now - this.#started) / 1000);
            if (this.#timeline.clip.ring && this.#dialog.dataset.cut === '1' && this.#scene.fall) {
                const fall = this.#scene.fall;
                if (now - fall.outAt >= EXIT_BEAT_MS) return this.finish();
                if (fall.clock >= this.#timeline.clip.end) {
                    if (fall.outAt === undefined) this.#scene.finishFall(dt);
                    return;
                }
            }
            if (elapsed >= this.#timeline.duration && !this.#timeline.clip.ring) return this.finish();
            const sample = this.#timeline.sample(Math.min(elapsed, this.#timeline.duration));
            const { pose, cut } = sample;
            const clip = this.#timeline.clip;
            if (this.#dialog.dataset.cut !== String(cut)) this.#dialog.dataset.cut = String(cut);
            this.#feel.paintReplay(sample, clip, elapsed);
            if (elapsed >= this.#timeline.duration && !this.#scene.fall) return this.finish();
            if (cut && !this.#sounded && pose.clock >= clip.hit) {
                this.#sounded = true;
                this.#sound.play('crack', 0.72);
            }
        } catch (error) {
            console.warn('Replay interrupted', error);
            this.finish();
        }
    }
    cancel() {
        if (!this.active) return;
        this.#timeline = null;
        if (this.#dialog.open) this.#dialog.close();
        this.#feel.endReplay();
    }
    finish() {
        if (!this.active) return;
        this.cancel();
        this.#done();
    }
}
