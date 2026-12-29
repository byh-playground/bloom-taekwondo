import * as T from 'three';
import { DojangScene } from '../../src/dojang/scene.js';
const { renderer: R, world: W, camera: C, blue, cloth, eyes } = DojangScene.filmSet(document.querySelector('canvas'));
for (const o of W.children) o.visible = o.isLight || blue.includes(o) || o === cloth[0];
W.background = new T.Color(0x18293c);
R.shadowMap.enabled = false;
R.autoClear = false;
W.add(new T.GridHelper(18, 72, 0x587490, 0x314961));
const left = 608,
    w = 460,
    h = 464,
    top = 100,
    width = 1536,
    height = 720;
R.setSize(w * 2, h, false);
R.setScissorTest(true);
const paper = document.createElement('canvas');
paper.width = width;
paper.height = height;
const g = paper.getContext('2d'),
    pathColors = ['#e0e7f3', '#51e0d0', '#ffc566'],
    panelColors = ['#59ddcc', '#86baff', '#ffca70'],
    ink = '#0a1627',
    faint = '#91a9c5';
function box(x, y, w, h, c) {
    g.fillStyle = c;
    g.fillRect(x, y, w, h);
}
function label(msg, x, y, s, c, weight = 700, align = 'left') {
    g.font = weight + ' ' + s + 'px "Malgun Gothic",sans-serif';
    g.fillStyle = c;
    g.textAlign = align;
    g.fillText(msg, x, y);
}
function position(m) {
    return m === 0 ? [0, left] : [left + 4 + (m - 1) * (w + 4), w];
}
function anglePoint(a) {
    return new T.Vector3(Math.sin(a), 0.12, Math.cos(a)).normalize();
}
function span(f) {
    return [Math.min(...f), Math.max(...f)];
}
let info, tracks, ymax, sheet;
window.setup = (cfg, pose) => {
    info = cfg;
    tracks = [pose.source, pose.network, pose.physics];
    const mirror = cfg.mirror ?? cfg.side === 'left';
    if (mirror) {
        // Left finishing kicks were reflected during source retargeting. Restore true laterality.
        for (const seq of tracks)
            for (const f of seq) {
                const orig = f.slice();
                for (let i = 0; i < 15; i++) {
                    const j = i < 3 ? i : i + (Math.floor(i / 3) % 2 === 1 ? 3 : -3);
                    for (let k = 0; k < 7; k++) f[i * 7 + k] = orig[j * 7 + k] * (k >= 2 && k <= 4 ? -1 : 1);
                }
            }
    }
    const z = anglePoint(cfg.angle),
        x = new T.Vector3().crossVectors(C.up, z).normalize(),
        y = new T.Vector3().crossVectors(z, x).normalize();
    const xs = [],
        ys = [-0.05];
    for (const seq of tracks)
        for (const f of seq) {
            for (let j = 0; j < 15; j++) {
                const v = new T.Vector3().fromArray(f, j * 7),
                    pad = j === 2 ? 0.3 : 0.18;
                xs.push(v.dot(x) + pad, v.dot(x) - pad);
                ys.push(v.dot(y) + pad, v.dot(y) - pad);
            }
        }
    const [xmin, xmax] = span(xs),
        [ymin, yhi] = span(ys);
    const center = x
        .clone()
        .multiplyScalar((xmin + xmax) / 2)
        .addScaledVector(y, (ymin + yhi) / 2);
    const range = Math.max(2.31, ((xmax - xmin) * h) / w, yhi - ymin) * 1.025;
    C.left = -(C.right = (range * w) / h / 2);
    C.bottom = -(C.top = range / 2);
    C.updateProjectionMatrix();
    C.position.copy(center).addScaledVector(z, 8);
    C.lookAt(center);
    C.updateMatrixWorld();
    ymax = Math.max(2, ...tracks.flat(1).map((f) => Math.max(f[1], f[36], f[57]))) * 1.04;
    box(0, 0, width, height, ink);
    label('BLOOM   /   TAEKWONDO     +     MOTION STUDY', 22, 27, 15, faint);
    label(cfg.name, 22, 77, 33, '#f3f7ff');
    label('01     원본 영상', left - 23, 73, 22, panelColors[0], 700, 'right');
    for (const m of [1, 2]) {
        const [a] = position(m);
        label(m === 1 ? '02     학습 모델' : '03     물리 시뮬레이션', a + 20, 73, 23, panelColors[m]);
    }
    box(0, top, left, h, '#132235');
    for (const m of [0, 1, 2]) {
        const [a, b] = position(m);
        box(a, top + h, b, 103, '#101e30');
        const x0 = a + 22,
            x1 = a + b - 22;
        for (let k = 0; k <= 2; k++) box(x0, 650 - 32 * k, x1 - x0, 1, '#2b4054');
        for (const [j, index] of [1, 57, 36].entries()) {
            g.beginPath();
            g.lineWidth = 2.7;
            g.strokeStyle = pathColors[j];
            tracks[m].forEach((v, i) => g.lineTo(x0 + ((x1 - x0) * i) / 100, 650 - (68 * v[index]) / ymax));
            g.stroke();
        }
    }
    label('IK 변환 높이', 22, 701, 17, faint);
    for (const [i, caption] of ['골반', '왼발', '오른발'].entries()) {
        box(160 + 100 * i, 690, 14, 3, pathColors[i]);
        label(caption, 181 + 100 * i, 698, 17, pathColors[i]);
    }
    label('MediaPipe   /   GameKit IK   /   Rapier', width - 24, 700, 17, faint, 600, 'right');
    sheet = document.createElement('canvas');
    sheet.width = width;
    sheet.height = height;
    sheet.getContext('2d').drawImage(paper, 0, 0);
};
const q = new T.Quaternion(),
    v = new T.Vector3();
