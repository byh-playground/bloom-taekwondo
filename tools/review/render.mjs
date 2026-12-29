import { build } from 'esbuild';
import { chromium } from 'playwright';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FINISHERS } from '../../src/dojang/combat.js';

const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const here = fileURLToPath(new URL('.', import.meta.url));
const read = (file) => readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
const py = (...args) => execFileSync(python, ['-B', ...args], { encoding: 'utf8' }).trim();

class KickReview {
    constructor(input, output) {
        this.input = resolve(input);
        this.output = resolve(output);
        this.ff = py('-c', 'import imageio_ffmpeg as f;print(f.get_ffmpeg_exe())');
    }
    async render(page, id) {
        const name = Object.values(FINISHERS).find((item) => item.id === id)?.label;
        if (!name) throw Error('Unknown technique ' + id);
        const folder = join(this.input, id);
        const report = JSON.parse(read(join(folder, 'results.json')));
        const poses = JSON.parse(read(join(folder, 'frames.json')));
        const { side, start = 0, fps = 30 } = report;
        if (!['left', 'right'].includes(side) || !Number.isFinite(start) || ![24, 30, 60].includes(fps))
            throw Error('Invalid capture metadata ' + id);
        for (const key of ['source', 'network', 'physics']) {
            if (poses[key].length !== 101 || poses[key].some((a) => a.length !== 105 || !a.every(Number.isFinite)))
                throw Error('Invalid ' + key + ' ' + id);
        }
        const { frames, angle } = JSON.parse(py(join(here, 'camera.py'), folder, String(fps)));
        if (!Number.isFinite(angle) || frames < 2 || (report.samples && report.samples !== frames))
            throw Error('Check camera and frame count: ' + id);
        await page.evaluate(
            ([config, data]) => globalThis.setup(config, data),
            [{ name, start, side, frames, angle, fps }, poses],
        );
        const movie = join(this.output, id + '.mp4');
        const partial = movie + '.partial.mp4';
        const filter =
            '[1:v]scale=608:464:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=608:464:(ow-iw)/2:(oh-ih)/2:color=0x132235,setsar=1,setpts=PTS-STARTPTS[video];[0:v][video]overlay=0:100:shortest=1';
        const encoder = spawn(
            this.ff,
            [
                '-v',
                'error',
                '-y',
                '-filter_complex_threads',
                '2',
                '-threads',
                '2',
                '-f',
                'image2pipe',
                '-vcodec',
                'mjpeg',
                '-r',
                String(fps),
                '-i',
                'pipe:0',
                '-threads',
                '2',
                '-i',
                join(folder, 'input.mp4'),
                '-filter_complex',
                filter,
                '-an',
                '-c:v',
                'libx264',
                '-threads',
                '2',
                '-preset',
                'veryfast',
                '-crf',
                '16',
                '-pix_fmt',
                'yuv420p',
                '-movflags',
                '+faststart',
                partial,
            ],
            { stdio: ['pipe', 'inherit', 'inherit'] },
        );
        const done = once(encoder, 'close');
        let error;
        encoder.stdin.on('error', (e) => {
            error = e;
        });
        try {
            for (let i = 0; i < frames; i++) {
                const frame = Buffer.from(await page.evaluate((index) => globalThis.draw(index), i), 'base64');
                if (error) throw error;
                if (!encoder.stdin.write(frame)) await once(encoder.stdin, 'drain');
            }
        } finally {
            encoder.stdin.end();
        }
        if ((await done)[0] !== 0 || error) throw error ?? Error('Video encoding failed');
        const count = Number(
            py('-c', 'import imageio_ffmpeg as f,sys;print(f.count_frames_and_secs(sys.argv[1])[0])', partial),
        );
        if (count !== frames) throw Error('Video out of sync ' + id);
        renameSync(partial, movie);
        const network = report.runs.find((row) =>
            Object.entries(report.selected).every(([k, v]) => row.params[k] === v),
        ).metrics;
        const { sourceMetrics: source, physics } = report;
        if (side === 'left')
            for (const stats of [source, network, physics])
                for (const suffix of ['_cm', '_peak_ms']) {
                    const l = 'left' + suffix,
                        r = 'right' + suffix;
                    [stats[l], stats[r]] = [stats[r], stats[l]];
                }
        console.log(name, count, 'frames');
        return { id, name, source, network, physics, start, fps, count, slow: report.slow_motion };
    }
    async generate(ids) {
        const clips = [];
        const { outputFiles } = await build({
            entryPoints: [join(here, 'stage.js')],
            bundle: true,
            write: false,
            minify: true,
        });
        const executablePath =
            process.env.CHROMIUM_EXECUTABLE_PATH ??
            (existsSync(chromium.executablePath()) ? chromium.executablePath() : undefined);
        const browser = await chromium.launch({
            executablePath,
            channel: executablePath ? undefined : 'chrome',
            args: ['--enable-unsafe-swiftshader'],
        });
        try {
            const page = await browser.newPage();
            await page.setContent('<canvas></canvas>');
            await page.addScriptTag({ content: outputFiles[0].text });
            mkdirSync(this.output, { recursive: true });
            for (const id of ids) clips.push(await this.render(page, id));
        } finally {
            await browser.close();
        }
        const data = JSON.stringify(clips).replaceAll('<', '\\u003c');
        const videos = clips.map(
            ({ id }) =>
                '<script type="application/octet-stream" id="mp4-' +
                id +
                '">' +
                readFileSync(join(this.output, id + '.mp4'), 'base64') +
                '</script>',
        );
        const markup = read(join(here, 'gallery.html')).replace(
            '<!--MOVIES-->',
            () => '<script type="application/json" id="data">' + data + '</script>' + videos.join(''),
        );
        writeFileSync(join(this.output, 'Review.html'), markup);
    }
}

const [input, output, ...selected] = process.argv.slice(2);
if (!input || !output) throw Error('Usage: npm run review:motion -- INPUT OUTPUT [tornado hook ...]');
const ids = selected.length
    ? [...new Set(selected)]
    : ['tornado', 'hook', 'round', 'back', 'axe', 'sidehook', 'short', 'double', 'narae'];
await new KickReview(input, output).generate(ids);
