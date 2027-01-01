import assert from 'node:assert/strict';
import { FinishReplay, ReplayTimeline } from '../src/dojang/finish-replay.js';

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
const clip = { frames, attacker: 'player', hit: 1, finish: 1, impact: { x: 1, y: 1, z: 0 } };
frames[59].phase = 0.48;
frames[59].last = { id: 7, side: 1, kind: 'heavy', hit: false };
frames[60].last = { ...frames[59].last, hit: true, impact: clip.impact };
// The first cut should show the recoil before returning to the chamber.
const playback = new ReplayTimeline(clip);
const extension = playback.sample(0.75);
assert.equal(extension.pose.phase, 0.48);
assert.equal(extension.pose.last.side, 1);
assert.equal(extension.contact, undefined);
for (const time of [0.78, 1.93]) {
    assert.equal(playback.sample(time).contact, frames[60], 'one exact hit even across skipped frames');
    assert.equal(playback.sample(time + 0.01).contact, undefined, 'no repeat in the same cut');
}
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' vs ' + b);
const ko = new ReplayTimeline(clip);
assert.ok(ko.duration > 3.1 && ko.duration < 3.6);
for (const [at, cut, time] of [
    [0, 0, 0.28],
    [0.49, 0, 0.77],
    [ko.duration, 1, 2.05],
]) {
    const sample = ko.sample(at);
    assert.equal(sample.cut, cut);
    close(sample.pose.clock, time);
    close(sample.pose.opponent.parts[0][0].x, time);
    close(Math.abs(sample.pose.parts[0][1].w), 1);
    close(sample.pose.root[0], time);
}
assert.equal(frames[0].root[0], 0);
for (const hz of [20, 30, 60, 120]) {
    const run = new ReplayTimeline(clip);
    const hits = [];
    let change;
    let prev;
    for (let i = 0; i / hz < run.duration; i++) {
        const { pose, cut, contact } = run.sample(i / hz);
        if (cut && !change) {
            change = i / hz;
            assert.ok(prev > 1.27 && pose.clock < 0.71);
        } else if (prev !== undefined) assert.ok(pose.clock >= prev);
        if (contact) hits.push(i / hz);
        prev = pose.clock;
    }
    assert.equal(hits.length, 2);
    assert.ok(change - hits[0] > 0.35);
    assert.ok(hits[1] - change > 0.65);
}
const grounded = frames.map((f) => ({ ...f, opponent: { ...f.opponent, groundedFall: f.clock >= 1.5 } }));
const settled = new ReplayTimeline({ ...clip, frames: grounded });
close(settled.clip.end, 1.78);
assert.ok(settled.duration < ko.duration);

const longSlide = new ReplayTimeline({ ...clip, ring: true, finish: 3 });
assert.ok(longSlide.duration < 4.8);
close(longSlide.sample(longSlide.duration).pose.clock, 4);
const fall = { ...clip, ring: true, finish: 1.4, frames: frames.slice(0, 175) };
// A delivery stall leaves part of the fall unpresented. Show those poses
// first, then open on the first wide sample rather than skipping ahead.
const scene = {
    fall: { clock: 1.55 },
    paint(pose) {
        assert.ok(pose.clock >= this.fall.clock);
        this.fall = { clock: pose.clock, outAt: pose.clock >= 2.1 ? now : undefined };
    },
};
const dialog = {
    open: false,
    dataset: {},
    showModal() {
        this.open = true;
    },
    close() {
        this.open = false;
    },
};
let now = performance.now(),
    results = 0,
    sounds = 0;
const shown = [];
const feel = {
    paintReplay(sample) {
        shown.push(sample.pose.clock);
    },
    endReplay() {},
};
const run = new FinishReplay(
    dialog,
    feel,
    {
        play() {
            sounds++;
        },
    },
    scene,
    () => results++,
);
globalThis.document = { hidden: false };
run.begin(fall);
for (let i = 0; i < 25 && scene.fall.outAt === undefined; i++) {
    now += 50;
    run.present(now);
    assert.ok(run.active && !dialog.open);
}
assert.ok(scene.fall.outAt);
run.present(now + 100);
assert.ok(!dialog.open);
run.present(now + 150);
assert.ok(dialog.open);
close(shown[0], 0.28);
run.present(now + 2160);
assert.equal(sounds, 1);
scene.fall = { clock: 2.4, outAt: now + 2400 };
run.present(now + 2500);
assert.ok(dialog.open);
run.present(now + 2550);
assert.equal(results, 1);
assert.ok(!dialog.open && !run.active);
run.finish();
assert.equal(results, 1);
scene.fall = { clock: 1.5 };
run.begin(fall);
run.cancel();
assert.ok(!run.active && !dialog.open);
assert.equal(results, 1);
// The final pose can remain inside a very tall viewport. Seeing the last
// sample alone must not trigger the replay while a foot is still visible.
scene.fall = { clock: fall.frames.at(-1).clock, remaining: 0.1 };
scene.finishFall = (dt) => {
    scene.fall.remaining -= dt;
    if (scene.fall.remaining <= 0) scene.fall.outAt = now;
};
run.begin(fall);
now += 70;
run.present(now);
assert.ok(!dialog.open && run.active);
now += 70;
run.present(now);
assert.ok(!dialog.open && run.active);
run.present(now + 150);
assert.ok(dialog.open);
run.finish();
assert.equal(results, 2);
delete globalThis.document;
assert.throws(() => new ReplayTimeline({ ...clip, frames: frames.slice(60) }));
assert.throws(() => new ReplayTimeline({ ...clip, frames: frames.filter((f) => f.clock < 0.9 || f.clock > 1.1) }));
assert.throws(() => new ReplayTimeline({ ...clip, hit: NaN }));
console.log('Finish replay: two angles, slow contact, tail, missing frames');
