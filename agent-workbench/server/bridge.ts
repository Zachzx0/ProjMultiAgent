import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { Problem } from './problem.js';

const prefix = '/bridge/v1';
const routes = new Set([
    'POST /api/service/restart',
    'GET /api/health', 'GET /api/events', 'GET /api/execution', 'GET /api/cli', 'GET /api/cli/receipt',
    'GET /api/settings', 'GET /api/tasks', 'PUT /api/settings', 'POST /api/tasks', 'POST /api/directory',
    'POST /api/project/profile', 'POST /api/project/save', 'POST /api/project/analyze',
    'POST /api/cli/scan', 'POST /api/cli/save', 'POST /api/cli/suggest', 'POST /api/cli/remove',
    'POST /api/cli/check', 'POST /api/cli/verify', 'POST /api/cli/pair', 'POST /api/cli/assist'
]);
const taskRoutes = [
    /^GET \/api\/tasks\/[\w-]+(?:\/stream)?$/,
    /^PUT \/api\/(?:drafts|tasks)\/[\w-]+$/,
    /^POST \/api\/tasks\/[\w-]+\/(?:agents|retry|execute|instruct|git|interrupt|notes)$/
];

function isAllowed(route: string): boolean {

    let bAllowed = routes.has(route);

    for (const pattern of taskRoutes) {
        if (pattern.test(route)) {
            bAllowed = true;
            break;
        }
    }

    return bAllowed;
}

function checkCredential(request: IncomingMessage, token: string): void {

    if (request.headers.origin !== undefined) {
        throw new Problem(403, '禁止从网页访问插件接口。');
    }

    if (request.headers['sec-fetch-site'] !== undefined) {
        throw new Problem(403, '禁止浏览器访问插件接口。');
    }

    const credentials = request.headersDistinct.authorization ?? [];
    const expected = Buffer.from('Bearer ' + token);
    const actual = Buffer.from(credentials[0] ?? '');
    let bValid = false;

    if (credentials.length === 1) {
        if (actual.length === expected.length) {
            bValid = timingSafeEqual(actual, expected);
        }
    }

    if (!bValid) {
        throw new Problem(401, '插件凭据无效。');
    }
}

export function bridgePath(request: IncomingMessage, url: string, token: string): string {

    if (!token) {
        throw new Problem(404, '插件接口未启用。');
    }

    checkCredential(request, token);

    if (!url.startsWith(prefix + '/')) {
        throw new Problem(404, '插件接口不存在。');
    }

    const path = url.slice(prefix.length);
    const route = request.method + ' ' + path;

    if (!isAllowed(route)) {
        throw new Problem(404, '插件接口不存在。');
    }

    // 保留仅限插件的路径前缀，避免与网页接口混用。
    const bBridgeOnly =    route === 'GET /api/health'
                       ||  route === 'POST /api/service/restart';

    return bBridgeOnly ? url : path;
}
