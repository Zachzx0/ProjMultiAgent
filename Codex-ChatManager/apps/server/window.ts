import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { HubFailure } from '../../packages/database/store';

interface Browser {
  executable: string;

  argument: string;
}

function windowsBrowser(url: string): Browser {

  const paths = [
    join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
    join(process.env.ProgramFiles || 'C:/Program Files', 'Microsoft/Edge/Application/msedge.exe'),
    join(process.env.ProgramFiles || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
  ];
  let command = { executable: 'explorer.exe', argument: url };

  for (const executable of paths) {
    if (existsSync(executable)) {
      command = { executable, argument: '--app=' + url };
      break;
    }
  }

  return command;
}

export async function openWindow(url: string, session = '') {

  const target = new URL(url);

  if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1') {
    throw new HubFailure('仅支持打开本机 Hub 窗口。');
  }

  if (session) {
    target.hash += '?session=' + encodeURIComponent(session);
  }

  const executable = process.platform === 'darwin' ? 'open' : 'xdg-open';
  let command = { executable, argument: target.href };

  if (process.platform === 'win32') {
    command = windowsBrowser(target.href);
  }

  try {
    const browser = spawn(command.executable, [command.argument], { windowsHide: false, stdio: 'ignore' });
    await once(browser, 'spawn');
    browser.unref();
  } catch {
    throw new HubFailure('无法打开本机窗口，请用启动目录中的 Start-Hub.cmd。');
  }
}
