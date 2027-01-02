import * as T from 'three';
import { RingMatch } from '../../dojang/ring-match.js';

// Static canvas maps on world-space surfaces. Inward-facing panels let the
// camera see through the near side without moving scenery with the fighters.
export class PracticeHall extends T.Group {
    seed = 132;
    random() {
        this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0;
        return this.seed / 4294967296;
    }
    texture(width, height, paint) {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        paint.call(this, canvas.getContext('2d'));
        const map = new T.CanvasTexture(canvas);
        map.colorSpace = T.SRGBColorSpace;
        map.anisotropy = 4;
        return map;
    }
    constructor() {
        super();
        const floor = new T.Mesh(
            new T.PlaneGeometry(11, 11),
            new T.MeshStandardMaterial({
                map: this.texture(1536, 1536, this.floor),
                roughness: 0.94,
            }),
        );
        floor.rotation.x = -Math.PI / 2;
        floor.receiveShadow = true;
        this.floorMesh = floor;
        this.add(floor);
        const perimeter = new T.Mesh(new T.PlaneGeometry(64, 64), new T.MeshBasicMaterial({ color: 0x161726 }));
        perimeter.rotation.x = -Math.PI / 2;
        perimeter.position.y = -0.012;
        this.perimeter = perimeter;
        this.add(perimeter);
        const radius = new RingMatch().radius;
        this.ring = new T.Group();
        const mat = new T.Mesh(new T.CircleGeometry(radius, 96), floor.material);
        mat.rotation.x = -Math.PI / 2;
        mat.receiveShadow = true;
        const side = new T.Mesh(
            new T.CylinderGeometry(radius, radius * 1.05, 1.3, 96),
            new T.MeshStandardMaterial({ color: 0x503a32, roughness: 0.9 }),
        );
        side.position.y = -0.654;
        side.receiveShadow = true;
        const mark = new T.Mesh(
            new T.RingGeometry(radius - 0.09, radius - 0.01, 96),
            new T.MeshBasicMaterial({ color: 0xffbd66 }),
        );
        mark.rotation.x = -Math.PI / 2;
        mark.position.y = 0.004;
        const warning = new T.Mesh(
            new T.RingGeometry(radius - 0.5, radius - 0.48, 96),
            new T.MeshBasicMaterial({ color: 0xcaa868, transparent: true, opacity: 0.5 }),
        );
        warning.rotation.x = -Math.PI / 2;
        warning.position.y = 0.005;
        this.ring.add(side, mat, mark, warning);
        this.ring.visible = false;
        this.add(this.ring);
        const backdrop = new T.Mesh(
            new T.CylinderGeometry(13, 13, 14, 32, 1, true),
            new T.MeshBasicMaterial({ color: 0x1a243e, side: T.BackSide }),
        );
        this.add(backdrop);

        const wallRadius = 4.4;
        const screen = new T.Mesh(
            new T.PlaneGeometry(2 * wallRadius * Math.tan(Math.PI / 8) + 0.005, 5),
            new T.MeshBasicMaterial({ map: this.texture(768, 1024, this.screen) }),
        );
        for (let i = 0; i < 8; i++) {
            const panel = screen.clone();
            panel.rotation.y = (i * Math.PI) / 4;
            panel.position.set(
                -wallRadius * Math.sin(panel.rotation.y),
                2.49,
                -wallRadius * Math.cos(panel.rotation.y),
            );
            this.add(panel);
        }
    }
    showRing(active) {
        this.floorMesh.visible = !active;
        this.perimeter.position.y = active ? -3.4 : -0.012;
        this.ring.visible = active;
    }
    floor(c) {
        c.fillStyle = '#30262a';
        c.fillRect(0, 0, 1536, 1536);
        for (let y = 0; y < 1536; y += 32) {
            for (let x = -this.random() * 360; x < 1536; x += 360) {
                c.fillStyle = ['#88523b', '#83503c', '#86543d', '#915c44'][Math.floor(this.random() * 4)];
                c.fillRect(x, y, 359, 31);
                for (let i = 0; i < 50; i++) {
                    c.fillStyle = i % 2 ? '#ffc58717' : '#30182118';
                    c.fillRect(x + this.random() * 225, y + this.random() * 30, this.random() * 130, 1);
                }
            }
        }
        c.translate(768, 768);
        for (let i = 0; i < 8; i++) {
            c.rotate(Math.PI / 4);
            const glow = c.createRadialGradient(0, 594, 0, 0, 594, 135);
            glow.addColorStop(0, '#ffb052ae');
            glow.addColorStop(1, '#ffb05200');
            c.fillStyle = glow;
            c.fillRect(-135, 459, 270, 270);
        }
        const shade = c.createRadialGradient(0, 0, 385, 0, 0, 695);
        shade.addColorStop(0, '#15183000');
        shade.addColorStop(1, '#15162ec4');
        c.fillStyle = shade;
        c.fillRect(-768, -768, 1536, 1536);
        for (const [r, color] of [
            [485, '#191e29'],
            [481, '#876d4e'],
            [479, '#1f4049'],
            [460, '#cfad75'],
            [458, '#38666a'],
        ]) {
            c.fillStyle = color;
            c.beginPath();
            for (let i = 0; i < 8; i++) {
                const a = (Math.PI * (i + 0.5)) / 4;
                c.lineTo(r * Math.cos(a), r * Math.sin(a));
            }
            c.closePath();
            c.fill();
        }
        for (let i = 0; i < 42000; i++) {
            const x = this.random() * 900 - 450,
                y = this.random() * 900 - 450;
            if (x * x + y * y < 440 ** 2) {
                c.fillStyle = i % 2 ? '#06173912' : '#fffadb12';
                c.fillRect(x, y, 3, 1);
            }
        }
        c.strokeStyle = '#d7c39750';
        c.lineWidth = 2;
        for (let i = 0; i < 8; i++) {
            c.rotate(Math.PI / 4);
            c.beginPath();
            c.moveTo(0, -12);
            c.bezierCurveTo(-50, -99, 0, -122, 0, -122);
            c.bezierCurveTo(0, -122, 50, -99, 0, -12);
            c.stroke();
            c.fillStyle = '#dcb77a';
            c.fillRect(-18, -436, 36, 3);
            for (const x of [-29, 29]) c.fillRect(x, -437, 4, 5);
        }
        for (const radius of [138, 144]) {
            c.beginPath();
            c.arc(0, 0, radius, 0, 2 * Math.PI);
            c.stroke();
        }
    }
    screen(c) {
        const sky = c.createLinearGradient(0, 360, 0, 970);
        sky.addColorStop(0, '#273858');
        sky.addColorStop(0.62, '#7597aa');
        sky.addColorStop(1, '#fad096');
        c.fillStyle = sky;
        c.fillRect(0, 0, 768, 1024);
        for (let i = 0; i < 3; i++) {
            c.fillStyle = ['#6e8798', '#455d73', '#2d4156'][i];
            c.beginPath();
            c.moveTo(0, 1024);
            for (let x = 0; x <= 768; x += 3)
                c.lineTo(
                    x,
                    734 + i * 65 + 39 * Math.sin(x / 112 + i * 3) + 16 * Math.cos(x / 38 + i) + this.random() * 5,
                );
            c.lineTo(768, 1024);
            c.fill();
        }
        const haze = c.createLinearGradient(0, 620, 0, 935);
        haze.addColorStop(0, '#fe996800');
        haze.addColorStop(1, '#ffb67359');
        c.fillStyle = haze;
        c.fillRect(0, 620, 768, 315);
        c.fillStyle = '#253148';
        for (const x of [35, 92, 132, 595, 685, 742]) {
            const y = 650 + this.random() * 165;
            c.fillRect(x - 4, y, 8, 935 - y);
            for (let i = 0; i < 6; i++) {
                const r = 14 + i * 7;
                c.beginPath();
                c.moveTo(x, y + i * 22 - 22);
                c.lineTo(x + r, y + i * 22 + 18);
                c.lineTo(x - r, y + i * 22 + 18);
                c.fill();
            }
        }
        c.fillStyle = '#27202b';
        c.fillRect(0, 0, 768, 382);
        c.fillRect(0, 935, 768, 90);
        for (let x = 0; x <= 768; x += 192) c.fillRect(x - 7, 372, 14, 568);
        for (let x = 0; x <= 768; x += 48) c.fillRect(x - 2, 378, 4, 560);
        for (const y of [410, 832, 846, 931, 979]) c.fillRect(0, y, 768, 7);
        for (let y = 400; y < 570; y += 36) c.fillRect(0, y, 768, 5);
        c.fillStyle = '#593b33';
        c.fillRect(0, 941, 768, 12);
        c.fillStyle = '#c88f5a';
        c.fillRect(0, 939, 768, 2);
        for (const x of [0, 768]) {
            c.fillStyle = '#221b27';
            c.fillRect(x - 26, 0, 52, 1024);
            c.fillStyle = '#935c3a';
            c.fillRect(x - 26, 951, 52, 5);
        }
        const light = c.createRadialGradient(384, 847, 15, 384, 847, 154);
        light.addColorStop(0, '#ffa447bf');
        light.addColorStop(1, '#ff803000');
        c.fillStyle = light;
        c.fillRect(230, 693, 308, 308);
        c.fillStyle = '#33202a';
        c.fillRect(349, 789, 70, 235);
        c.fillStyle = '#ffe2a2';
        c.fillRect(354, 802, 60, 118);
        c.fillStyle = '#6d3726';
        for (const y of [817, 893, 902]) c.fillRect(354, y, 60, 3);
        c.fillRect(382, 802, 4, 118);
        c.fillStyle = '#281924';
        for (const y of [784, 927, 1001]) c.fillRect(340, y, 88, 12);
    }
}
