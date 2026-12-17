import { Component, type ChangeEvent } from 'react';
import { FileCode2, TextSelect, X } from 'lucide-react';
import type { WindowInfo, Selection } from '../../packages/protocol/bridge';
import type { Attachment } from '../../packages/protocol/live';
import type { Owned } from './manager';

interface Props extends Owned {
  bOwned: boolean;
}

interface State {
  windows: WindowInfo[];

  selected: string;

  reference?: Selection;
}

export class Editors extends Component<Props, State> {
  public override state: State = { windows: [], selected: '' };

  private timer?: number;

  private revision = 0;

  public override componentDidMount() {

    if (!this.props.host.api.bEmbedded) {
      void this.refresh();
      this.timer = window.setInterval(this.refresh.bind(this), 7000);
    }
  }

  public override componentWillUnmount() {

    window.clearInterval(this.timer);
  }

  public override render() {

    const { windows, selected, reference } = this.state;
    const options = [];

    for (const editor of windows) {
      options.push(<option key={editor.id} value={editor.id} title={editor.roots.join('\n')}>
        {editor.label} · {editor.id.slice(0, 8)}
      </option>);
    }

    return windows.length > 0 && <div className="ide">
      <div className="toolbar">
        <select value={selected} onChange={this.choose.bind(this)} aria-label="选择 VS Code 窗口">
          <option value="">选择 VS Code 窗口</option>{options}
        </select>
        {selected && <>
          <button className="bare" onClick={this.capture.bind(this, 'selection')}><TextSelect size={14}/>引用选区</button>
          <button className="bare" onClick={this.capture.bind(this, 'file')}><FileCode2 size={14}/>引用当前文件</button>
        </>}
      </div>
      {reference && <div className="editor-source">
        <div className="actions">
          <button className="bare grow" title="在所选窗口中打开" onClick={this.jump.bind(this)}>
            {reference.file} · 第 {reference.first}–{reference.last} 行{reference.bDirty && ' · 未保存'}
          </button>
          <button className="bare" aria-label="移除编辑器引用" onClick={this.clear.bind(this)}><X size={14}/></button>
        </div>
        <pre>{reference.text}</pre>
        {!this.props.bOwned && <p>当前会话只读，内容仅供预览。</p>}
      </div>}
    </div>;
  }

  public clear() {

    this.revision += 1;
    this.setState({ reference: undefined });
  }

  public attachments(): Attachment[] {

    const { reference } = this.state;
    const result: Attachment[] = [];

    if (reference) {
      const suffix = reference.bDirty ? ' · 未保存' : '';
      const name = reference.file + ':' + reference.first + '-' + reference.last + suffix;
      result.push({ name, body: reference.text, bImage: false });
    }

    return result;
  }

  private async refresh() {

    try {
      const { windows } = await this.props.host.api.call<{ windows: WindowInfo[] }>('local_windows');
      const { selected } = this.state;
      let bFound = false;

      for (const entry of windows) {
        if (entry.id === selected) {
          bFound = true;
          break;
        }
      }

      if (selected) {
        if (!bFound) {
          this.clear();
          this.setState({ selected: '' });
        }
      }

      this.setState({ windows });
    } catch {
      /* 保留已显示的快照，主连接会呈现断线状态。 */
    }
  }

  private choose(event: ChangeEvent<HTMLSelectElement>) {

    this.clear();
    this.setState({ selected: event.target.value });
  }

  private async capture(action: string) {

    const windowId = this.state.selected;
    this.clear();
    const revision = this.revision;

    try {
      const reference = await this.props.host.api.call<Selection>('local_reference', { windowId, action });

      if (revision === this.revision) {
        this.setState({ reference });
      }
    } catch (error) {
      this.props.host.warn(error);
    }
  }

  private async jump() {

    const { selected, reference } = this.state;

    if (reference) {
      try {
        await this.props.host.api.call('local_reference', {
          windowId: selected, action: 'jump', file: reference.file, line: reference.first,
        });
      } catch (error) {
        this.props.host.warn(error);
      }
    }
  }
}
