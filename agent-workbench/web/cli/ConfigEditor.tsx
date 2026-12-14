import { Component, type ChangeEvent, type FormEvent, type ReactElement } from 'react';
import { ExternalLink, Plus, Sparkles, WandSparkles, X } from 'lucide-react';
import { agentName, type CliConfig, type CliEntry, type CliModel, type CliProposal, type CliTemplate } from '../../shared/cli';
import { modelOptions, post, type Run } from './operations';

interface EditorProps {
    config: CliConfig;

    templates: CliTemplate[];

    entries: CliEntry[];

    run: Run;

    dirty: () => void;

    submit: (config: CliConfig) => void;

    back: () => void;
}

function argumentsList(value: string): string[] {

    const args: string[] = [];

    for (const line of value.split('\n')) {
        if (line.trim()) {
            args.push(line.trim());
        }
    }

    return args;
}

function templateOption(template: CliTemplate): ReactElement {

    return <option key={template.key} value={template.key}>{template.name}</option>;
}

function option([value, label]: [string, string]): ReactElement {

    return <option key={value} value={value}>{label}</option>;
}

export class ConfigEditor extends Component<EditorProps> {
    private bNameChosen = Boolean(this.props.config.id);

    public state = {
        config: this.props.config,
        query: '',
        assistant: '',
        suggestion: '',
        versionArgs: this.props.config.versionArgs.join('\n'),
        helpArgs: this.props.config.helpArgs.join('\n'),
        runArgs: this.props.config.runArgs.join('\n'),
        resumeArgs: this.props.config.resumeArgs.join('\n')
    };

    private query(event: ChangeEvent<HTMLInputElement>): void {

        this.setState({ query: event.target.value });
    }

    private assistant(event: ChangeEvent<HTMLSelectElement>): void {

        this.setState({ assistant: event.target.value });
    }

    private update(fields: Partial<CliConfig>): void {

        this.props.dirty();
        this.setState({ config: { ...this.state.config, ...fields } });
    }

    private apply(proposal: CliProposal): void {

        const { id, revision } = this.props.config;
        const config = { ...proposal.config, id, revision };
        const current = this.state.config;

        if (this.bNameChosen) {
            config.name = current.name;
        }

        const models: CliModel[] = [];

        for (const model of config.models) {
            const saved = agentName(current, model);
            models.push(saved ? { ...model, agentName: saved } : model);
        }

        config.models = models;

        this.props.dirty();
        this.setState({
            config,
            suggestion: proposal.message,
            versionArgs: config.versionArgs.join('\n'),
            helpArgs: config.helpArgs.join('\n'),
            runArgs: config.runArgs.join('\n'),
            resumeArgs: config.resumeArgs.join('\n')
        });
    }

    private async propose(bAssist: boolean, signal: AbortSignal): Promise<void> {

        const { query, assistant } = this.state;
        let proposal: CliProposal;

        if (bAssist) {
            proposal = await post('assist', { query, choice: JSON.parse(assistant) }, signal);
        } else {
            proposal = await post('suggest', { query }, signal);
        }

        this.apply(proposal);
    }

    private generate(bAssist: boolean): void {

        const label = bAssist ? '正在调用模型生成配置草稿…' : '正在查找匹配的模板…';
        this.props.run(label, this.propose.bind(this, bAssist));
    }

    private template(event: ChangeEvent<HTMLSelectElement>): void {

        const { config } = this.state;

        for (const item of this.props.templates) {
            if (item.key === event.target.value) {
                const draft = { ...item.config, executable: config.executable };

                if (config.models.length) {
                    draft.models = config.models;
                }

                this.apply({ config: draft, message: '已更新参数和输出格式，请核对文件路径及模型。' });
                break;
            }
        }
    }

    private format(event: ChangeEvent<HTMLSelectElement>): void {

        this.update({ format: event.target.value });
    }

    private field(event: ChangeEvent<HTMLInputElement>): void {

        const { name, value } = event.target;

        if (name === 'name') {
            this.bNameChosen = value.trim().length > 0;
        }

        this.update({ [name]: value });
    }

