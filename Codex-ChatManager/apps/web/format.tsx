import { phases, runtimeNames } from '../../packages/workflow';

export function dateLabel(value: number) {

  let text = '未知';

  if (value) {
    const time = new Date(value);
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);

    if (time.toDateString() === today.toDateString()) {
      text = clockLabel(value);
    } else if (time.toDateString() === yesterday.toDateString()) {
      text = '昨天';
    } else {
      const year = time.getFullYear() === today.getFullYear() ? '' : time.getFullYear() + '/';
      text = year + (time.getMonth() + 1) + '/' + time.getDate();
    }
  }

  return text;
}

export function clockLabel(value: number) {

  return value ? new Date(value).toTimeString().slice(0, 5) : '未知';
}

export function fullTime(value: number) {

  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '未知';
}

export function facetName(key: string, value: string) {

  let name = value || '未知';

  if (key === 'phase') {
    name = phases[value] ?? '未设置';
  } else if (key === 'runtime') {
    name = runtimeNames[value] ?? '未知';
  }

  return name;
}

export function Phase({ value }: { value: string }) {

  return <span className={'phase p-' + value}>{facetName('phase', value)}</span>;
}

export function Runtime({ value, time }: { value: string; time: number }) {

  return <span className={'runtime r-' + value} title={'最近确认 · ' + fullTime(time)}>
    <i />{facetName('runtime', value)}
  </span>;
}

export function SessionTime({ value, label }: { value: number; label: string }) {

  const date = new Date(value);
  const year = date.getFullYear();
  const short = String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  const bCurrent = year === new Date().getFullYear();
  const full = label + ' · ' + fullTime(value);
  let display = <>未知</>;

  if (value) {
    display = <><span className={bCurrent ? 'current-year' : ''}>{year}-</span>{short} {clockLabel(value)}</>;
  }

  return <time title={full} aria-label={full}>{display}</time>;
}

export function isTemporaryWorkspace(value: string) {

  return /^(?:[a-z]:\/Users\/[^/]+\/AppData\/Local\/Temp|[a-z]:\/Windows\/Temp|\/tmp|\/var\/tmp)\//i.test(value.replaceAll('\\', '/'));
}

export function workspaceLabel(value: string) {

  const name = value.replace(/^VS Code · (.+) · [0-9a-f]{6}$/i, '$1');
  const parts = name.split(/[\\/]+/).filter(Boolean);
  return parts.at(-1) || value || '未知';
}

export function highlighted(text: string, query: string) {

  const start = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  let content = <>{text}</>;

  if (start >= 0) {
    const end = start + query.length;
    content = <>{text.slice(0, start)}<mark>{text.slice(start, end)}</mark>{text.slice(end)}</>;
  }

  return content;
}
