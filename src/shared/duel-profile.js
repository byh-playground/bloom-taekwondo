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
