import { openWindow } from './window';
import { serveMcp } from './mcp';
import { Hub } from './hub';
import { WebService } from './web';
import { options } from './options';
import { maintain } from './maintenance';
import { HubFailure } from '../../packages/database/store';

function manualOpen() {

  console.error('请在浏览器中打开上方完整链接。');
}

async function start() {

  if (process.argv.includes('--web')) {
    const hub = new Hub(options(process.argv.includes('--demo')));
    const server = new WebService(hub);
    const url = await server.listen(Number(process.env.CODEX_HUB_PORT ?? 0));
    console.log('Codex Hub 仅限本机使用，请勿分享本次启动链接。\n' + url);

    if (process.argv.includes('--open')) {
      await openWindow(url).catch(manualOpen);
    }

    process.once('SIGINT', server.close.bind(server));
    process.once('SIGTERM', server.close.bind(server));

    if (process.argv.includes('--test-stdio')) {
      process.stdin.once('end', server.close.bind(server));
      process.stdin.resume();
    }
  } else if (['--backup', '--restore', '--repair-index', '--check', '--data-dir'].includes(process.argv[2])) {
    maintain(process.argv[2], process.argv[3]);
  } else {
    await serveMcp();
  }
}

function reportFailure(error: unknown) {

  if (error instanceof HubFailure) {
    console.error(error.message);
  } else {
    console.error('Codex Hub 启动失败，请检查 Node.js 版本、数据目录、端口和数据库版本。');
  }

  process.exitCode = 1;
}

void start().catch(reportFailure);
