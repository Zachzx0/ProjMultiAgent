import { readFile, realpath } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { dirname, extname, join } from 'node:path';
import { Problem } from './problem.js';

const mediaTypes = new Map([
    ['.html', 'text/html; charset=utf-8'],
    ['.css', 'text/css; charset=utf-8'],
    ['.js', 'text/javascript; charset=utf-8'],
    ['.svg', 'image/svg+xml'],
    ['.woff2', 'font/woff2'],
    ['.png', 'image/png']
]);

export async function serveWeb(root: string, path: string, response: ServerResponse): Promise<void> {

    let directory = root;
    let filename = 'index.html';

    if (path !== '/' && path !== '/index.html') {
        const asset = /^\/assets\/([\w-]+(?:\.[\w-]+)+)$/.exec(path);

        if (asset === null) {
            throw new Problem(404, '资源不存在。');
        }

        directory = join(root, 'assets');
        filename = asset[1];
    }

    const mediaType = mediaTypes.get(extname(filename));

    if (mediaType === undefined) {
        throw new Problem(404, '资源不存在。');
    }

    let data: Buffer;

    try {
        const file = await realpath(join(directory, filename));

        if (dirname(file) !== directory) {
            throw new Problem(404, '资源不存在。');
        }

        data = await readFile(file);
    } catch {
        throw new Problem(404, '资源不存在，请检查前端构建。');
    }

    response.writeHead(200, { 'Content-Type': mediaType });
    response.end(data);
}
