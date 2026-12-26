import type { Snapshot, View } from '../../../packages/chatmanager/protocol';
import type { Decision, NodeInfo, Summary, Task } from '../../../packages/chatmanager/records';

export interface WindowSpec {
  kind: string;

  book?: Summary;

  node?: NodeInfo;

  decision?: Decision;

  task?: Task;

  stage?: string;

  target?: string;

  quote?: string;

  cite?: (text: string) => void;
}

export interface Controls {
  snapshot: Snapshot;

  call: (input: Record<string, unknown>) => Promise<View>;

  open: (kind: string, spec: Partial<WindowSpec>) => void;

  navigate: (book: string, session: string, message: string) => void;
}

export function dateText(time: number) {

  return new Date(time).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

export function timeText(time: number) {

  const now = new Date();
  const stamp = new Date(time);
  let result = dateText(time).slice(5, 10);

  if (now.toDateString() === stamp.toDateString()) {
    result = dateText(time).slice(-5);
  }

  return result;
}

export function sessionClass(stage: string) {

  let name = 'talk';

  if (stage === '计划') {
    name = 'plan';
  } else if (stage === '执行') {
    name = 'run';
  }

  return name;
}

export function trimmedSelection(container: Element) {

  const selection = window.getSelection();
  let text = '';

  if (selection) {
    if (container.contains(selection.anchorNode) && container.contains(selection.focusNode)) {
      text = selection.toString().trim();
    }
  }

  return text;
}

export function switchMember(values: string[], key: string) {

  const next = [...values];
  const index = next.indexOf(key);

  if (index < 0) {
    next.push(key);
  } else {
    next.splice(index, 1);
  }

  return next;
}
