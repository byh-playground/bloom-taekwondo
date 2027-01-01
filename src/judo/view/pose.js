import { InterpolationTimeline } from '../../../sdk/interpolation.js';

// A bounded display clock samples both athletes, the cloth and the targets
// together. Authoritative score and lesson state never use interpolation.
export class PoseBuffer {
    sequence = 0;
    last = new Map();
    constructor(online) {
        this.timeline = new InterpolationTimeline({
            schema: { x: 'number', y: 'number', z: 'number', qx: 'number', qy: 'number', qz: 'number', qw: 'number' },
            clock: 'bounded',
            stepMs: online ? 50 : 1000 / 60,
            delayMs: online ? 65 : 1000 / 60,
        });
    }
    accept(frame, now) {
        this.frame = frame;
        const entities = [];
        const add = (id, p, q = { x: 0, y: 0, z: 0, w: 1 }) => {
            const prev = this.last.get(id);
            const sign = prev && prev.x * q.x + prev.y * q.y + prev.z * q.z + prev.w * q.w < 0 ? -1 : 1;
            const values = { x: p.x, y: p.y, z: p.z, qx: q.x * sign, qy: q.y * sign, qz: q.z * sign, qw: q.w * sign };
            this.last.set(id, { x: values.qx, y: values.qy, z: values.qz, w: values.qw });
            entities.push({ id, generation: 0, values });
        };
        for (const side of ['player', 'opponent']) {
            add(side, frame[side].root);
            frame[side].parts.forEach(([p, q], i) => add(side + i, p, q));
        }
        frame.segments.forEach((pair, i) => pair?.forEach((p, j) => add('g' + i + j, p)));
        this.timeline.accept({ revision: 0, sequence: ++this.sequence, timeMs: frame.time * 1000, entities }, now);
    }
    sample(now) {
        const f = this.frame;
        if (!f || f.ended) return f;
        const out = { ...f },
            v = {};
        const point = (id, p) => (this.timeline.sampleInto(id, 0, now, v) ? { x: v.x, y: v.y, z: v.z } : p);
        for (const side of ['player', 'opponent']) {
            const parts = f[side].parts.map(([p, q], i) => {
                const position = point(side + i, p);
                if (position === p) return [p, q];
                const n = Math.hypot(v.qx, v.qy, v.qz, v.qw) || 1;
                return [position, { x: v.qx / n, y: v.qy / n, z: v.qz / n, w: v.qw / n }];
            });
            out[side] = { ...f[side], root: point(side, f[side].root), parts };
        }
        out.segments = f.segments.map((pair, i) => pair?.map((p, j) => point('g' + i + j, p)));
        return out;
    }
}
