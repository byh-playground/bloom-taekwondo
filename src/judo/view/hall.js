import * as THREE from 'three';
import { athleteView } from '../../shared/character/athlete-view.js';
export function createHall(canvas) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a2436);
    scene.fog = new THREE.Fog(0x1a2436, 9, 20);
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 60);

    scene.add(new THREE.HemisphereLight(0xdfeaff, 0x4a3b28, 0.95));
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    sun.position.set(3.5, 6, 4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -5;
    sun.shadow.camera.right = 5;
    sun.shadow.camera.top = 5;
    sun.shadow.camera.bottom = -5;
    scene.add(sun);
    const rim = new THREE.DirectionalLight(0x7fb4ff, 0.7);
    rim.position.set(-4, 3, -5);
    scene.add(rim);

    // Tatami: green contest area, red danger border, wooden surround.
    function box(w, h, d, color, x, y, z, rough = 0.9) {
        const mesh = new THREE.Mesh(
            new THREE.BoxGeometry(w, h, d),
            new THREE.MeshStandardMaterial({ color, roughness: rough }),
        );
        mesh.position.set(x, y, z);
        mesh.receiveShadow = true;
        scene.add(mesh);
        return mesh;
    }
    box(16, 0.1, 16, 0x6b4a2f, 0, -0.16, 0);
    box(7.6, 0.12, 7.6, 0xb8443c, 0, -0.06, 0);
    box(6.4, 0.13, 6.4, 0x3f7d5a, 0, -0.055, 0);
    for (let i = -3; i <= 3; i++) {
        box(6.4, 0.005, 0.03, 0x35694c, 0, 0.012, i * 0.914);
        box(0.03, 0.005, 6.4, 0x35694c, i * 0.914, 0.012, 0);
    }
    const ring = new THREE.Mesh(
        new THREE.RingGeometry(1.55, 1.62, 64),
        new THREE.MeshBasicMaterial({ color: 0xf5e9c8, transparent: true, opacity: 0.55 }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.015;
    scene.add(ring);
    // Backdrop wall with soft panels.
    for (let i = -3; i <= 3; i++) box(2.2, 5, 0.2, i % 2 ? 0x24314a : 0x2a3a56, i * 2.25, 2.4, -5.4);

    const playerView = athleteView(scene, 0xf2ede2, 0x22242e);
    const opponentView = athleteView(scene, 0x2e5aa8, 0x22242e);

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
        playerView.update(pose.player.parts);
        opponentView.update(pose.opponent.parts);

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

        renderer.render(scene, camera);
    }
    return { camera, render, reset: () => focus.set(0, 0.85, 0) };
}
