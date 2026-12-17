export const phases: Record<string, string> = {
  Discussing: '讨论中',
  Planning: '计划中',
  Executing: '执行中',
  Completed: '已完成',
  Closed: '结束',
  Abandoned: '废弃',
};

export const transitions: Readonly<Record<string, readonly string[]>> = {
  Discussing: ['Planning', 'Abandoned'],
  Planning: ['Executing', 'Abandoned'],
  Executing: ['Completed', 'Abandoned'],
  Completed: ['Planning', 'Closed'],
  Closed: [],
  Abandoned: [],
};

export const runtimeNames: Record<string, string> = {
  unknown: '未知', idle: '空闲', running: '运行中', approval: '等待审批', input: '等待输入', error: '失败', terminated: '已终止',
};

export function nextPhases(current: string) {

  let options: readonly string[] = [];

  if (!current) {
    options = Object.keys(phases);
  } else if (Object.hasOwn(transitions, current)) {
    options = transitions[current];
  }

  return options;
}

export function canMove(current: string, next: string) {

  return nextPhases(current).includes(next);
}

export interface Workflow {
  id: string;

  phase: string;

  iteration: number;

  version: number;

  changed: number;
}

export interface Change {
  id: string;

  phase: string;

  requestId: string;

  expectedVersion: number;

  reason: string;
}

export function advance(current: Workflow, change: Change, now: number) {

  if (!canMove(current.phase, change.phase)) {
    throw new Error('不允许的任务阶段变更');
  }

  let iteration = Math.max(1, current.iteration);

  if (current.phase === 'Completed') {
    if (change.phase === 'Planning') {
      iteration += 1;
    }
  }

  return { id: current.id, phase: change.phase, iteration, version: current.version + 1, changed: now };
}