    private args(event: ChangeEvent<HTMLTextAreaElement>): void {

        const { name, value } = event.target;
        this.props.dirty();
        this.setState({ [name]: value });
    }

    private addModel(): void {

        this.update({ models: [...this.state.config.models, { provider: '', model: '' }] });
    }

    private removeModel(index: number): void {

        const models = [...this.state.config.models];
        models.splice(index, 1);
        this.update({ models });
    }

    private editModel(index: number, event: ChangeEvent<HTMLInputElement>): void {

        const models = [...this.state.config.models];
        const { name, value } = event.target;
        models[index] = { ...models[index], [name]: value };
        this.update({ models });
    }

    private isAutomaticDsh(): boolean {

        const { config } = this.state;

        return config.template === 'dsh' && config.format === 'dsh';
    }

    private save(event: FormEvent<HTMLFormElement>): void {

        event.preventDefault();
        const { config, versionArgs, helpArgs, runArgs, resumeArgs } = this.state;

        if (this.isAutomaticDsh()) {
            this.props.submit(config);
        } else {
            this.props.submit({
                ...config,
                versionArgs: argumentsList(versionArgs),
                helpArgs: argumentsList(helpArgs),
                runArgs: argumentsList(runArgs),
                resumeArgs: argumentsList(resumeArgs)
            });
        }
    }

    private model(bAutomaticDsh: boolean, item: CliModel, index: number): ReactElement {

        return <div className="cli-agent-row" key={index}>
            <input name="agentName" aria-label={'Agent 名称 ' + (index + 1)} maxLength={60}
                placeholder="Agent 名称（选填）" value={item.agentName ?? ''} onChange={this.editModel.bind(this, index)} />
            <input name="provider" aria-label={'服务商 ' + (index + 1)} placeholder="服务商" required
                readOnly={bAutomaticDsh} value={item.provider} onChange={this.editModel.bind(this, index)} />
            <input name="model" aria-label={'模型 ' + (index + 1)} placeholder="模型标识" required
                readOnly={bAutomaticDsh} value={item.model} onChange={this.editModel.bind(this, index)} />
            {!bAutomaticDsh && <button type="button" className="icon" aria-label={'移除模型 ' + (index + 1)}
                onClick={this.removeModel.bind(this, index)}><X size={16} /></button>}
        </div>;
    }

    private suggestion(): ReactElement {

        const { query, assistant, suggestion } = this.state;
        const options = modelOptions(this.props.entries);
        const bEmpty = !query.trim();
        let bUnavailable = bEmpty;

        if (!bUnavailable) {
            bUnavailable = !assistant;
        }

        return <section className="cli-suggest">
            <div className="cli-inputs">
                <input aria-label="名称或路径" value={query} onChange={this.query.bind(this)}
                    placeholder="名称或路径，例如 codex" />
                <button className="secondary" disabled={bEmpty} onClick={this.generate.bind(this, false)}>
                    <WandSparkles size={15} />模板填充
                </button>
            </div>
            <div className="cli-inputs">
                <select aria-label="配置模型" value={assistant} onChange={this.assistant.bind(this)}>
                    <option value="">{options.size ? '选择用于配置的模型' : '先在其他 CLI 中添加模型'}</option>
                    {[...options].map(option)}
                </select>
                <button className="secondary" disabled={bUnavailable} onClick={this.generate.bind(this, true)}>
                    <Sparkles size={15} />AI 自动配置
                </button>
            </div>
            <p>填充会保留手动填写的 CLI 名称和匹配模型的 Agent 名称。AI 调用会消耗额度，请勿输入密钥。</p>
            {suggestion && <strong role="status">{suggestion}</strong>}
        </section>;
    }

