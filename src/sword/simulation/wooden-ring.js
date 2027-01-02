import { RingMatch } from '../../dojang/ring-match.js';

// Same physical mat and loss rule as Taekwondo. A wooden blade transfers
// momentum through the contacted body, without gaining severing powers.
export class WoodenRing extends RingMatch {
    static radius = 2.05;
    get radius() {
        return WoodenRing.radius;
    }
    finishAt = null;
    strike(blade, hit, kind) {
        const speed = hit.speed * hit.incidence;
        if (speed < 2 || hit.depth < hit.radius * 0.12 || (hit.runup !== undefined && hit.runup < 0.6)) return false;
        // Use Taekwondo's measured closing-speed-to-transfer-velocity rule.
        const weight = Math.min(1, (speed - 2) / 9);
        // Sword strikes use a shorter lever than a full-body kick: preserve
        // most of the measured transfer without making every clean central
        // hit a ring-out. The same value governs the release of traction.
        const transferSpeed = this.transfer({ kind, speed, push: weight }) * 0.84;
        // Wood pushes into the actual contacted surface, not along the
        // cutting edge. Blend travel for friction; keep the observed
        // surface normal dominant, exactly like the physical kick contact.
        const drive = hit.contactNormal?.clone().lerp(hit.drive, 0.22).normalize() ?? hit.drive.clone();
        const horizontal = Math.hypot(drive.x, drive.z);
        // Avoid launching a planted fighter straight upward. A nearly
        // vertical surface contact should not turn into an invented horizontal push.
        drive.y = Math.max(-horizontal * 0.25, Math.min(horizontal * 0.12, drive.y));
        if (drive.lengthSq() < 1e-8) return false;
        drive.normalize();
        return blade.foe.receiveRingImpact({ ...hit, drive }, transferSpeed * Math.min(1, horizontal / 0.45));
    }
    settle(actors, time) {
        this.resolve(
            ...actors.map((actor) => ({ root: actor.root, hipHeight: actor.hipHeight() })),
            time,
            false,
            false,
        );
        if (this.loss && this.finishAt === null) this.finishAt = time + RingMatch.finishSeconds;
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
