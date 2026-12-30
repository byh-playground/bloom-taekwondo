import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const file = url.pathname.replace(/^\/(?:bloom-taekwondo\/)?/, '') || 'index.html';
    if (url.searchParams.get('isolation') === 'shared') {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    }
    try {
        if (!/^(index\.html|sw\.js|manifest\.webmanifest|pwa\/[\w.-]+\.png|gamekit-app\/[\w.-]+\.js)$/.test(file))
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
    for (const suite of [
        'pwa.browser',
        'feedback.browser',
        'health.browser',
        'expansion.browser',
        'tour.browser',
        'controls.browser',
        'online-rematch.browser',
        'online-invite.browser',
        'canvas',
        'host.browser',
        'dojang.browser',
    ]) {
        const child = spawn(process.execPath, ['tests/' + suite + '.mjs'], {
            stdio: 'inherit',
            env: { ...process.env, SITE: 'http://127.0.0.1:' + server.address().port + '/' },
        });
        const [code] = await once(child, 'exit');
        if (code !== 0) throw Error(suite + ' failed');
    }
} finally {
    server.close();
}
