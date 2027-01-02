import * as THREE from 'three';
import { DobokGeometry } from './dobok.js';
const SKIN = new THREE.MeshStandardMaterial({ color: 0xe8b48c, roughness: 0.65 });
const HAIR = new THREE.MeshStandardMaterial({ color: 0x22242e, roughness: 0.8 });
export function athleteView(scene, giColor, beltColor, simpleEyes = true) {
    const groups = Array.from({ length: 15 }, () => {
        const g = new THREE.Group();
        scene.add(g);
        return g;
    });
    const gi = new THREE.Mesh(
        new DobokGeometry(),
        new THREE.MeshStandardMaterial({ color: giColor, roughness: 0.92, side: THREE.DoubleSide }),
    );
    gi.castShadow = true;
    gi.frustumCulled = false;
    scene.add(gi);
    // Head, hair, hands, feet ride on the physical part groups.
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.155, 24, 18), SKIN);
    head.scale.set(1, 1.08, 0.94);
    head.position.y = 0.05;
    head.castShadow = true;
    groups[2].add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.16, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), HAIR);
    hair.position.y = 0.075;
    hair.rotation.z = -0.25;
    groups[2].add(hair);
    for (const side of [1, -1]) {
        const eye = new THREE.Mesh(
            new THREE.SphereGeometry(0.016, 8, 8),
            new THREE.MeshBasicMaterial({ color: 0x1c1c22, visible: simpleEyes }),
        );
        eye.position.set(0.135, 0.07, side * 0.055);
        groups[2].add(eye);
    }
    for (const i of [11, 14]) {
        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.062, 14, 10), SKIN);
        hand.scale.set(1.25, 0.8, 1);
        hand.castShadow = true;
        groups[i].add(hand);
    }
    for (const i of [5, 8]) {
        // The part already spans ankle to toe along its local Y axis.
        const foot = new THREE.Mesh(new THREE.CapsuleGeometry(0.057, 0.1173, 4, 10), SKIN);
        foot.castShadow = true;
        groups[i].add(foot);
    }
    const belt = new THREE.Mesh(
        new THREE.TorusGeometry(0.152, 0.021, 10, 28),
        new THREE.MeshStandardMaterial({ color: beltColor, roughness: 0.85 }),
    );
    belt.rotation.x = Math.PI / 2;
    belt.scale.set(1, 1.25, 1);
    belt.position.y = 0.1;
    belt.castShadow = true;
    groups[0].add(belt);
    return {
        groups,
        belt,
        skin: SKIN,
        update(parts, fitCuffs = false) {
            for (let i = 0; i < 15; i++) {
                groups[i].position.copy(parts[i][0]);
                groups[i].quaternion.copy(parts[i][1]);
            }
            gi.geometry.pose(groups, fitCuffs);
        },
    };
}
