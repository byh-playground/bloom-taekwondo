import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { VerificationPlan } from './verification-plan.mjs';

const mode = process.argv[2] ?? 'smoke';
const suites = VerificationPlan.browser(mode, mode === 'changed' ? VerificationPlan.changed() : []);
console.log('Browser checks (' + mode + '):', suites.map(({ file, args }) => [file, ...args].join(' ')).join(', '));
const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
    }
    let file = url.pathname.replace(/^\/(?:bloom-taekwondo\/)?/, '') || 'index.html';
    if (file === 'sword/' || file === 'judo/') file += 'index.html';
    if (url.searchParams.get('isolation') === 'shared') {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    }
    try {
        if (
            !/^(index\.html|(?:sword|judo)\/index\.html|sw\.js|manifest\.webmanifest|pwa\/[\w.-]+\.png|gamekit-app\/[\w.-]+\.js)$/.test(
                file,
            )
        )
            throw Error();
        const body = await readFile('site/' + file);
        const mime = {
            js: 'text/javascript',
            png: 'image/png',
            webmanifest: 'application/manifest+json',
            html: 'text/html; charset=utf-8',
        };
        res.setHeader('Content-Type', mime[file.split('.').at(-1)]);
        res.end(body);
    } catch {
        res.writeHead(404);
        res.end();
    }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
    for (const { file, args } of suites) {
        const child = spawn(process.execPath, ['tests/' + file, ...args], {
            stdio: 'inherit',
            env: { ...process.env, SITE: 'http://127.0.0.1:' + server.address().port + '/' },
        });
        const [code] = await once(child, 'exit');
        if (code !== 0) throw Error(file + ' failed');
    }
} finally {
    server.close();
}
