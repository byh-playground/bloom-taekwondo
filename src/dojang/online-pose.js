import { InterpolationTimeline } from '../../sdk/interpolation.js';

// Display only: never use sampled joints for combat or advancing a physics world.
export class PeerPoseView {
    #timeline = new InterpolationTimeline({
        schema: { x: 'number', y: 'number', z: 'number', qx: 'number', qy: 'number', qz: 'number', qw: 'number' },
        stepMs: 50,
        delayMs: 65,
        clock: 'bounded',
    });
    #last = new Map();
    #frame;
    #sequence = 0;
    #time = -Infinity;
    capture(frame, now) {
        const time = frame.clock * 1000;
        if (time <= this.#time) return;
        this.#time = time;
        const entities = [];
        for (const [side, body] of [
            [0, frame],
            [1, frame.opponent],
        ]) {
            for (const [i, [p, q]] of body.parts.entries()) {
                const id = side + ':' + i;
                const prev = this.#last.get(id);
                // q and -q represent the same orientation. Choose shortest interpolation.
                const k = prev && prev.qx * q.x + prev.qy * q.y + prev.qz * q.z + prev.qw * q.w < 0 ? -1 : 1;
                const values = { x: p.x, y: p.y, z: p.z, qx: k * q.x, qy: k * q.y, qz: k * q.z, qw: k * q.w };
                this.#last.set(id, values);
                entities.push({ id, generation: 0, values });
            }
        }
        this.#timeline.accept({ revision: 0, sequence: ++this.#sequence, timeMs: time, entities }, now);
        this.#frame = structuredClone(frame);
    }
    sample(now) {
        const f = this.#frame;
        if (!f) return null;
        const v = {};
        for (const [side, body] of [
            [0, f],
            [1, f.opponent],
        ])
            for (const [i, [p, q]] of body.parts.entries()) {
                if (!this.#timeline.sampleInto(side + ':' + i, 0, now, v)) continue;
                p.x = v.x;
                p.y = v.y;
                p.z = v.z;
                const l = Math.hypot(v.qx, v.qy, v.qz, v.qw) || 1;
                q.x = v.qx / l;
                q.y = v.qy / l;
                q.z = v.qz / l;
                q.w = v.qw / l;
            }
        return f;
    }
}
