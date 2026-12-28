import { build } from 'esbuild';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { stageBrowserRelease, verifyBrowserRelease } from './sdk/browser-build.mjs';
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
const bundle = async (file, { define = {}, inject = [], format = 'iife' } = {}) => {
    const r = await build({
        entryPoints: ['src/dojang/' + file],
        metafile: true,
        bundle: true,
        minify: true,
        format,
        target: 'es2022',
        write: false,
        define,
        inject,
    });
    if (Object.keys(r.metafile.inputs).some((k) => k.includes('motion-training') || k.startsWith('training/')))
        throw Error('training leaked into runtime');
    return r.outputFiles[0].text;
};
// One ESM graph and one authoritative math implementation. GameKit creates
// the same module endpoint for SAB, Transferable and inline execution.
const runtime = await bundle('runtime.js', { format: 'esm', inject: ['tools/physical-libm.js'] });
const endpoint = await readFile('sdk/simulation-host-worker.js', 'utf8');
const main = await bundle('dojo.js', {
    define: {
        'globalThis.__dojangRuntimeSource': JSON.stringify(runtime),
        'globalThis.__dojangEndpointSource': JSON.stringify(endpoint),
    },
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
const outDir = 'site';
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir);
await writeFile('site/entry.js', main);
await writeFile('site/index.html', html.replace('./src/dojang/dojo.js', './entry.js'));
await stageBrowserRelease({ outDir });
await rm('site/entry.js');
await verifyBrowserRelease({ outDir });
