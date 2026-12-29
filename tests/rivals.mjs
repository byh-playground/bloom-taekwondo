import assert from 'node:assert/strict';
import { READY } from '../src/rig.js';
import { Dojang } from '../src/dojang/simulation.js';

await READY;

const step = 1 / 60;
for (const tourStage of [0, 1, 2, 3]) {
    // Observe the first two attempts without interfering with the rival.
    const rival = new Dojang({ mode: 'match', tourStage });
    try {
        const kicks = [];
        let maxRange = 0;
        for (let i = 0; i < 6 / step && kicks.length < 2; i++) {
            const f = rival.advance({ dt: step, x: 0, z: 0 });
            maxRange = Math.max(maxRange, Math.hypot(f.root[0] - f.opponent.root[0], f.root[2] - f.opponent.root[2]));
            if (f.opponent.last && f.opponent.last.id !== kicks.at(-1)?.id)
                kicks.push({ id: f.opponent.last.id, kind: f.opponent.last.kind, time: f.clock });
        }
        const expected = [
            ['light', 'light'],
            ['light', 'light'],
            ['heavy', 'heavy'],
            ['light', 'heavy'],
        ];
        assert.deepEqual(
            kicks.map((k) => k.kind),
            expected[tourStage],
        );
        if (tourStage === 0) assert(kicks[1].time - kicks[0].time > 1.8);
        if (tourStage === 1) assert(kicks[1].time - kicks[0].time < 1);
        if (tourStage === 2) assert(maxRange > 1.5, 'heavy rival should back off before advancing');
        assert(rival.snapshot().match.playerHealth < 200);
    } finally {
        rival.free();
    }

    // Reserve enough for a light follow-up instead of forcing heavy attacks on empty.
    // All four are beatable by the same regular player controls, with no damage overrides.
    const duel = new Dojang({ mode: 'match', tourStage });
    try {
        let f = duel.advance({ dt: step, x: 0, z: 0 }),
            next = 0;
        assert.equal(f.match.maxHealth, 200);
        assert.equal(f.match.playerHealth, 200);
        assert.equal(f.match.opponentHealth, 200);
        assert.equal(f.match.duration, 60);
        for (let tick = 1; tick < (f.match.duration + 2) / step && f.match.phase !== 'result'; tick++) {
            const dx = f.opponent.root[0] - f.root[0],
                dz = f.opponent.root[2] - f.root[2];
            const distance = Math.hypot(dx, dz),
                x = dx / Math.max(distance, 0.001),
                z = dz / Math.max(distance, 0.001);
            const ready = !f.phase && !f.recovery && !f.opponent.recovery;
            const speed = !ready ? 0 : distance > 1.1 ? 0.65 : distance < 0.9 ? -0.5 : 0;
            const aim = ready && distance <= 1.15 && distance >= 0.8 && tick >= next;
            if (aim) next = tick + 50;
            const chest = f.opponent.parts[1][0];
            f = duel.advance({
                dt: step,
                x: x * speed,
                z: z * speed,
                attack: aim
                    ? {
                          kind: f.stamina >= 40 ? 'heavy' : 'light',
                          target: { x: chest.x - 0.14 * x, y: chest.y, z: chest.z - 0.14 * z },
                      }
                    : null,
            });
        }
        assert.equal(f.match.phase, 'result');
        assert.equal(f.match.winner, 'player');
        if (f.match.reason === 'time') {
            assert.equal(f.match.remaining, 0);
            assert.ok(f.match.playerHealth > f.match.opponentHealth && f.match.opponentHealth > 0);
        } else {
            assert.equal(f.match.reason, 'ko');
            assert.equal(f.match.opponentHealth, 0);
        }
        console.log('Tour win', tourStage + 1, f.match.reason, f.match.playerHealth, f.match.opponentHealth);
    } finally {
        duel.free();
    }
}
