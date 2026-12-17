import { Component, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { Live, Prompt } from '../../packages/protocol/live';
import type { Owned } from './manager';
import type { Entry } from '../../packages/protocol/types';

export interface Outgoing {
  text: string;

  since: number;

  bAccepted: boolean;
}

interface Props extends Owned {
  messages: Entry[];

  outgoing?: Outgoing;

  live: Live;

  id: string;
}

export class LiveView extends Component<Props> {
  public override render() {

    const { live, outgoing, messages } = this.props;
    let preview = null;
    let output = live.output;

    if (outgoing) {
      if (!hasMessage(messages, 'user', outgoing.since)) {
        preview = <div className="outgoing">
          <div>{outgoing.text}</div>
          <small role="status">{outgoing.bAccepted ? '已提交' : '正在发送…'}</small>
        </div>;
      }

      if (!outgoing.bAccepted) {
        if (live.runtime === 'idle') {
          output = '';
        }
      }
    }

    if (output) {
      if (live.startedAt) {
        if (hasMessage(messages, 'assistant', live.startedAt, output)) {
          output = '';
        }
      }
    }

    const pending = [];
    const queue = [];

    for (const item of live.queue) {
      queue.push(<div className="queued" key={item.key}>
        <span>排队 · {item.preview}</span>
        <button className="bare" title="撤销排队" aria-label="撤销排队" onClick={this.cancel.bind(this, item.key)}><X size={14}/></button>
      </div>);
    }

    for (const prompt of live.prompts) {
      pending.push(this.prompt(prompt));
    }

    return <div className="live">
      {preview}
      {output && <div className="output" role="status">{output}</div>}
      {!output && live.runtime === 'running' && <div role="status">Codex 正在处理…</div>}
      {live.issue && <div className="issue">{live.issue}</div>}
      {queue}{pending}
    </div>;
  }

  private prompt(prompt: Prompt) {

    const items = [];

    for (const item of prompt.questions) {
      const options = [];

      for (const value of item.choices) {
        options.push(<option key={value} value={value}/>);
      }

      items.push(<label className="field" key={item.id}>{item.question}
        <input type={item.bSecret ? 'password' : 'text'} autoComplete="off" name={item.id} required list={'choices-' + item.id}/>
        <datalist id={'choices-' + item.id}>{options}</datalist></label>);
    }

    return <form className="approval" key={prompt.key} onSubmit={this.answer.bind(this, prompt.key)}>
      <strong>{prompt.title}</strong>
      {prompt.detail && <pre>{prompt.detail}</pre>}
      {items}
      <div className="actions">
        {prompt.kind === 'approval' && <button type="button" onClick={this.decline.bind(this, prompt.key)}>拒绝</button>}
        <button className="primary">{prompt.kind === 'approval' ? '仅允许本次' : '提交回答'}</button>
      </div>
    </form>;
  }

  private answer(key: string, event: FormEvent<HTMLFormElement>) {

    event.preventDefault();
    const answers = Object.fromEntries(new FormData(event.currentTarget));
    void this.action('local_answer', { key, answers, bAccept: true });
  }

  private decline(key: string) {

    void this.action('local_answer', { key, bAccept: false });
  }

  private cancel(key: string) {

    void this.action('local_cancel', { key });
  }

  private async action(name: string, input: object) {

    const { host, id } = this.props;

    try {
      await host.api.call(name, { id, ...input });
    } catch (error) {
      host.warn(error);
    }
  }
}

function hasMessage(messages: Entry[], role: string, since: number, content = '') {

  let bFound = false;

  for (const entry of messages) {
    if (entry.role !== role) {
      continue;
    }

    if (entry.time < since) {
      continue;
    }

    if (!content || entry.text.trim() === content.trim()) {
      bFound = true;
      break;
    }
  }

  return bFound;
}
