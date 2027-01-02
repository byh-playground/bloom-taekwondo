import { JudoHall } from './judo-hall.js';
import * as THREE from 'three';
import { Judoka } from './judoka.js';
import { MatEffects } from './mat-effects.js';
export function createHall(canvas) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a2436);
    scene.fog = new THREE.Fog(0x5d4754, 10, 23);
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 60);

    scene.add(new THREE.HemisphereLight(0xe6ecff, 0x745039, 1.18));
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    sun.position.set(3.5, 6, 4);
    sun.castShadow = true;
    sun.shadow.normalBias = 0.014;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -5;
    sun.shadow.camera.right = 5;
    sun.shadow.camera.top = 5;
    sun.shadow.camera.bottom = -5;
    scene.add(sun);
    const rim = new THREE.DirectionalLight(0xffc581, 1.15);
    rim.position.set(-4, 3, -5);
    scene.add(rim);

    scene.add(new JudoHall());

    const playerView = new Judoka(scene, false);
    const opponentView = new Judoka(scene, true);
    const matEffects = new MatEffects(scene);

    // Grip lines show where the hands hold, only while the grip is engaged.
    const gripLines = [];
    const gripTaut = new THREE.Color(0xff5736);
    for (let i = 0; i < 4; i++) {
        const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
        const line = new THREE.Line(
            geo,
            new THREE.LineBasicMaterial({ color: 0xffd97a, transparent: true, opacity: 0.85 }),
        );
        line.frustumCulled = false;
        scene.add(line);
        gripLines.push(line);
    }

    function resize() {
        const w = innerWidth;
        const h = innerHeight;
        renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
    }
    addEventListener('resize', resize);
    resize();

    const focus = new THREE.Vector3();
    function render(pose, demo, rebound, freeze) {
        gripLines.forEach((line, i) => {
            line.visible = !!pose.segments[i] && !freeze;
            if (line.visible) {
                line.geometry.setFromPoints(pose.segments[i]);
                line.material.color.setHex(0xffd97a).lerp(gripTaut, Math.min(1, pose.tensions[i] / pose.gripStrength));
            }
        });

        const mid = new THREE.Vector3(
            (pose.player.root.x + pose.opponent.root.x) / 2,
            0.85,
            (pose.player.root.z + pose.opponent.root.z) / 2,
        );
        focus.lerp(mid, demo ? 0.2 : 0.06);
        const aspect = innerWidth / innerHeight;
        const distance = aspect < 1 ? 3.25 / Math.max(0.36, aspect) : 4.65;
        camera.position.set(focus.x + 0.95, aspect < 1 ? 4.6 : 3.15, focus.z + distance);
        camera.lookAt(focus.x, 0.75 - rebound, focus.z);
        if (demo) {
            const wide = aspect >= 1.2;
            camera.position.set(focus.x + 1.05, 2.15, focus.z + (wide ? 3.9 : Math.max(4, 3.2 / aspect)));
            camera.lookAt(focus.x, 0.82, focus.z);
            camera.setViewOffset(
                innerWidth,
                innerHeight,
                wide ? -innerWidth * 0.19 : -innerWidth * 0.015,
                wide ? 0 : innerHeight * 0.08,
                innerWidth,
                innerHeight,
            );
        } else if (camera.view?.enabled) camera.clearViewOffset();

        playerView.paint(camera, pose.time, pose.player, pose.opponent, pose.opponentIppons > 0);
        opponentView.paint(camera, pose.time, pose.opponent, pose.player, pose.ippons > 0);
        matEffects.update(pose, performance.now());
        renderer.render(scene, camera);
    }
    return {
        camera,
        render,
        reset: () => {
            focus.set(0, 0.85, 0);
            playerView.reset();
            opponentView.reset();
            matEffects.reset();
        },
    };
}
