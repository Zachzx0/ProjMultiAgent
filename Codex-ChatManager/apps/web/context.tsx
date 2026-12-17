import { Component, createRef, type ChangeEvent } from 'react';
import { Paperclip, X } from 'lucide-react';
import type { Attachment, Capability } from '../../packages/protocol/live';
import type { Owned } from './manager';

interface Props extends Owned {
  caps: Capability;

  attachments: Attachment[];

  skills: string[];

  model: string;

  effort: string;

  permission: string;

  bPlan: boolean;

  bBusy: boolean;

  readFiles: (bReading: boolean) => void;

  chooseModel: (name: string) => void;

  chooseEffort: (value: string) => void;

  choosePermission: (value: string) => void;

  choosePlan: (bValue: boolean) => void;

  changeFiles: (files: Attachment[]) => void;

  changeSkills: (names: string[]) => void;

  insert: (text: string) => void;
}

function readImage(file: File) {

  const reader = new FileReader();
  const { promise, resolve, reject } = Promise.withResolvers<Event>();

  reader.addEventListener('load', resolve, { once: true });
  reader.addEventListener('error', reject, { once: true });
  reader.readAsDataURL(file);
  return promise.then(imageValue);
}

function imageValue(event: Event) {

  const reader = event.target as FileReader;
  return String(reader.result);
}

export class ContextBar extends Component<Props> {
  public override state = { bExpanded: false };

  private readonly input = createRef<HTMLInputElement>();

  private pending = Promise.resolve();

  private reading = 0;

  public async add(files: FileList) {

    if (!this.props.bBusy) {
      const selected = Array.from(files);
      this.reading += 1;
      this.props.readFiles(true);
      this.pending = this.pending.then(this.read.bind(this, selected));
      await this.pending;
      this.reading -= 1;

      if (!this.reading) {
        this.props.readFiles(false);
      }
    }
  }

  private async read(files: File[]) {

    const attachments = this.props.attachments.slice();

    try {
      for (const file of files) {
        if (attachments.length >= 8) {
          throw new Error('每条消息最多添加 8 个附件');
        }

        if (/^(?:auth\.json|\.env(?:\..*)?|.*\.(?:pem|pfx|key)|id_(?:rsa|ed25519))$/i.test(file.name)) {
          throw new Error('不能附加凭据或密钥文件');
        }

        const bImage = /^image\/(jpeg|png|webp|gif)$/.test(file.type);
        const limit = bImage ? 5000000 : 120000;

        if (file.size > limit) {
          throw new Error('单张图片不能超过 5 MB，文本附件不能超过 120 KB');
        }

        let body = '';

        if (bImage) {
          body = await readImage(file);
        } else {
          body = await file.text();

          if (body.includes('\u0000') || body.includes('\uFFFD')) {
            throw new Error('只支持 UTF-8 文本和常见图片格式');
          }
        }

        attachments.push({ name: file.name, body, bImage });
      }

      this.props.changeFiles(attachments);
    } catch (error) {
      this.props.host.warn(error);
    }
  }

  public pick() {

    if (this.input.current) {
      this.input.current.click();
    }
  }

  public expand() {

    this.setState({ bExpanded: !this.state.bExpanded });
  }

