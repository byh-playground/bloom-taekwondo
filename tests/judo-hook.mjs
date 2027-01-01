import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { JudoMatch, READY } from '../src/judo/simulation/world.js';
import { startHook, hookCommand } from '../src/judo/simulation/foot-aim.js';

await READY;
const zero = new Vector3();

// Step into a passive partner, wait, then reach for either ankle. Only our
// own controls change. Test the physical soles as well as the returned aim.
for (const target of ['left', 'right']) {
    for (const action of ['sweep', 'lift', 'turn']) {
        const match = new JudoMatch({ opponentMode: 'idle' });
        for (let i = 0; i < 240; i++) match.step({ move: i < 84 ? new Vector3(1.85, 0, 0) : zero, aim: {} });
        assert.ok(match.gripped);
        const hook = startHook(match, target);
        hook.pivot = action === 'turn';
        let touched = false;
        let kicks = 0;
        let peak = 0;
        let placed;
        const drag = action === 'sweep' ? new Vector3(-0.55, 0, 0) : new Vector3(0, 0.68, 0);
        for (let i = 0; i < 180; i++) {
            const cmd = hookCommand(match, hook, i < 60 ? zero : drag);
            if (i < 60 && cmd.contact) {
                const foot = match.player.bodies[hook.side === 'left' ? 8 : 5].collider(0);
                const ankle = target === 'left' ? 7 : 4;
                assert.ok(
                    [ankle, ankle + 1].some((index) =>
                        foot.contactCollider(match.opponent.bodies[index].collider(0), 0.005),
                    ),
                );
                touched = true;
            }
            if (cmd.kick) kicks++;
            match.step({ ...cmd, move: cmd.step ?? zero, turn: action === 'turn' && i > 30 });
            const sole = match.player.footPosition(hook.side);
            if (i === 59) placed = sole.x;
            if (i >= 60 && (action !== 'sweep' || i <= 85)) peak = Math.max(peak, sole.y);
            if (action === 'sweep' && i === 105 && target === 'right') assert.ok(placed - sole.x > 0.2);
        }
        if (target === 'left') assert.ok(touched, 'near ankle contact');
        assert.equal(kicks, action === 'sweep' ? 0 : 1);
        assert.ok(action === 'sweep' ? peak < 0.22 : peak > 0.5);
    }
}

// A distant selection cannot pull the opponent's leg or start walking.
const match = new JudoMatch({ opponentMode: 'idle' });
const hook = startHook(match, 'left');
for (let i = 0; i < 100; i++) {
    const cmd = hookCommand(match, hook, zero);
    assert.equal(cmd.contact, false);
    assert.equal(cmd.step, undefined);
    match.step({ ...cmd, move: zero });
}
assert.ok(match.opponent.root.x > 0.75);
console.log('Selected-ankle contact, low sweep, single lift, pivot and distant miss ok');

// Human controls only. Replay the outside and inside approaches against
// the same live AI, including the counterexamples without a body push.
for (const inside of [false, true]) {
    for (const action of ['hold', 'drag', 'reverse', 'push']) {
        const m = new JudoMatch();
        for (let tick = 0; tick < (inside ? 68 : 80); tick++) m.step({ move: new Vector3(1.85, 0, 0), aim: {} });
        const hook = startHook(m, 'right', inside);
        const forward = new Vector3(1, 0, inside ? 0 : -1).normalize().multiplyScalar(1.85);
        let worked = false;
        for (let tick = 0; tick < 228; tick++) {
            if (tick === 56) {
                assert.ok(m.hooked);
                assert.ok(m.blockDirection.dot(forward.clone().normalize()) > 0.9);
                assert.equal(m.opponent.falls, 0);
            }
            const go = tick >= 56 && tick < 128;
            const drive =
                go && action === 'push' ? forward : go && action === 'reverse' ? forward.clone().negate() : zero;
            const drag = go && action === 'drag' ? hook.forward.clone().multiplyScalar(-0.55) : zero;
            const cmd = tick < 132 ? hookCommand(m, hook, drag) : { aim: {} };
            if (cmd.reap) cmd.reap.drive = drive;
            const snap = m.step({ ...cmd, move: drive.lengthSq() ? drive : (cmd.step ?? zero), turn: false });
            assert.ok(!cmd.kick);
            if (tick >= 132) assert.ok(!snap.hooked);
            worked ||= snap.reaping;
        }
        console.log(inside ? 'inside' : 'outside', action, worked, m.player.falls, m.opponent.falls);
        assert.equal(worked, action === 'push');
        assert.equal(m.opponent.falls, Number(worked));
        assert.equal(m.player.falls, 0);
    }
}
