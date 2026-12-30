import assert from 'node:assert/strict';
import { BoardArcade, ROUND_SECONDS, GATES } from '../src/dojang/board-arcade.js';
import { HZ, READY } from '../src/rig.js';
import { Dojang } from '../src/dojang/simulation.js';

const duration = HZ * ROUND_SECONDS;
const game = new BoardArcade(HZ);
const hit = (id, score) => game.step({ id, score });
hit(1, 1);
hit(1, 2);
hit(1, 2);
hit(1, 3);
hit(2, 2);
assert.equal(game.score, 5);
for (let i = 5; i < duration - 1; i++) game.step(null);
assert.equal(game.stage, 1);
hit(3, 3);
assert.deepEqual(game.snapshot(), { stage: 2, score: 8, remaining: ROUND_SECONDS, target: GATES[1], ended: false });
hit(3, 3);
hit(4, 3);
hit(5, 3);
hit(6, 1);
assert.equal(game.score, 15);
assert.equal(game.stage, 3);
for (let i = 7; i <= 10; i++) hit(i, 3);
assert.equal(game.stage, 4);
assert.equal(game.snapshot().target, null);
for (let i = 0; i < duration - 1; i++) game.step(null);
hit(11, 2);
assert.equal(game.score, 29);
assert.equal(game.ended, true);
hit(11, 3);
assert.equal(game.score, 29);
await READY;
const idle = new Dojang({ mode: 'moving' });
try {
    const step = () => idle.advance({ x: 0, z: 0, dt: 1 / HZ });
    for (let i = 0; i < duration - 1; i++) step();
    assert.equal(idle.snapshot().boards.arcade.ended, false);
    const end = step();
    assert.deepEqual(end.boards.arcade, { stage: 1, score: 0, remaining: 0, target: GATES[0], ended: true });
    assert.deepEqual(step().boards, end.boards);
} finally {
    idle.free();
}
console.log('Arcade gates, duplicate contact, overshoot, buzzer and frozen results passed.');
