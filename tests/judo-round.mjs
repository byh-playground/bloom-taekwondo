import assert from 'node:assert/strict';
import { READY, HZ } from '../src/judo/simulation/world.js';
import { JudoRound } from '../src/judo/simulation/round.js';
await READY;
const walk = { x: 1 },
    turn = { turn: true };
function advance(r, n, input = {}, other = {}) {
    for (let i = 0; i < n; i++) r.step([input, other]);
}
const game = new JudoRound('ai');
advance(game, 100, walk);
const start = game.frame().player.root.x;
advance(game, 64, turn);
assert.ok(game.frame().shoulderReady);
const length = Math.hypot(4.65, 0.95);
let peak = 0,
    crossed = false;
for (let i = 0; i < 68; i++) {
    game.step([{ ...turn, px: -4.65 / length, pz: 0.95 / length }]);
    const a = game.game.player,
        b = game.game.opponent;
    assert.ok(!game.game.hooked && !a.kicking);
    peak = Math.max(peak, Math.min(b.footPosition('left').y, b.footPosition('right').y));
    crossed ||= b.hipHeight() > a.hipHeight() + 0.14 && b.root.distanceTo(a.root) < 0.46;
}
advance(game, 4, turn);
advance(game, 92);
const finish = game.frame();
assert.ok(crossed && peak > 0.35);
assert.deepEqual(finish.score, [1, 0]);
assert.ok(finish.opponent.root.x < Math.min(start, finish.player.root.x) - 0.3);
console.log('Shoulder throw', peak, finish.opponent.root.x);
game.close();

// The first ippon ends the round without waiting for a second landing or the timer.
const r = new JudoRound('ai');
advance(r, 104, walk);
advance(r, 26, { ...turn, ...walk, leg: 2 });
advance(r, 5, { ...turn, leg: 2 });
advance(r, 24, { ...turn, leg: 2, dy: 0.55 });
advance(r, 6, { leg: 2, dy: 0.55 });
advance(r, 200);
const final = r.frame();
console.log('AI ippon', final.time, final.result, final.score);
assert.ok(final.ended && final.ippons === 1 && final.result === 'win');
advance(r, 100, walk);
assert.equal(r.frame().tick, final.tick);
assert.equal(r.frame(1).result, 'loss');
r.close();

const idle = new JudoRound('online');
advance(idle, 60 * HZ - 1);
assert.equal(idle.frame().seconds, 1);
idle.step();
assert.equal(idle.frame().result, 'draw');
assert.equal(idle.frame().seconds, 0);
idle.close();

const lesson = new JudoRound('lesson');
advance(lesson, 40);
advance(lesson, 84, walk);
advance(lesson, 68);
assert.equal(lesson.frame().stage, 1);
advance(lesson, 28, { px: -4.65 / length, pz: 0.95 / length });
advance(lesson, 60);
assert.equal(lesson.frame().stage, 2);
advance(lesson, 72, { leg: 4 });
assert.equal(lesson.frame().stage, 3);
advance(lesson, 72, { leg: 4, ...walk });
advance(lesson, 4, { leg: 4 });
advance(lesson, 150);
assert.equal(lesson.frame().stage, 4);
assert.equal(lesson.frame().ended, false);
lesson.close();
console.log('Match time, result freeze, lesson and guest perspective passed');
