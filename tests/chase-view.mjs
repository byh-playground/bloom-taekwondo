import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { ChaseView } from '../src/dojang/chase-view.js';
import { RACK } from '../src/dojang/board-spec.js';

const TAU = 2 * Math.PI;
const arc = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));
const focus = new Vector3(),
    eye = new Vector3();
for (const [width, height] of [
    [320, 640],
    [390, 844],
    [568, 320],
    [844, 390],
    [1280, 720],
]) {
    globalThis.innerWidth = width;
    globalThis.innerHeight = height;
    const view = new ChaseView();
    let clock = 0,
        prior;
    const frame = (yaw, range, dt) => {
        clock += dt;
        const x = 1.2 + Math.cos(clock) * 0.7,
            z = -0.93 + Math.sin(clock) * 0.5;
        const b = {
            ...RACK,
            x: x + range * Math.cos(yaw),
            z: z - range * Math.sin(yaw),
            yaw: arc(yaw),
            y: 1.29 + 0.35 * Math.sin(clock * 3),
        };
        b.destination = { x: b.x, z: b.z };
        const h = view.frame({ root: [x, 0, z], clock, boards: b }, focus, eye, width / height);
        const bearing = Math.atan2(eye.x, eye.z);
        if (prior !== undefined) assert.ok(Math.abs(arc(bearing - prior)) <= dt * 3.36 + 1e-7, 'no orbit jump');
        prior = bearing;
        const right = new Vector3(eye.z, 0, -eye.x).normalize(),
            up = eye.clone().cross(right).normalize();
        const rel = new Vector3(b.x, b.y, b.z).sub(focus);
        const px = width / 2 + (rel.dot(right) * height) / h,
            py = height / 2 - (rel.dot(up) * height) / h;
        assert.ok(
            px > 20 && px < width - 20 && py > 54 && py < height - 48,
            JSON.stringify({ px, py, width, height, clock }),
        );
        for (const [x, z] of [
            [1, 0],
            [0, -1],
            [0.35, 0.63],
            [-1, 1],
        ]) {
            const move = view.movement({ x, z });
            const world = new Vector3(move.x, 0, move.z);
            assert.ok(Math.abs(world.length() - Math.hypot(x, z)) < 1e-8);
            assert.ok(Math.abs(arc(Math.atan2(-world.dot(up), world.dot(right)) - Math.atan2(z, x))) < 1e-8);
        }
        return new Vector3(-Math.cos(yaw), 0, Math.sin(yaw)).dot(eye.clone().normalize());
    };
    for (let i = 0; i <= 360; i++) frame((i * TAU) / 360, 0.8 + 1.5 * (1 - Math.cos((i * TAU) / 180)), 1 / 60);
    // A rack crossing the athlete can reverse bearing in a single physics tick.
    for (const fps of [30, 60, 120]) {
        const yaw = fps === 60 ? 0 : Math.PI;
        for (let i = 0; i < fps * 1.6; i++) frame(yaw, 1, 1 / fps);
        assert.ok(frame(yaw, 1, 0) > 0.31, 'front face becomes visible again');
    }
    view.reset();
    prior = undefined;
    assert.ok(frame(-1.75, 0.85, 0) > 0.4);
}
console.log('Chase orbit: full circle, abrupt reversals, target framing and camera-relative movement passed.');
