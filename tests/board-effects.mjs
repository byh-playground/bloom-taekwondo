import assert from 'node:assert/strict';
import { BoardCues, BoardEffects, fractureTime } from '../src/dojang/board-effects.js';
import { MatchFeel } from '../src/dojang/match-feel.js';
import { DojangFoley } from '../src/dojang/foley.js';

const calls = [];
const sound = {
    play(id) {
        assert.ok(DojangFoley.config.sounds[id], id);
        calls.push(id);
    },
    stop() {
        calls.length = 0;
    },
};
const strike = (id, score, total, time, record = false) => ({
    id,
    score,
    total,
    time,
    point: { x: 0.33, y: 1.28, z: 0 },
    finished: true,
    record,
    marks: Array.from({ length: score }, (_, i) => ({ x: 0.33 + i * 0.036, y: 1.28, z: 0, time: time + i / 120 })),
});

// A contact can be delivered first on the reliable lane and again as a pose.
const cues = new BoardCues();
const empty = strike(1, 0, 7, 0);
assert.equal(cues.contact(null, sound, 0), false);
assert.equal(cues.contact(empty, sound, 0), true);
cues.advance(0, sound);
assert.deepEqual(calls.splice(0), ['woodFlex']);
const stack = strike(2, 3, 3, 1, true);
const first = { ...stack, score: 1, finished: false, marks: stack.marks.slice(0, 1) };
cues.contact(first, sound, 0);
cues.contact(stack, sound, 0);
cues.contact(first, sound, 0);
cues.advance(1, sound);
assert.deepEqual(calls.splice(0), ['woodFlex', 'woodCrack']);
assert.equal(fractureTime(stack, 1), 1.019);
cues.advance(1.018, sound);
assert.equal(calls.length, 0);
assert.equal(cues.advance(1.04, sound), true);
assert.deepEqual(calls.splice(0), ['woodDouble', 'woodClear']);
cues.contact(stack, sound, 0);
cues.contact(empty, sound, 0);
cues.advance(1.1, sound);
assert.equal(calls.length, 0);
assert.ok(BoardEffects.active(stack, 1.17, false));
assert.equal(BoardEffects.active(stack, 1.22, true), false);
assert.equal(BoardEffects.active(stack, 1.59, false), false);

const scene = {
    width: 640,
    worldToScreenInto(x, y, z, out) {
        out.x = 300 + x * 100;
        out.y = 280 - y * 100;
        return out;
    },
    resetImpact() {},
    paint() {},
};
const feel = new MatchFeel(scene, { getContext: () => ({}) }, sound, { matches: true });
const record = strike(3, 3, 7, 2, true);
const frame = {
    clock: 2.1,
    hits: 1,
    last: { id: 3, hit: true, impact: record.point, kind: 'heavy' },
    boards: { last: record },
};
feel.confirmed(frame, frame.clock, false);
feel.confirmed(frame, frame.clock, false);
assert.deepEqual(calls.splice(0), ['woodFlex'], 'No sandbag or duel impact for board contacts');

cues.reset();
cues.contact(record, sound, 0);
cues.advance(2.1, sound);
assert.deepEqual(calls.splice(0), ['woodFlex', 'woodCascade', 'woodRecord']);
cues.contact(strike(4, 1, 7, 3), sound, 0);
cues.advance(3, sound);
assert.deepEqual(calls.splice(0), ['woodFlex', 'woodCrack', 'woodChips']);
cues.contact(strike(5, 3, 7, 4), sound, 0);
cues.reset();
cues.advance(4.1, sound);
assert.deepEqual(calls, ['woodFlex'], 'Leaving the room drops all pending fractures');
console.log('Board audio: individual cracks, grouped late contacts, no double cue, record and reset passed.');
