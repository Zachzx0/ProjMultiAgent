import { randomUUID } from 'node:crypto';
import type { Prompt, Question } from '../protocol/live';
import type { JsonMap } from './rpc';
import { string } from '../session-reader/record';
import { objects } from './capabilities';
import { HubFailure } from '../database/store';

interface ReplyTransport {
  answer(id: unknown, result: JsonMap): void;

  refuse(id: unknown): void;
}

interface Pending {
  id: unknown;

  prompt: Prompt;
}

function question(item: JsonMap): Question {

  const choices = [];

  for (const candidate of objects(item.options)) {
    choices.push(string(candidate.label));
  }

  return { id: string(item.id), question: string(item.question), choices, bSecret: Boolean(item.isSecret) };
}

export class Requests {
  private readonly pending = new Map<string, Pending>();

  private readonly client: ReplyTransport;

  public constructor(client: ReplyTransport) {

    this.client = client;
  }

  public list() {

    const prompts = [];

    for (const request of this.pending.values()) {
      prompts.push(request.prompt);
    }

    return prompts;
  }

  public receive(message: JsonMap, params: JsonMap, patch: string) {

    const prompt: Prompt = { key: randomUUID(), kind: 'approval', title: '', detail: '', questions: [] };
    const details = [params.cwd, params.command, params.reason, params.grantRoot, patch];
    const lines = [];

    for (const line of details) {
      if (string(line)) {
        lines.push(line);
      }
    }

    prompt.detail = lines.join('\n');

    if (message.method === 'item/commandExecution/requestApproval') {
      prompt.title = '确认执行命令';
    } else if (message.method === 'item/fileChange/requestApproval') {
      prompt.title = '确认文件变更';
    } else if (message.method === 'item/tool/requestUserInput') {
      prompt.title = '需要你补充信息';
      prompt.kind = 'input';
      prompt.questions = objects(params.questions).map(question);
    }

    if (prompt.title) {
      this.pending.set(prompt.key, { id: message.id, prompt });
    } else {
      this.client.refuse(message.id);
    }
  }

  public resolve(key: string, bAccept: boolean, answers: Record<string, string>) {

    const current = this.pending.get(key);

    if (!current) {
      throw new HubFailure('请求已处理或已失效');
    }

    if (current.prompt.kind === 'approval') {
      this.client.answer(current.id, { decision: bAccept ? 'accept' : 'decline' });
    } else {
      const values: Record<string, unknown> = Object.create(null);

      for (const item of current.prompt.questions) {
        const value = answers[item.id];

        if (!value) {
          throw new HubFailure('请填写所有问题');
        }

        values[item.id] = { answers: [value] };
      }

      this.client.answer(current.id, { answers: values });
    }

    this.pending.delete(key);
  }

  public forget(id: unknown) {

    for (const [key, current] of this.pending) {
      if (current.id === id) {
        this.pending.delete(key);
      }
    }
  }

  public clear() {

    this.pending.clear();
  }
}
