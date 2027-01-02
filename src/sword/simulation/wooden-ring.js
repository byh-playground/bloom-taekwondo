import { RingMatch } from '../../dojang/ring-match.js';

// Same physical mat and loss rule as Taekwondo. A wooden blade transfers
// momentum through the contacted body, without gaining severing powers.
export class WoodenRing extends RingMatch {
    finishAt = null;
    strike(blade, hit, kind) {
        const speed = hit.speed * hit.incidence;
        if (speed < 2 || hit.depth < hit.radius * 0.12 || (hit.runup !== undefined && hit.runup < 0.6)) return false;
        // Calibrated on the physical 42 kg rig: a full heavy contact can
        // deliver about 125 Ns before balance/friction, regardless of position.
        const weight = Math.min(1, (speed - 2) / 9);
        const impulse = this.transfer({ kind, speed, push: weight }) * 22;
        blade.foe.bodies[hit.part].applyImpulseAtPoint(hit.drive.clone().multiplyScalar(impulse), hit.pos, true);
        return impulse;
    }
    settle(actors, time) {
        this.resolve(
            ...actors.map((actor) => ({ root: actor.root, hipHeight: actor.hipHeight() })),
            time,
            false,
            false,
        );
        if (this.loss && this.finishAt === null) this.finishAt = time + 0.36;
    }
    finished(time) {
        return this.finishAt !== null && time >= this.finishAt;
    }
    capture() {
        return { ...super.capture(), finishAt: this.finishAt };
    }
    load(state) {
        super.load(state);
        this.finishAt = state.finishAt;
    }
    frame(actors, seat) {
        const info = this.snapshot(actors[seat].root, actors[1 - seat].root);
        if (seat && info.loss && info.loss !== 'both') info.loss = info.loss === 'player' ? 'opponent' : 'player';
        return info;
    }
}
