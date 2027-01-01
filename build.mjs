import { buildPwa } from './sdk/pwa-build.mjs';
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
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
        loader: { '.mp3': 'binary' },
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
function launchBrowser() {
    const executablePath = process.env.CHROMIUM_EXECUTABLE_PATH;
    return chromium.launch(
        executablePath ? { executablePath } : existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' },
    );
}
// Keep the same compressed artwork in the standalone file and offline Pages shell.
async function tourStyles() {
    let css = await readFile('src/dojang/tour.css', 'utf8');
    const browser = await launchBrowser();
    try {
        const page = await browser.newPage();
        for (const name of ['rivals', 'ending']) {
            const png = await readFile('assets/tour/' + name + '.png', 'base64');
            const webp = await page.evaluate(async (source) => {
                const image = new globalThis.Image();
                image.src = 'data:image/png;base64,' + source;
                await image.decode();
                const canvas = globalThis.document.createElement('canvas');
                canvas.width = image.naturalWidth;
                canvas.height = image.naturalHeight;
                canvas.getContext('2d').drawImage(image, 0, 0);
                return canvas.toDataURL('image/webp', 0.89);
            }, png);
            css = css.replace('../../assets/tour/' + name + '.png', webp);
        }
        return css;
    } finally {
        await browser.close();
    }
}
const styles = await tourStyles();
const html = (await readFile('index.html', 'utf8'))
    .replace('<link rel="stylesheet" href="./src/dojang/tour.css" />', () => '<style>' + styles + '</style>')
    .replace('<head>', '<head><meta name="bloom-version" content="' + pkg.version + '">');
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
// GameKit's browser loader owns hashed script URLs. Generate only the PWA
// shell here, then restore the module entry for stageBrowserRelease.
const shell = html
    .replace('<head>', '<head>\n<!-- bloom-pwa:start -->\n<!-- bloom-pwa:end -->')
    .replace(/<script type="module".*?<\/script>/s, '<!-- game-entry -->');
await writeFile('site/index.html', shell);
async function artwork(name, width, height) {
    const png = await readFile('assets/' + name + '.png', 'base64');
    const file = 'site/' + name + '.svg';
    await writeFile(
        file,
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><image width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice" href="data:image/png;base64,${png}"/></svg>`,
    );
    return file;
}
const icon = await artwork('icon', 512, 512);
const share = await artwork('share', 1200, 630);
await buildPwa({
    chromium: { launch: launchBrowser },
    name: 'BLOOM 태권도',
    shortName: '태권도',
    lang: 'ko',
    description: '청과 홍의 3D 태권도 겨루기. 샌드백으로 발차기를 익히고 AI 또는 온라인 상대와 대결하세요.',
    icon,
    maskableIcon: icon,
    share,
    themeColor: '#16253a',
    backgroundColor: '#16253a',
    siteUrl: 'https://byh-playground.github.io/bloom-taekwondo/',
    scope: './',
    startUrl: './',
    html: 'site/index.html',
    out: outDir,
    check: false,
});
await Promise.all([rm(icon), rm(share)]);
const page = await readFile('site/index.html', 'utf8');
await writeFile(
    'site/index.html',
    page.replace('<!-- game-entry -->', '<script type="module" src="./entry.js"></script>'),
);
await stageBrowserRelease({ outDir });
await rm('site/entry.js');
await verifyBrowserRelease({ outDir });

// BLOOM Judo mockup: separate entry, bundled standalone into the same site
// so it deploys beside the taekwondo game without touching its runtime.
const judoBundle = await build({
    entryPoints: ['src/judo/main.js'],
    bundle: true,
    minify: true,
    format: 'esm',
    target: 'es2022',
    write: false,
});
const judoHtml = (await readFile('judo.html', 'utf8'))
    .replace(/<script type="importmap">[\s\S]*?<\/script>/, '')
    .replace(
        /<script type="module" src="\.\/src\/judo\/main\.js"><\/script>/,
        () =>
            '<script type="module">' +
            judoBundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script') +
            '</script>',
    );
await writeFile('site/judo.html', judoHtml);
await writeFile('judo-portable.html', judoHtml);

// Keep the lab playable from file:// as well as Pages.
async function bundleSword(file, define = {}) {
    const output = await build({
        entryPoints: ['src/sword/' + file + '.js'],
        bundle: true,
        minify: true,
        write: false,
        target: 'es2022',
        inject: file.endsWith('worker') ? ['tools/physical-libm.js'] : [],
        format: file.endsWith('worker') ? 'iife' : 'esm',
        define,
    });
    return output.outputFiles[0].text;
}
const swordMain = await bundleSword('main', {
    GAME_VERSION: JSON.stringify(pkg.version),
    WORKER_CODE: JSON.stringify(await bundleSword('session/worker')),
});
const swordPage = (await readFile('src/sword/index.html', 'utf8')).replace(
    '<script type="module"></script>',
    () => '<script type="module">' + swordMain.replace(/<\/script/gi, '<\\/script') + '</script>',
);
await mkdir('site/sword', { recursive: true });
await writeFile('site/sword/index.html', swordPage);
