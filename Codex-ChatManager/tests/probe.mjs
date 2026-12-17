import { strict as assert } from 'node:assert';
import { pathToFileURL } from 'node:url';
import { openBrowser } from './edge.mjs';

const browser = await openBrowser();

try {
  for (const width of [1280, 380]) {
    const page = await browser.newPage({ viewport: { width, height: 760 } });
    await page.goto(pathToFileURL('.sandbox/installed.html').href);
    assert.equal(await page.getByRole('button').count(), 2);
    await page.getByText('服务器 · 接口验证').click();
    await page.getByText('接口返回两条模拟记录。').waitFor();
    await page.getByText('客户端 · 交互验证').click();
    await page.getByText('共享目录中的会话可以从两个工作区进入。').waitFor();
    console.log('M0 passed', browser.version(), width);
    await page.close();
  }
} finally {
  await browser.close();
}
