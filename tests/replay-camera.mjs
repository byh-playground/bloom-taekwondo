import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { ReplayCamera } from '../src/dojang/replay-camera.js';

// Same kick and fall on every edge, from either seat. The two cuts should
// preserve direction, frame the actual contact and see past the cliff lip.
for (let i = 0; i < 12; i++) {
    const yaw = (i * Math.PI) / 6;
    const out = new Vector3(Math.cos(yaw), 0, Math.sin(yaw));
    const at = (radius, y) => out.clone().multiplyScalar(radius).setY(y);
    const impact = at(1.86, 1.58);
    for (const ring of [false, true]) {
        const attacker = i % 2 ? 'opponent' : 'player';
        const frames = Array.from({ length: 34 }, (_, j) => {
            const clock = 0.35 + j * 0.05;
            const body = (distance, dy) => ({
                parts: Array.from({ length: 15 }, (_, index) => [
                    at(distance, dy + ([0.9, 1.3, 1.62, 0.6, 0.3, 0.08][index] ?? 0.9)),
                ]),
            });
            const source = body(1, 0);
            const target = body(2.02 + Math.max(0, clock - 1) * 1.2, -Math.max(0, clock - 1.2) * (ring ? 2.5 : 0.95));
            source.parts[5] = [impact];
            return {
                clock,
                match: { ring: ring ? { radius: 2.55 } : null },
                ...(attacker === 'player' ? source : target),
                opponent: attacker === 'player' ? target : source,
            };
        });
        const camera = new ReplayCamera({
            frames,
            ring,
            attacker,
            hit: 1,
            finish: ring ? 1.65 : 1,
            start: 0.28,
            wideEnd: 1.33,
            closeStart: 0.64,
            end: 2,
            impact,
        });
        const eye = new Vector3(),
            focus = new Vector3();
        for (const aspect of [390 / 844, 844 / 390, 1280 / 720]) {
            const height = camera.frame(1, 0, aspect, focus, eye);
            const previous = eye.clone();
            const before = new Vector3(eye.z, 0, -eye.x).dot(out);
            for (const [clock, cut] of [
                [0.35, 0],
                [1, 0],
                [1, 1],
                [1.65, 1],
                [2, 1],
            ]) {
                const h = camera.frame(clock, cut, aspect, focus, eye);
                assert.ok(Number.isFinite(h) && h > 0);
                if (!cut) assert.equal(height, h);
                const right = new Vector3(eye.z, 0, -eye.x).normalize();
                const up = eye.clone().cross(right).normalize();
                assert.ok(before * right.dot(out) > 0);
                if (cut) {
                    assert.ok(previous.angleTo(eye) > 0.45);
                    if (ring) assert.ok(eye.dot(out) > 0);
                }
                const frame = frames.find((f) => Math.abs(f.clock - clock) < 0.01);
                const victim = attacker === 'player' ? frame.opponent : frame;
                const points = clock === 1 ? [impact, victim.parts[2][0]] : [victim.parts[0][0]];
                if (clock > 1 && ring) points.push(at(2.55, 0));
                if (clock > 1 && !ring) points.push(at(1, 1.62), at(1, 0.08));
                for (const point of points) {
                    const rel = point.clone().sub(focus);
                    assert.ok(Math.abs(rel.dot(right)) < (h * aspect) / 2);
                    assert.ok(Math.abs(rel.dot(up)) < h / 2);
                }
            }
        }
    }
}
console.log('Replay camera: contact, attack direction and cliff sight lines passed');
