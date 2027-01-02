import * as T from 'three';

// Bake all weave, lacquer, lattice and painted scenery once. The three walls
// share a panorama and face inward so the camera can never hit a near wall.
export class JudoHall extends T.Group {
    constructor() {
        super();
        const floor = this.texture(512, 512, this.boards);
        floor.wrapS = floor.wrapT = T.RepeatWrapping;
        floor.repeat.set(3, 3);
        this.ground(16, -0.035, floor);
        this.ground(7.6, 0.01, this.texture(1520, 1520, this.tatami));
        const wall = new T.Mesh(
            new T.PlaneGeometry(12, 4.5),
            new T.MeshBasicMaterial({ map: this.texture(2048, 768, this.windows), toneMapped: false }),
        );
        for (const side of [-1, 0, 1]) {
            const panel = wall.clone();
            panel.rotation.y = (-side * Math.PI) / 2;
            panel.position.set(6 * side, 2.21, side ? 0.8 : -5.2);
            this.add(panel);
        }
        // Recess the painted mountain view behind a timber sill and columns.
        const beams = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshStandardMaterial(), 18);
        const matrix = new T.Matrix4();
        let n = 0;
        const beam = (x, y, w, h, d, color) => {
            beams.setMatrixAt(n, matrix.makeScale(w, h, d).setPosition(x, y, -5.2 + d / 2));
            beams.setColorAt(n++, new T.Color(color));
        };
        for (let x = -5.25; x <= 5.25; x += 1.5) {
            beam(x, 2.2, 0.11, 4.5, 0.16, 0x663b32);
            beam(x, 0.12, 0.15, 0.31, 0.2, 0x362631);
        }
        beam(0, 0.51, 12, 0.09, 0.22, 0x955339);
        beam(0, 2.73, 12, 0.17, 0.22, 0x653733);
        this.add(beams);
    }
    ground(size, height, map) {
        const mesh = new T.Mesh(new T.PlaneGeometry(size, size), new T.MeshStandardMaterial({ map, roughness: 0.96 }));
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.y = height;
        mesh.receiveShadow = true;
        this.add(mesh);
    }
    texture(w, h, paint) {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        paint.call(this, canvas.getContext('2d'));
        const map = new T.CanvasTexture(canvas);
        map.colorSpace = T.SRGBColorSpace;
        map.anisotropy = 4;
        return map;
    }
    boards(c) {
        c.fillStyle = '#49272b';
        c.fillRect(0, 0, 512, 512);
        for (let y = 0; y < 512; y += 32) {
            for (let x = -(y % 64) * 4; x < 512; x += 256) {
                c.fillStyle = ['#965638', '#8a4932', '#955039', '#a36140'][(y / 32 + (x + 128) / 128) % 4];
                c.fillRect(x, y, 254, 30);
                c.fillStyle = '#ffcba72a';
                c.fillRect(x, y, 254, 2);
                for (let j = 0; j < 18; j++) c.fillRect(x + ((j * 79 + y) % 170), y + ((j * 19) % 30), 40 + j * 2, 1);
            }
        }
    }
    blossom(c, x, y, r, color) {
        c.save();
        c.translate(x, y);
        c.fillStyle = color;
        for (let i = 0; i < 5; i++) {
            c.beginPath();
            c.ellipse(0, -r * 0.6, r * 0.32, r * 0.405, 0, 0, 2 * Math.PI);
            c.fill();
            c.rotate(Math.PI * 0.4);
        }
        c.restore();
    }
    tatami(c) {
        c.fillStyle = '#bb5142';
        c.fillRect(0, 0, 1520, 1520);
        // At 200 px/metre the inner field remains 6.4 m wide.
        for (let row = 0; row < 8; row++) {
            for (let col = 0; col < 8; col++) {
                c.save();
                c.translate(200 + col * 160, 200 + row * 160);
                const flip = (row + col) % 2;
                if (flip) c.rotate(Math.PI / 2);
                c.fillStyle = flip ? '#398786' : '#3d8c88';
                c.fillRect(-80, -80, 160, 160);
                c.fillStyle = '#193f4544';
                c.fillRect(-80, -80, 160, 2);
                c.fillStyle = '#c6ffe122';
                c.fillRect(-80, -78, 160, 2);
                for (let y = -76; y < 80; y += 4) {
                    c.fillStyle = '#194a5024';
                    c.fillRect(-80, y, 160, 1);
                    c.fillStyle = '#ceffdc1c';
                    c.fillRect(-80, y + 1, 160, 1);
                }
                c.restore();
            }
        }
        c.strokeStyle = '#ffe6ad9c';
        c.lineWidth = 4;
        c.strokeRect(106, 106, 1308, 1308);
        c.strokeRect(18, 18, 1484, 1484);
        c.translate(760, 760);
        for (const [radius, width] of [
            [314, 8],
            [326, 2],
        ]) {
            c.beginPath();
            c.arc(0, 0, radius, 0, Math.PI * 2);
            c.lineWidth = width;
            c.strokeStyle = '#f8f2cbad';
            c.stroke();
        }
        this.blossom(c, 0, 0, 128, '#cae4bf47');
        for (const side of [-1, 1]) {
            c.fillStyle = '#f7e7bbac';
            c.fillRect(side * 145 - 4, -37, 8, 74);
            this.blossom(c, side * 392, 0, 30, '#ffe1aba6');
        }
        // Afternoon light through the open windows, falling across the mat.
        c.transform(1, 0, -0.52, 1, 0, 0);
        const light = c.createLinearGradient(0, -760, 0, 400);
        light.addColorStop(0, '#ffe69c54');
        light.addColorStop(1, '#ffd89900');
        c.fillStyle = light;
        for (let i = -5; i <= 3; i++) c.fillRect(i * 300, -760, 242, 1160);
    }
    windows(c) {
        const sky = c.createLinearGradient(0, 100, 0, 685);
        sky.addColorStop(0, '#5b879f');
        sky.addColorStop(0.52, '#f5b790');
        sky.addColorStop(0.78, '#ffdc9b');
        sky.addColorStop(1, '#c38977');
        c.fillStyle = sky;
        c.fillRect(0, 0, 2048, 768);
        c.fillStyle = '#fff1bf';
        c.beginPath();
        c.arc(450, 465, 62, 0, Math.PI * 2);
        c.fill();
        for (const [layer, color] of ['#c28575', '#906977', '#595574', '#343e59'].entries()) {
            c.fillStyle = color;
            c.beginPath();
            c.moveTo(0, 768);
            for (let x = 0; x <= 2048; x += 8) {
                const t = x * 0.012 + 2 * layer;
                c.lineTo(x, 505 + layer * 43 + Math.sin(t) * 42 + Math.sin(t * 2.5) * 15 + Math.cos(3 * x) * 4);
            }
            c.lineTo(2048, 768);
            c.fill();
        }
        c.fillStyle = '#512d2c';
        c.fillRect(0, 0, 2048, 310);
        c.fillRect(0, 672, 2048, 96);
        for (let x = 0; x < 2048; x += 64) {
            c.fillStyle = '#2d2230';
            c.fillRect(x, 0, 5, 768);
            c.fillStyle = '#ffffff25';
            c.fillRect(x + 5, 0, 2, 768);
        }
        for (const y of [324, 402, 596, 662, 750]) {
            c.fillStyle = '#392635';
            c.fillRect(0, y, 2048, 7);
        }
        // Paired indigo standards frame the sparring area.
        for (const x of [768, 1280]) {
            c.fillStyle = '#1f263f';
            c.fillRect(x - 66, 300, 132, 322);
            c.strokeStyle = '#d7b476';
            c.lineWidth = 3;
            c.strokeRect(x - 57, 300, 114, 311);
            this.blossom(c, x, 507, 42, '#fcd899');
            c.fillStyle = '#c9a167';
            c.fillRect(x - 66, 622, 132, 7);
        }
    }
}