  public override render() {

    const { attachments, caps, skills, model, effort, permission, bPlan } = this.props;
    const files = [];
    const models = [];
    const efforts = [];

    for (const [index, file] of attachments.entries()) {
      files.push(<div key={index} className="reference">
        <details>
          <summary>{file.bImage && <img className="thumb" alt={'预览 ' + file.name} src={file.body}/>} {file.name}</summary>
          {file.bImage ? <img src={file.body} alt={file.name}/> : <pre>{file.body}</pre>}
        </details>
        <button className="bare" aria-label={'移除 ' + file.name} onClick={this.remove.bind(this, index)}><X size={14}/></button>
      </div>);
    }

    for (const name of skills) {
      files.push(<button className="selected-skill" key={name} onClick={this.unselect.bind(this, name)}>${name}<X size={13}/></button>);
    }

    for (const item of caps.models) {
      if (item.id !== caps.active) {
        const suffix = item.bImages === false ? ' · 仅文字' : '';
        models.push(<option key={item.id} value={item.id}>{item.id}{suffix}</option>);
      }

      if (item.id === (model || caps.active)) {
        for (const value of item.efforts) {
          efforts.push(<option key={value} value={value}>{value}</option>);
        }
      }
    }

    return <>
      {files.length > 0 && <div className="references">{files}</div>}
      <div className="toolbar">
        <input hidden multiple type="file" ref={this.input} onChange={this.upload.bind(this)} aria-label="选择附件"/>
        <button className="bare" aria-label="添加附件" disabled={this.props.bBusy} title="选择附件、拖放或 Ctrl+V 粘贴图片" onClick={this.pick.bind(this)}><Paperclip size={15}/></button>
        <button className="bare" title="快捷命令" onClick={this.expand.bind(this)}>/ 命令</button>
        <select aria-label="模型" value={model} onChange={this.setModel.bind(this)}>
          <option value="">{caps.active || '当前模型'}</option>{models}
        </select>
        {efforts.length > 0 && <select aria-label="推理强度" value={effort} onChange={this.setEffort.bind(this)}>
          <option value="">默认推理</option>{efforts}
        </select>}
        <label>审批权限
          <select aria-label="审批权限" value={permission} disabled={this.props.bBusy}
            title="适用于下一轮发送或排队，追加消息沿用当前轮权限" onChange={this.setPermission.bind(this)}>
            <option value="read">只读 · 按需询问</option>
            <option value="write">可写工作区 · 按需询问</option>
            <option value="restricted">可写工作区 · 非信任命令询问</option>
            <option value="full">Full Access</option>
          </select>
        </label>
        {caps.bPlan && <label><input type="checkbox" checked={bPlan} onChange={this.setPlan.bind(this)}/>计划模式</label>}
      </div>
      {permission === 'full' && <div className="permission-warning" role="alert">
        Full Access 将允许下一轮访问工作区外的文件、联网并执行命令，无需逐次审批。当前运行中的任务权限不变。
      </div>}
      {this.state.bExpanded && this.commands()}
    </>;
  }

  private commands() {

    const { caps } = this.props;
    const skills = [];
    const tools = [];

    for (const skill of caps.skills) {
      skills.push(<button className="chip" key={skill} onClick={this.select.bind(this, skill)}>{skill}</button>);
    }

    for (const tool of caps.tools) {
      tools.push(<button className="chip" key={tool} onClick={this.tool.bind(this, tool)}>{tool}</button>);
    }

    return <div className="commands">
      <button className="bare" onClick={this.pick.bind(this)}>@ 引用文件</button>
      <button className="bare" onClick={this.status.bind(this)}>/status 查看会话</button>
      {caps.bPlan && <button className="bare" onClick={this.plan.bind(this)}>/plan 切换计划模式</button>}
      <details><summary>技能 · {skills.length}</summary><div className="chips">{skills}</div></details>
      <details><summary>可引用的 MCP 工具 · {tools.length}</summary><div className="chips">{tools}</div></details>
    </div>;
  }

  private async upload(event: ChangeEvent<HTMLInputElement>) {

    const target = event.currentTarget;

    if (target.files) {
      await this.add(target.files);
    }

    target.value = '';
  }

  private remove(index: number) {

    const files = this.props.attachments.slice();
    files.splice(index, 1);
    this.props.changeFiles(files);
  }

  private select(name: string) {

    this.props.changeSkills([...new Set([...this.props.skills, name])]);
    this.expand();
  }

  private unselect(name: string) {

    const skills = new Set(this.props.skills);
    skills.delete(name);
    this.props.changeSkills([...skills]);
  }

  private tool(tool: string) {

    this.props.insert('请使用工具 ' + tool + ' ');
    this.expand();
  }

  private status() {

    const { host } = this.props;

    if (host.state.detail) {
      host.open('info', host.state.detail.session);
    }

    this.expand();
  }

  private plan() {

    this.props.choosePlan(!this.props.bPlan);
    this.expand();
  }

  private setModel(event: ChangeEvent<HTMLSelectElement>) {

    this.props.chooseModel(event.target.value);
  }

  private setEffort(event: ChangeEvent<HTMLSelectElement>) {

    this.props.chooseEffort(event.target.value);
  }

  private setPermission(event: ChangeEvent<HTMLSelectElement>) {

    this.props.choosePermission(event.target.value);
  }

  private setPlan(event: ChangeEvent<HTMLInputElement>) {

    this.props.choosePlan(event.target.checked);
  }
}