    private arguments(): ReactElement {

        const { config, versionArgs, helpArgs, runArgs, resumeArgs } = this.state;
        let docs = '';

        for (const item of this.props.templates) {
            if (item.key === config.template) {
                docs = item.docs;
            }
        }

        return <section>
            <div className="cli-line">
                <h3>调用参数</h3>
                {docs && <a href={docs} target="_blank" rel="noreferrer">官方文档 <ExternalLink size={13} /></a>}
            </div>
            <p className="cli-tip">每行一个参数。运行时必须用 {'{model}'} 指定模型，{'{provider}'} 指定服务商，恢复时需加 {'{session}'}。
                省略 {'{prompt}'} 时通过标准输入传入提示词。</p>
            <div className="cli-grid">
                <label>版本参数<textarea name="versionArgs" value={versionArgs} spellCheck={false} required
                    rows={2} onChange={this.args.bind(this)} /></label>
                <label>帮助参数<textarea name="helpArgs" value={helpArgs} spellCheck={false} required
                    rows={2} onChange={this.args.bind(this)} /></label>
                <label>运行参数<textarea name="runArgs" value={runArgs} spellCheck={false}
                    rows={6} onChange={this.args.bind(this)} /></label>
                <label>恢复参数<textarea name="resumeArgs" value={resumeArgs} spellCheck={false}
                    rows={6} onChange={this.args.bind(this)} /></label>
            </div>
        </section>;
    }

    public render(): ReactElement {

        const { config } = this.state;
        const bAutomaticDsh = this.isAutomaticDsh();
        const automaticTip = '仅改名会保留验证记录。修改可执行文件后需要重新验证。';
        const manualTip = '仅改名会保留验证记录。修改程序、参数或模型后需要重新验证。';
        const editTip = bAutomaticDsh ? automaticTip : manualTip;
        let modelTip = '';

        if (bAutomaticDsh) {
            modelTip = '工作台从 DeepSeek Harness 读取默认模型。请在 DeepSeek Harness 中设置默认模型，再回到工作台扫描本机。';
        } else if (config.template === 'antigravity') {
            modelTip = '保存后点击「扫描本机」即可补齐 Antigravity 模型。Agent 名称默认使用模型显示名，改名仅在工作台内生效。';
        } else if (config.models.length === 0) {
            modelTip = '可稍后绑定模型，保存后再进行验证。';
        }

        return <>
            <h3>{config.id ? '编辑 CLI' : '新增 CLI'}</h3>
            {!bAutomaticDsh && this.suggestion()}
            <form onSubmit={this.save.bind(this)}>
                <div className="cli-grid">
                    <label>CLI 名称<input name="name" required maxLength={120} placeholder="例如，团队开发环境"
                        value={config.name} onChange={this.field.bind(this)} /></label>
                    {!bAutomaticDsh && <label>内置模板<select value={config.template} onChange={this.template.bind(this)}>
                        {this.props.templates.map(templateOption)}
                    </select></label>}
                    <label>可执行文件<input name="executable" required placeholder=".exe 或 .cmd 的本机绝对路径"
                        value={config.executable} onChange={this.field.bind(this)} /></label>
                    {!bAutomaticDsh && <label>输出格式<select value={config.format} onChange={this.format.bind(this)}>
                        <option value="text">纯文本</option>
                        <option value="json">JSON</option>
                        <option value="codex">Codex</option>
                        <option value="claude">Claude</option>
                        <option value="gemini">Gemini</option>
                    </select></label>}
                </div>
                <section>
                    <div className="cli-line">
                        <h3>Agent 名称与模型 <span>{config.models.length}</span></h3>
                        {!bAutomaticDsh && <button className="cli-action" type="button" onClick={this.addModel.bind(this)}>
                            <Plus size={15} />添加模型
                        </button>}
                    </div>
                    {modelTip && <p className="cli-tip">{modelTip}</p>}
                    {config.models.length > 0 && <p className="cli-tip">
                        可为每个模型起名，例如「方案审核员」。留空时使用 CLI 名称和模型标识。
                    </p>}
                    {config.models.length > 0 && <div className="cli-agent-head" aria-hidden="true">
                        <span>Agent 名称（选填）</span><span>服务商</span><span>模型标识</span>
                    </div>}
                    {config.models.map(this.model.bind(this, bAutomaticDsh))}
                </section>
                {!bAutomaticDsh && this.arguments()}
                {config.id && <p className="cli-tip">{editTip}</p>}
                <footer className="actions">
                    <button type="button" className="secondary" onClick={this.props.back}>取消</button>
                    <button className="primary">保存配置</button>
                </footer>
            </form>
        </>;
    }
}
