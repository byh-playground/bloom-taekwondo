import { Quaternion } from 'three';

// Both cuts address the same immutable physics samples. The source clock
// moves backwards only at the edit, independently of the match clock.
export class ReplayTimeline {
    #pose;
    #rotation = new Quaternion();
    #target = new Quaternion();
    #first;
    #second;
    #tail;
    #slow = 0.32;
    #cut;
    #next;
    constructor(clip) {
        const { frames, hit, finish, ring, impact } = clip;
        const start = Math.max(frames[0].clock, hit - 0.65);
        const end = Math.min(frames.at(-1).clock, Math.max(hit + 1, ring ? finish + 0.35 : hit + 1));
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
        this.clip = { ...clip, start, end };
        this.#first = hit + 0.15 - start;
        this.#second = Math.max(start, hit - 0.25);
        this.#tail = this.#first + hit - 0.12 - this.#second + 0.24 / this.#slow;
        this.duration = Math.min(3.5, this.#tail + end - hit - 0.12);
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
    sample(seconds) {
        const { frames, start, end, hit } = this.clip;
        const cut = seconds < this.#first ? 0 : 1;
        const slowStart = this.#tail - 0.24 / this.#slow;
        let clock;
        if (!cut) clock = start + seconds;
        else if (seconds < slowStart) clock = this.#second + seconds - this.#first;
        else if (seconds < this.#tail) clock = hit - 0.12 + (seconds - slowStart) * this.#slow;
        else clock = hit + 0.12 + (end - hit - 0.12) * ((seconds - this.#tail) / (this.duration - this.#tail));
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
        // The cut revisits the same hit. Deliver its exact sample once per
        // angle even if the display skipped over the physical contact tick.
        if (this.#cut !== cut) {
            this.#cut = cut;
            this.#next = 0;
            const from = cut ? this.#second : start;
            while (frames[this.#next]?.clock < from) this.#next++;
        }
        const first = this.#next;
        let contact;
        while (frames[this.#next]?.clock <= clock + 1e-7) {
            const frame = frames[this.#next++];
            if (frame.last?.impact || frame.opponent.last?.impact) contact = frame;
        }
        return { pose: this.#pose, cut, contact, first, next: this.#next };
    }
}

export class FinishReplay {
    #timeline;
    #started;
    #sounded;
    #dialog;
    #feel;
    #sound;
    #done;
    constructor(dialog, feel, sound, done) {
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
            this.#started = performance.now();
            this.#sounded = false;
            this.#dialog.dataset.cut = '0';
            this.#dialog.showModal();
        } catch (error) {
            this.cancel();
            console.warn('Replay unavailable', error);
        }
    }
    present(now) {
        const elapsed = Math.max(0, (now - this.#started) / 1000);
        if (elapsed >= this.#timeline.duration) return this.finish();
        try {
            const sample = this.#timeline.sample(elapsed);
            const { pose, cut } = sample;
            const clip = this.#timeline.clip;
            if (this.#dialog.dataset.cut !== String(cut)) this.#dialog.dataset.cut = String(cut);
            this.#feel.paintReplay(sample, clip, elapsed);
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
        this.#dialog.close();
        this.#feel.endReplay();
    }
    finish() {
        if (!this.active) return;
        this.cancel();
        this.#done();
    }
}
