import { ResponseClock } from '../../sdk/simloop.js';
import { profiles } from '../../sdk/rollback.js';
export const duelProfile = Object.freeze({
    ...profiles.action,
    tickRate: 20,
    baseInputDelayTicks: 0,
    minInputDelayTicks: 0,
    maxInputDelayTicks: 0,
    adaptiveInputDelay: false,
    pacingPolicy: 'none',
    rollbackWindowTicks: 16,
    stateHistorySize: 32,
    confirmedSnapshotIntervalTicks: 1,
    checksumInterval: 20,
});

// Spend up to 30ms of the next interval on an edge. The deadline advances
// on the original 20Hz grid, even under repeated clicks.
export class DuelClock extends ResponseClock {
    pending = false;
    constructor() {
        super(duelProfile.tickRate, 30);
    }
    update(now, step) {
        const result = this.advance(now, this.pending, step);
        if (result?.status === 'advanced') this.pending = false;
    }
}
