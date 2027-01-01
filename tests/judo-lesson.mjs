import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { LessonProgress } from '../src/judo/simulation/lesson.js';

function reachAnkle() {
    const lesson = new LessonProgress();
    const snap = { playerGrip: true, opponent: { falls: 1 }, time: 2 };
    lesson.observe(snap, { move: new Vector3(1, 0, 0) });
    assert.equal(lesson.stage, 1);
    lesson.observe(snap, { pull: new Vector3(-1, 0, 0) });
    assert.equal(lesson.stage, 2);
    return lesson;
}

const caught = { time: 3, hooked: true, opponent: { falls: 1 } };
const pull = { ...caught, reaping: true };
const landing = { time: 3.6, opponent: { falls: 2 } };
const lesson = reachAnkle();
lesson.observe({ ...caught, hooked: false, contact: true }, {});
assert.equal(lesson.stage, 2, 'contact without a hook is not enough');
lesson.observe(caught, {});
assert.equal(lesson.stage, 3);
lesson.observe({ ...caught, hooked: false }, {});
assert.equal(lesson.stage, 2, 'a missed hook can be retried');
lesson.observe(pull, {});
assert.equal(lesson.stage, 3, 'do not count an earlier fall');
lesson.observe({ ...caught, time: 3.2, hooked: false }, {});
lesson.observe(landing, {});
assert.equal(lesson.stage, 4, 'the block may release before the landing registers');

for (const cmd of [{ turn: true }, { kick: 'left' }]) {
    const attempt = reachAnkle();
    attempt.observe(pull, {});
    attempt.observe(caught, cmd);
    attempt.observe(landing, {});
    assert.equal(attempt.stage, 2, 'a turn or lift cannot substitute for a low reap');
}
for (const [input, time] of [
    [caught, 3.6],
    [pull, 5],
]) {
    const attempt = reachAnkle();
    attempt.observe(input, {});
    attempt.observe({ ...landing, time }, {});
    assert.equal(attempt.stage, 2, 'an unrelated landing does not finish the lesson');
}
console.log('Judo lesson requires a fresh opponent fall after an push against a blocked step');
