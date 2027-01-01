import assert from 'node:assert/strict';
import { DuelPerspective } from '../src/dojang/duel-perspective.js';
import { ReplayHistory } from '../src/dojang/replay-history.js';
import { DojangFrameCodec } from '../src/dojang/frame-codec.js';

const impact = { x: 1.7, y: 1.8, z: 0.3 };
const ko = { winner: 'player', reason: 'ko' };
const ring = { winner: 'player', reason: 'ring' };

function athlete(x, hit, recovery = '') {
    const p = { x, y: 1, z: 0 };
    return {
        root: [x, 0, 0],
        parts: Array.from({ length: DojangFrameCodec.parts }, () => [p, { x: 0, y: 0, z: 0, w: 1 }]),
        bag: p,
        recovery,
        last: hit
            ? {
                  id: 3,
                  side: -1,
                  kind: 'heavy',
                  head: true,
                  hit: true,
                  impact: { ...impact },
                  incoming: { x: 1, y: 0, z: 0 },
              }
            : null,
        hits: hit ? 1 : 0,
    };
}

function record({
    drop = 0,
    begin = -36,
    end = drop + 90,
    path,
    recovery,
    contact = true,
    history = new ReplayHistory(),
} = {}) {
    for (let i = begin; i <= end; i++) {
        const struck = contact && i >= 0;
        const f = {
            ...athlete(1, contact && i === 0),
            clock: 10 + i / 60,
            opponent: athlete(path?.(i) ?? 2 + Math.max(0, i) * 0.035, i === 0, recovery?.(i)),
            match: {
                phase: i < drop ? 'fighting' : i < drop + 90 ? 'ending' : 'result',
                playerHealth: i < 0 ? 200 : 179,
                opponentHealth: struck ? (drop ? 120 : 0) : 160,
                ring: drop ? { radius: 2.55 } : undefined,
            },
        };
        history.capture(f);
        // Neither a reused rig nor the next attack can alter a previous contact.
        f.parts[0][0].x = 99;
        if (f.last) f.last.impact.y = 99;
    }
    return history;
}

const history = record({ begin: -600 });
const clip = history.clip(ko);
assert.equal(clip.hit, 10);
assert.equal(clip.finish, 10);
assert.equal(clip.attacker, 'player', 'simultaneous nonlethal counter is not the decider');
assert.deepEqual(clip.impact, impact);
assert.equal(clip.frames[0].parts[0][0].x, 1);
assert.ok(clip.frames.some((f) => f.clock === clip.hit && f.match.opponentHealth === 0));
const guest = DuelPerspective.confirmed({ match: { ...ko, replay: clip }, opponent: {} }, true).match.replay;
assert.equal(guest.attacker, 'opponent');
const guestStrike = guest.frames.find((f) => f.clock === guest.hit).opponent.last;
assert.equal(guestStrike.head, true);
assert.equal(guestStrike.side, -1);
assert.equal(guestStrike.incoming.x, -1);
assert.deepEqual(guestStrike.impact, guest.impact);
assert.deepEqual(guest.impact, { x: -impact.x, y: impact.y, z: -impact.z });
assert.equal(guest.frames[0].opponent.root[0], -1);
assert.equal(guest.frames[0].redSeat, true);
assert.equal(guest.frames[0].clock, clip.frames[0].clock);
for (const match of [
    { ...ko, reason: 'time' },
    { ...ko, winner: 'draw' },
    { ...ko, reason: 'ring-ko' },
])
    assert.equal(history.clip(match), null);
for (const test of [{ begin: -5 }, { end: 4 }, { contact: false }]) assert.equal(record(test).clip(ko), null);
history.rewind(9.98);
record({ begin: -1, history, contact: false });
assert.equal(history.clip(ko), null, 'a predicted hit was removed by rollback');

const slide = record({
    drop: 48,
    recovery: (i) => (i >= 0 ? 'fall' : ''),
    path: (i) => 2.01 + Math.max(0, i) * 0.014,
}).clip(ring);
assert.equal(slide.hit, 10);
assert.equal(slide.finish, 10.8);
assert.equal(slide.ring, true);
assert.ok(slide.frames.at(-1).clock >= slide.finish + 1.45, 'keep the full recorded drop after the verdict');
assert.ok(record({ drop: 1, path: (i) => (i > 0 ? 2.56 : 2.54) }).clip(ring), 'instant crossing');
assert.equal(record({ drop: 48, contact: false }).clip(ring), null, 'unassisted exit');
assert.equal(
    record({ drop: 48, path: (i) => 2.1 + Math.max(0, i - 25) * 0.035 }).clip(ring),
    null,
    'settled before walking out',
);
assert.equal(
    record({ drop: 48, recovery: (i) => (i >= 0 && i < 9 ? 'fall' : '') }).clip(ring),
    null,
    'recovered before exit',
);
assert.equal(
    record({ drop: 48, path: (i) => (i === 27 ? 2.52 : 2 + Math.max(0, i) * 0.035) }).clip(ring),
    null,
    'landed back on the platform',
);
assert.equal(record({ drop: 125 }).clip(ring), null, 'stale contact');
const once = record();
assert.ok(once.take(ko));
assert.equal(once.take(ko), null, 'release pose storage after result confirmation');
const event = { stable: { match: { ...ko, replay: clip } } };
assert.deepEqual(DojangFrameCodec.scoreOnly(event).stable.match, ko);
assert.equal(event.stable.match.replay, clip);
console.log('Finish replay selection, pose ownership, rewind and guest perspective passed');
