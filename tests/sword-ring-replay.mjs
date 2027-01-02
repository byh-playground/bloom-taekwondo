import assert from 'node:assert/strict';
import { Vector3 as V } from 'three';
import { SwordLab, READY, HZ } from '../src/sword/simulation/world.js';
import { Replay } from '../src/sword/view/replay.js';

await READY;
const zero = new V(),
    forward = new V(0, 0, -1);
const duel = new SwordLab({ ring: true, dual: true });
const histories = [new Replay(), new Replay(), new Replay(), new Replay()];
function step(a = zero, b = zero) {
    duel.step(a, b);
    for (const [i, replay] of histories.entries()) {
        const interval = i < 2 ? 2 : 6;
        if (duel.elapsed % interval !== 0 && !duel.ended) continue;
        const frame = duel.snapshot(i % 2);
        frame.tick = duel.elapsed / 2;
        frame.ended = !!duel.ended;
        frame.injuries = [null, null];
        replay.record(frame);
    }
}
for (let attempt = 0; attempt < 2; attempt++) {
    for (let n = 0; n < HZ * 3 && duel.actors[0].root.distanceTo(duel.actors[1].root) > 1.36; n++)
        step(forward, attempt === 0 ? forward : zero);
    for (let n = 0; n < 20; n++) step();
    duel.input('hover', { x: 0, y: -1.1, rayX: 0.61, rayY: 0.5 });
    duel.input('heavy');
    for (let n = 0; n < 4 * HZ && !duel.ended; n++) step();
}
assert.equal(duel.ring.loss, 'opponent');
assert.ok(duel.ended);
for (const [i, replay] of histories.entries()) {
    assert.ok(replay.prepareRing(), 'earned ring-out clip ' + i);
    const clip = replay.timeline.clip;
    assert.equal(clip.attacker, i % 2 ? 'opponent' : 'player');
    assert.ok(clip.end - clip.finish >= 1.4);
    const before = clip.frames[0].snapshot;
    const first = replay.timeline.poseAt(clip.start);
    assert.ok(first.parts[0][0].y > 0);
    replay.play(0);
    const cuts = new Set();
    let elapsed = 0,
        frame;
    while (elapsed < (replay.timeline.duration + 0.1) * 1000) {
        frame = replay.sample(elapsed);
        const focus = new V(),
            offset = new V();
        const height = replay.camera.frame(frame.tick / 60, replay.cut, 16 / 9, focus, offset);
        assert.ok(Number.isFinite(height) && height > 0);
        assert.ok(frame.hand.distanceTo(frame.tip) > 0.95);
        cuts.add(replay.cut);
        elapsed += 16.67;
    }
    assert.deepEqual([...cuts], [0, 1]);
    assert.ok(frame.ended);
    assert.ok(frame.players[i % 2 ? 0 : 1][0][0].y < -5, 'complete actual fall retained');
    assert.equal(before.ring.radius, 2.05);
}
duel.world.free();
console.log(
    'Normal-spawn two-contact ring-out, seat-relative 60/20Hz two-shot replay, both camera cuts and full fall passed',
);
