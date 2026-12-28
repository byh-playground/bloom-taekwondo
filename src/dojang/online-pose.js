import { InterpolationTimeline } from '../../sdk/interpolation.js';

// Display only: never use sampled joints for combat or advancing a physics world.
// All projected coordinates and the camera read the same buffered clock.
export class PeerPoseView {
    #timeline;
    #local;
    #last = new Map();
    #frame;
    #presented = null;
    #initial;
    #fields = {};
    #sequence = 0;
    #time = -Infinity;
    #confirmed = -1;
    #firstTime = null;

    constructor({ stepMs = 50, delayMs = 65, local = false } = {}) {
        this.#local = local;
        this.#timeline = new InterpolationTimeline({
            schema: {
                x: 'number',
                y: 'number',
                z: 'number',
                qx: 'number',
                qy: 'number',
                qz: 'number',
                qw: 'number',
                hits: 'discrete',
                ix: 'discrete',
                iy: 'discrete',
                iz: 'discrete',
            },
            stepMs,
            delayMs,
            clock: 'bounded',
        });
    }
    get presented() {
        return this.#presented;
    }

    #entity(id, p, q = { x: 0, y: 0, z: 0, w: 1 }, body = null) {
        const prev = this.#last.get(id);
        // q and -q represent the same orientation. Choose shortest interpolation.
        const k = prev && prev.qx * q.x + prev.qy * q.y + prev.qz * q.z + prev.qw * q.w < 0 ? -1 : 1;
        const impact = body?.last?.impact;
        const values = {
            x: p.x,
            y: p.y,
            z: p.z,
            qx: k * q.x,
            qy: k * q.y,
            qz: k * q.z,
            qw: k * q.w,
            hits: body?.hits ?? 0,
            ix: impact?.x ?? null,
            iy: impact?.y ?? null,
            iz: impact?.z ?? null,
        };
        this.#last.set(id, values);
        return { id, generation: 0, values };
    }

    capture(frame, now) {
        const time = this.#local ? frame.presentationMs : frame.clock * 1000;
        if (time < this.#time) return;
        // A confirmed result can arrive without advancing a frozen physics clock.
        // Keep confirmed HUD/impact metadata while the pose timeline stays monotonic.
        const confirmed = frame.net?.confirmed ?? -1;
        if (time === this.#time && confirmed <= this.#confirmed) return;
        this.#frame = structuredClone(frame);
        this.#time = time;
        this.#confirmed = confirmed;
        if (this.#firstTime === null) {
            this.#firstTime = time;
            this.#initial = this.#frame;
        }
        const entities = [];
        for (const [side, body] of [
            [0, frame],
            [1, frame.opponent],
        ]) {
            if (!body) continue;
            const [x, y, z] = body.root;
            entities.push(this.#entity(side + ':root', { x, y, z }, undefined, body));
            entities.push(this.#entity(side + ':bag', body.bag));
            for (const [i, [p, q]] of body.parts.entries()) entities.push(this.#entity(side + ':' + i, p, q));
        }
        this.#timeline.accept({ revision: 0, sequence: ++this.#sequence, timeMs: time, entities }, now);
    }

    #samplePoint(id, now, point) {
        const v = this.#fields;
        if (!this.#timeline.sampleInto(id, 0, now, v)) return false;
        point.x = v.x;
        point.y = v.y;
        point.z = v.z;
        return true;
    }

    sample(now) {
        const f = this.#frame;
        if (!f) return null;
        // Before the first delayed interval exists, all channels retain the first
        // snapshot rather than flashing a newer snapshot during initial buffering.
        const displayTime = this.#timeline.displayTime(now);
        if (displayTime < this.#firstTime) {
            this.#presented = this.#initial;
            return this.#presented;
        }
        const v = this.#fields;
        for (const [side, body] of [
            [0, f],
            [1, f.opponent],
        ]) {
            if (!body) continue;
            if (this.#timeline.sampleInto(side + ':root', 0, now, v)) {
                body.root[0] = v.x;
                body.root[1] = v.y;
                body.root[2] = v.z;
                body.hits = v.hits;
                // Confirmed impact coordinates are discrete at the same sample
                // as the joints. No speculative effects or event interpolation.
                const impact = v.ix === null ? null : { x: v.ix, y: v.iy, z: v.iz };
                if (body.last || impact) body.last = { ...body.last, impact };
            }
            this.#samplePoint(side + ':bag', now, body.bag);
            for (const [i, [p, q]] of body.parts.entries()) {
                if (!this.#samplePoint(side + ':' + i, now, p)) continue;
                const l = Math.hypot(v.qx, v.qy, v.qz, v.qw) || 1;
                q.x = v.qx / l;
                q.y = v.qy / l;
                q.z = v.qz / l;
                q.w = v.qw / l;
            }
        }
        if (!this.#local) f.clock = f.opponent.clock = Math.max(this.#firstTime, displayTime) / 1000;
        this.#presented = f;
        return f;
    }
}
