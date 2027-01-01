import * as T from 'three';
import { athleteView } from '../../shared/character/athlete-view.js';
// The renderer and the clipping template must have identical mesh order.
export function fighter(root, cloth, trim) {
    const view = athleteView(root, cloth, trim, false);
    const sash = new T.MeshStandardMaterial({ color: trim, roughness: 0.67 });
    const gold = new T.MeshStandardMaterial({ color: 0xffcc76, metalness: 0.32, roughness: 0.48 });
    const band = new T.Mesh(new T.CylinderGeometry(0.165, 0.162, 0.047, 24, 1, true), sash);
    band.position.y = 0.113;
    root.children[2].add(band);
    for (const side of [-1, 1]) {
        const lapel = new T.Mesh(new T.BoxGeometry(0.028, 0.31, 0.044), sash);
        lapel.rotation.x = side * 0.46;
        lapel.position.set(0.14, 0.085, side * 0.042);
        root.children[1].add(lapel);
        const cuff = new T.Mesh(new T.CylinderGeometry(0.069, 0.07, 0.079, 12), sash);
        cuff.position.y = -0.071;
        const rim = new T.Mesh(new T.CylinderGeometry(0.071, 0.071, 0.012, 12), gold);
        rim.position.y = -0.044;
        root.children[side === 1 ? 10 : 13].add(cuff, rim);
    }
    return view;
}
