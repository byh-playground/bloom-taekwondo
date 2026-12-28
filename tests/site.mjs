import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (url.searchParams.get('isolation') === 'shared') {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    }
    try {
        if (!/^(index\.html|gamekit-app\/[\w.-]+\.js)$/.test(file)) throw Error();
        const body = await readFile('site/' + file);
        res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8');
        res.end(body);
    } catch {
        res.writeHead(404);
        res.end();
    }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
    for (const suite of ['canvas', 'host.browser', 'dojang.browser']) {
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
