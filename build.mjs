import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
const bundle = async (file, define = {}, inject = []) => {
    const r = await build({
        entryPoints: ['src/dojang/' + file],
        metafile: true,
        bundle: true,
        minify: true,
        format: 'iife',
        external: ['./duel-source.js'],
        target: 'es2022',
        write: false,
        define,
        inject,
    });
    if (Object.keys(r.metafile.inputs).some((k) => k.includes('motion-training') || k.startsWith('training/')))
        throw Error('training leaked into runtime');
    return r.outputFiles[0].text;
};
const worker = await bundle('worker.js');
const duel = await bundle('duel-worker.js', {}, ['tools/physical-libm.js']);
const main = await bundle('dojo.js', {
    'globalThis.__motionLabSource': JSON.stringify(worker),
    'globalThis.__duelSource': JSON.stringify(duel),
});
const html = (await readFile('index.html', 'utf8')).replace(
    '<head>',
    '<head><meta name="bloom-version" content="' + pkg.version + '">',
);
await writeFile(
    'portable.html',
    html.replace(
        /<script type="module".*?<\/script>/s,
        () => '<script>' + main.replace(/<\/script/gi, '<\\/script') + '</script>',
    ),
);

// Pages ships only the verified GameKit release. The portable HTML stays separate.
import { stageBrowserRelease, verifyBrowserRelease } from './sdk/browser-build.mjs';
import { mkdir, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import lock from './sdk/lock.json' with { type: 'json' };
import pkg from './package.json' with { type: 'json' };
for (const [file, sum] of Object.entries(lock.sha256)) {
    if (
        createHash('sha256')
            .update(await readFile('sdk/' + file))
            .digest('hex') !== sum
    )
        throw Error('SDK checksum ' + file);
}
const outDir = 'site';
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir);
// Online physics has different deterministic math: fetch its verified chunk only when matchmaking starts.
const entry = await bundle('dojo.js', {
    'globalThis.__motionLabSource': JSON.stringify(worker),
    'globalThis.__duelSource': 'null',
    'globalThis.__lazyDuelSource': 'true',
});
await writeFile('site/entry.js', entry);
await writeFile('site/duel-source.js', 'export default ' + JSON.stringify(duel) + ';');
await writeFile('site/index.html', html.replace('./src/dojang/dojo.js', './entry.js'));
await stageBrowserRelease({ outDir });
await rm('site/entry.js');
await rm('site/duel-source.js');
await verifyBrowserRelease({ outDir });
const release = JSON.parse(await readFile('site/gamekit-release.json', 'utf8'));
if (!Object.keys(release.files).some((k) => !release.preloads.includes(k)))
    throw Error('Online-only Worker was eagerly bundled with the home screen');
