import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { JudoMatch, READY } from '../src/judo/sim.js';
import { startHook, hookCommand } from '../src/judo/foot-aim.js';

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
            if (action === 'sweep' && i === 105) assert.ok(placed - sole.x > 0.2);
        }
        assert.ok(touched, target + ' ankle must be reachable');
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

// Reproduce the browser demonstration against a live AI. Compare with
// the same hold without dragging. No turn, kick or opponent commands.
for (const pull of [false, true]) {
    const m = new JudoMatch();
    for (let i = 0; i < 96; i++) m.step({ move: new Vector3(1.85, 0, 0), aim: {} });
    const hook = startHook(m, 'right');
    let toward,
        origin,
        travel = 0;
    for (let i = 0; i < 240; i++) {
        if (m.hooked) toward ??= m.player.root.clone().sub(m.opponent.root).normalize();
        if (i === 64) {
            assert.ok(m.hooked);
            origin = new Vector3().copy(m.opponent.footPosition('right'));
        }
        const cmd =
            i < 120 ? hookCommand(m, hook, pull && i >= 64 ? toward.clone().multiplyScalar(0.55) : zero) : { aim: {} };
        assert.ok(!cmd.kick);
        const snap = m.step({ ...cmd, turn: false, move: cmd.step ?? zero });
        if (i >= 120) assert.ok(!snap.hooked && !snap.reaping);
        if (snap.reaping)
            travel = Math.max(travel, new Vector3().copy(m.opponent.footPosition('right')).sub(origin).dot(toward));
    }
    console.log('AI ankle reap', { pull, travel, blue: m.opponent.falls, white: m.player.falls });
    assert.equal(m.opponent.falls, Number(pull));
    assert.equal(m.player.falls, 0);
    if (pull) assert.ok(travel > 0.25);
}
