import assert from 'node:assert/strict';
import { ReplayTimeline } from '../src/dojang/finish-replay.js';

const body = (clock) => ({
    clock,
    root: [clock, 1, 0],
    parts: [
        [
            { x: clock, y: 1, z: 0 },
            { x: 0, y: 0, z: 0, w: Math.round(clock * 60) % 2 ? -1 : 1 },
        ],
    ],
});
const frames = Array.from({ length: 241 }, (_, i) => ({ ...body(i / 60), opponent: body(i / 60) }));
const clip = { frames, hit: 1, finish: 1, impact: { x: 1, y: 1, z: 0 } };
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' vs ' + b);
const ko = new ReplayTimeline(clip);
close(ko.duration, 2.56);
for (const [at, cut, time] of [
    [0, 0, 0.35],
    [0.65, 0, 1],
    [0.81, 1, 0.76],
    [1.305, 1, 1],
    [1.405, 1, 1.032],
    [ko.duration, 1, 2],
]) {
    const sample = ko.sample(at);
    assert.equal(sample.cut, cut);
    close(sample.pose.clock, time);
    close(sample.pose.opponent.parts[0][0].x, time);
    close(Math.abs(sample.pose.parts[0][1].w), 1);
    close(sample.pose.root[0], time);
}
assert.equal(frames[0].root[0], 0);
const ring = new ReplayTimeline({ ...clip, ring: true, finish: 3 });
close(ring.duration, 3.5);
close(ring.sample(3.5).pose.clock, 3.35);
assert.throws(() => new ReplayTimeline({ ...clip, frames: frames.slice(60) }));
assert.throws(() => new ReplayTimeline({ ...clip, frames: frames.filter((f) => f.clock < 0.9 || f.clock > 1.1) }));
assert.throws(() => new ReplayTimeline({ ...clip, hit: NaN }));
console.log('Finish replay: two angles, slow contact, tail, missing frames');
