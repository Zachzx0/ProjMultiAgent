import type { Entry } from '../protocol/types';
import type { Store } from './store';

const sensitive = /(?:\b(?:sk-|gh[pousr]_|xox[baprs]-)[\w-]{8,}|(?:authorization|password|api[_-]?key|secret|token|密码)\s*["']?\s*[:=]\s*["']?(?:bearer\s+)?[^\s"',}]{3,}|-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----)/gi;

export function markdown(store: Store, id: string, offset: number, limit: number, bConfirmed: boolean) {

  store.requireSession(id);
  const { title } = store.get<{ title: string }>('SELECT title FROM cards WHERE id=?', id);
  const { count } = store.get<{ count: number }>('SELECT count(*) count FROM message_index WHERE id=?', id);
  const messages = store.all<Entry>('SELECT * FROM message_index WHERE id=? ORDER BY seq LIMIT ? OFFSET ?', id, limit, offset);
  const parts = offset === 0 ? ['# ' + title + '\n\n' + id + '\n'] : [];

  for (const entry of messages) {
    const time = entry.time ? new Date(entry.time).toISOString() : '未知时间';
    let body = entry.text;

    if (!['user', 'assistant'].includes(entry.role)) {
      const fence = (body.match(/`{3,}/g) ?? []).sort(longest)[0] ?? '``';
      body = fence + '`\n' + body + '\n' + fence + '`';
    }

    parts.push('## ' + entry.role + ' · ' + time + '\n\n' + body + '\n');
  }

  const text = parts.join('\n');
  const riskCount = Array.from(text.matchAll(sensitive)).length;
  const output = bConfirmed ? text : text.replace(sensitive, '[已遮盖]');
  return { markdown: output, riskCount, total: count, next: offset + messages.length, bMore: offset + messages.length < count };
}

function longest(left: string, right: string) {

  return right.length - left.length;
}
