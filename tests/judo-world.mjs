import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { JudoMatch, READY, TUNING } from '../src/judo/simulation/world.js';
import { startHook, hookCommand } from '../src/judo/simulation/foot-aim.js';

await READY;
const encode = (value) => JSON.stringify(value, (_, v) => (v instanceof Vector3 ? { $v: v.toArray() } : v));
const decode = (bytes) => JSON.parse(bytes, (_, v) => (v?.$v ? new Vector3().fromArray(v.$v) : v));
const idle = { move: new Vector3(), aim: {} };

for (const index of [0, 1]) {
    for (const action of ['inside', 'outside', 'shoulder']) {
        const match = new JudoMatch({ opponentMode: 'idle' });
        const seat = match.seat(index);
        const step = (cmd) => (index ? match.step(idle, cmd) : match.step(cmd, idle));
        const direction = index ? -1 : 1;
        for (let t = 0; t < 84; t++) step({ move: new Vector3(direction * TUNING.walkSpeed, 0, 0), aim: {} });
        assert.ok(seat.gripped);
        let hook = action === 'shoulder' ? null : startHook(seat, 'right', action === 'inside');
        function exercise(start, end) {
            for (let t = start; t < end; t++) {
                if (t >= 138) step(idle);
                else if (!hook) step({ ...idle, turn: true, pull: t >= 66 ? new Vector3(-direction, 0, 0) : null });
                else {
                    const cmd = hookCommand(seat, hook, idle.move);
                    const drive = t >= 60 ? seat.blockDirection?.multiplyScalar(TUNING.walkSpeed) : null;
                    if (cmd.reap) cmd.reap.drive = drive;
                    step({ ...cmd, move: drive ?? cmd.step ?? idle.move });
                }
            }
        }
        exercise(0, 54);
        assert.ok(hook ? seat.hooked : seat.shoulderReady);
        const other = match.seat(index ^ 1);
        assert.ok(!other.hooked && !other.shoulderReady);
        const checkpoint = () => ({ physics: match.world.takeSnapshot(), data: encode([match.capture(), hook]) });
        const rewind = ({ physics, data }) => {
            const [state, savedHook] = decode(data);
            match.restore(physics, state);
            hook = savedHook;
        };
        const entry = checkpoint();
        exercise(54, 72);
        assert.ok(hook ? seat.reaping : seat.throwing);
        const applied = checkpoint();
        exercise(72, 240);
        const settled = checkpoint();
        rewind(entry);
        exercise(54, 72);
        assert.deepEqual(checkpoint(), applied);
        rewind(applied);
        exercise(72, 240);
        assert.deepEqual(checkpoint(), settled);
        match.reset();
        assert.equal(seat.time, 0);
        assert.equal(seat.player, index ? match.opponent : match.player);
        assert.ok(!seat.hooked && !seat.gripped && !seat.throwing);
        match.world.free();
    }
}
console.log('Judo: both seats rewind through a live jacket grip, inner and outer blocks and shoulder throw');
