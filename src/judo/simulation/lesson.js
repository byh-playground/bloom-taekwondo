// A blocked leg can slip free before the mat registers the landing.
const landingWindow = 1.5;

export class LessonProgress {
    stage = 0;
    walked = false;
    pending = null;

    observe(snap, cmd) {
        if (this.stage === null || this.stage === 4) return;
        if (this.stage === 0) {
            this.walked ||= cmd.move.lengthSq() > 0.01 && !cmd.hook;
            if (this.walked && snap.playerGrip) this.stage = 1;
            return;
        }
        if (this.stage === 1) {
            if (snap.playerGrip && cmd.pull?.length() > 0.45) this.stage = 2;
            return;
        }
        if (cmd.turn || cmd.kick) {
            this.pending = null;
            this.stage = 2;
            return;
        }
        if (this.pending && snap.time > this.pending.until) this.pending = null;
        if (this.pending && snap.opponent.falls > this.pending.falls) {
            this.stage = 4;
            this.pending = null;
            return;
        }
        if (snap.hooked && snap.reaping) {
            this.pending = { falls: snap.opponent.falls, until: snap.time + landingWindow };
        }
        this.stage = snap.hooked || this.pending ? 3 : 2;
    }
}