function sample(seq, u) {
    const i = Math.floor(u),
        t = u - i,
        f = seq[i],
        b = seq[Math.min(100, i + 1)];
    for (let j = 0; j < 15; j++) {
        blue[j].position.fromArray(f, 7 * j).lerp(v.fromArray(b, 7 * j), t);
        blue[j].quaternion
            .fromArray(f, 7 * j + 3)
            .normalize()
            .slerp(q.fromArray(b, 7 * j + 3).normalize(), t);
    }
}
window.draw = (k) => {
    g.drawImage(sheet, 0, 0);
    const ratio = k / (info.frames - 1),
        u = 100 * ratio;
    const videoTime = info.start + k / info.fps;
    label(
        '원본  ' +
            String(Math.floor(videoTime / 60)).padStart(2, '0') +
            ':' +
            (videoTime % 60).toFixed(2).padStart(5, '0') +
            '     ·     ' +
            String(k + 1).padStart(3, '0') +
            ' / ' +
            info.frames +
            ' F',
        width - 24,
        31,
        18,
        '#c8d6e6',
        600,
        'right',
    );
    label(info.side === 'left' ? '왼발 마무리' : '오른발 마무리', left + 24, 701, 17, '#c5d4e8');
    for (const [m, seq] of tracks.entries()) {
        const [a, b] = position(m);
        box(Math.round(a + 22 + (b - 44) * ratio), 576, 2, 80, '#f8fbff');
        if (m === 0) continue;
        sample(seq, u);
        cloth[0].geometry.pose(blue);
        eyes[0].paint(C, k / info.fps, {}, 100, null);
        const x = (m - 1) * w;
        R.setViewport(x, 0, w, h);
        R.setScissor(x, 0, w, h);
        R.clear();
        R.render(W, C);
        label('골반   ' + Math.round(blue[0].position.y * 100) + ' cm', a + b - 24, 72, 18, '#e1e9f6', 700, 'right');
    }
    g.drawImage(R.domElement, 0, 0, w, h, position(1)[0], top, w, h);
    g.drawImage(R.domElement, w, 0, w, h, position(2)[0], top, w, h);
    return paper.toDataURL('image/jpeg', 0.97).split(',')[1];
};
