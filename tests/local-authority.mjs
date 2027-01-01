import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { createSimulationRuntime } from '../src/dojang/runtime.js';
import { DojangFrameCodec } from '../src/dojang/frame-codec.js';
import { LocalDojang } from '../src/dojang/local-dojang.js';

// Real runtime/physics and the GameKit deadline scheduler; the receipt port
// merely records published bytes (no Main RAF, no injected simulation frames).
const frames = [];
const confirmations = [];
const bytes = new Uint8Array(DojangFrameCodec.bytes);
const runtime = createSimulationRuntime({
    publish(write) {
        write(bytes);
        return true;
    },
    emitFrameBoundary() {},
    emit(event) {
        if (event.type === 'local-error') throw event.error;
        if (event.type === 'local-confirmed') confirmations.push(event);
        if (event.type !== 'pose-published') return;
        const pose = DojangFrameCodec.read(bytes);
        assert.equal(pose.sequence, event.sequence);
        frames.push({ ...event.context, ...event.metadata });
    },
});
async function until(predicate, timeout = 2000) {
    const end = performance.now() + timeout;
    do {
        const result = predicate();
        if (result) return result;
        await wait(10);
    } while (performance.now() < end);
    throw new Error('Physical runtime did not publish expected frame');
}
function start(mode, epoch) {
    runtime.command({ type: 'local-start', mode, epoch, revision: epoch, paused: false });
}
function admit(epoch) {
    runtime.command({ type: 'local-admit', epoch, generation: epoch });
}
function show(epoch) {
    runtime.command({
        type: 'local-input',
        epoch,
        revision: epoch,
        command: { lane: 'edge', x: 0, z: 0, show: true, sentAtMs: performance.timeOrigin + performance.now() },
    });
}
try {
    start('preview', 1);
    await until(() => frames.find((f) => f.epoch === 1 && f.poseGeneration === 2), 18000);
    assert.ok(frames.some((f) => f.epoch === 1 && f.poseGeneration === 1));
    assert.ok(
        frames.at(-1).presentationMs >= 8900,
        'real scheduled title scenario loops after its configured duration',
    );
    runtime.command({ type: 'local-close', epoch: 1 });
    const menuEnd = frames.length;
    await wait(100);
    assert.equal(frames.length, menuEnd, 'closed menu has no running authority');
    start('practice', 2);
    const opening = frames.at(-1);
    const openingCount = frames.length;
    runtime.command({ type: 'local-admit', epoch: 2, generation: 1 });
    await wait(250);
    assert.equal(frames.length, openingCount, 'unpresented first pose cannot advance');
    assert.equal(frames.at(-1).clock, opening.clock);
    console.log('Unpresented local initial pose freezes actual clock; stale generation admission ignored.');
    admit(2);
    show(2);
    await until(() => frames.find((f) => f.epoch === 2 && f.demo === '앞차기'));
    admit(2); // duplicate does not create a second clock or reset the demo
    start('practice', 3);
    admit(3);
    const reset = frames.length;
    show(3);
    await until(() => frames.find((f) => f.epoch === 3 && f.demo === '돌려차기'));
    assert.ok(
        frames.slice(reset).every((f) => f.epoch === 3),
        'old authority never publishes after reset',
    );
    start('preview', 4);
    start('practice', 5);
    admit(5);
    show(5);
    await until(() => frames.find((f) => f.epoch === 5 && f.demo === '옆차기'));
    // Generate real old pose and confirmed impact from the actual physics,
    // then deliver the older visual sample after the reliable contact.
    start('practice', 6);
    admit(6);
    const old = frames.find((f) => f.epoch === 6);
    runtime.command({
        type: 'local-input',
        epoch: 6,
        revision: 6,
        command: {
            lane: 'edge',
            x: 0,
            z: 0,
            attack: { kind: 'light', target: { x: 0.328, y: 1.29, z: 0 }, age: 0 },
            sentAtMs: performance.timeOrigin + performance.now(),
        },
    });
    const hit = await until(() => confirmations.find((e) => e.epoch === 6 && e.stable.hits === 1));
    assert.ok(hit.stable.targetPoise.value > 0);
    assert.equal(hit.stable.contactPose.parts.length, 15);
    assert.ok(hit.stable.contactPose.clock > old.clock);
    const visible = [];
    const view = new LocalDojang(
        { send: () => true },
        (frame) => visible.push(frame),
        () => {},
        (error) => {
            throw error;
        },
    );
    view.start('practice', 6);
    const context = { epoch: 6, generation: 1 };
    view.frame(old, context);
    view.event({ ...hit, generation: 1 });
    view.frame(old, context);
    assert.deepEqual(visible.at(-1).targetPoise, hit.stable.targetPoise);
    assert.equal(visible.at(-1).hits, 1);
    view.close();
    console.log('Confirmed physical contact/poise survives delayed older pose delivery.');
    console.log(
        'Actual fixed Worker clock loops title and preserves demonstration cycle across reset/home; one authority only.',
    );
} finally {
    runtime.close();
}
