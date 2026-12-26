import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// 只读取指定验收目录的事件编号和来源。不建立客户端连接，避免影响在线数量。
const project = realpathSync.native('.sandbox/cm-review/ChatManager-双端验收');
const directory = process.env.CHATMANAGER_HOME ?? join(process.env.LOCALAPPDATA, 'ChatManager', 'phase1');
const db = new DatabaseSync(join(directory, 'workspace.sqlite'), { readOnly: true });

try {
  const summary = db.prepare('SELECT id,approved,lastChange FROM projects WHERE path=?').get(project);

  if (summary) {
    const rows = db.prepare(`
      SELECT revision,author,kind,substr(id,1,8) AS id,substr(topic,1,8) AS topic,
             substr(target,1,8) AS target,result,time FROM events WHERE project=? ORDER BY revision DESC LIMIT 15
    `).all(summary.id);
    console.log('Project', summary.id.slice(0, 8), 'desktop approved', summary.approved, summary.lastChange);
    console.table(rows);
  } else {
    console.log('验收目录尚未连接。');
  }
} finally {
  db.close();
}
