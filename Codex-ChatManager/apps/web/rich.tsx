import { Component, createRef, type ReactNode, type ComponentProps, type JSX, type PropsWithChildren } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import hljs from 'highlight.js/lib/common';
import 'katex/dist/katex.min.css';
import { Check, Copy } from 'lucide-react';
import type { Entry } from '../../packages/protocol/types';
import { highlighted } from './format';

export const roleLabels: Record<string, string> = {
  command: '运行命令', tool: '工具结果', change: '文件变更', diff: '代码变更', plan: '计划', agent: '子会话',
};

class CodeBlock extends Component<PropsWithChildren> {
  public override state = { bCopied: false };

  private readonly block = createRef<HTMLPreElement>();

  public override componentDidMount() {

    const element = this.block.current;

    if (element) {
      const code = element.querySelector('code');

      if (code) {
        if ((code.textContent ?? '').length < 60000) {
          hljs.highlightElement(code);
        }
      }
    }
  }

  public override render() {

    return <div className="code">
      <button className="bare" aria-label="复制代码" title="复制代码" onClick={this.copy.bind(this)}>
        {this.state.bCopied ? <Check size={16}/> : <Copy size={16}/>}
      </button>
      <pre ref={this.block}>{this.props.children}</pre>
    </div>;
  }

  private async copy() {

    if (this.block.current) {
      try {
        await navigator.clipboard.writeText(this.block.current.innerText);
        this.setState({ bCopied: true });
        window.setTimeout(this.reset.bind(this), 1800);
      } catch {
        const range = document.createRange();
        range.selectNodeContents(this.block.current);
        const selection = window.getSelection();

        if (selection) {
          selection.removeAllRanges();
          selection.addRange(range);
        }
      }
    }
  }

  private reset() {

    this.setState({ bCopied: false });
  }
}

function safeUrl(value: string) {

  let result = '';

  if (/^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(value)) {
    result = value;
  } else if (/^https?:\/\//i.test(value)) {
    result = value;
  }

  return result;
}

function safeImage(props: ComponentProps<'img'>) {

  let view: JSX.Element = <span>[图片 · 已阻止远程加载]</span>;

  if (typeof props.src === 'string') {
    if (props.src.startsWith('data:image/')) {
      view = <img loading="lazy" alt={props.alt ?? '附件'} src={props.src} />;
    }
  }

  return view;
}

function safeLink({ href, children }: { href?: string; children?: ReactNode }) {

  let view = <span>{children}</span>;

  if (href) {
    if (/^https?:\/\//i.test(href)) {
      view = <a href={href} title={href} target="_blank" rel="noopener noreferrer">{children}</a>;
    }
  }

  return view;
}

const parts = { pre: CodeBlock, img: safeImage, a: safeLink };

function formatted(text: string, query: string) {

  let view: JSX.Element;

  if (query) {
    view = <div className="literal">{highlighted(text, query)}</div>;
  } else if (text.length > 160000) {
    view = <div className="literal">{text}</div>;
  } else {
    view = <Markdown components={parts} remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[[rehypeKatex, { trust: false, maxExpand: 250, maxSize: 20, throwOnError: false }]]}
      skipHtml urlTransform={safeUrl}>{text}</Markdown>;
  }

  return view;
}

// Codex 的图片记录可能比正文长得多，先分离本地图片再处理 Markdown 和长文本。
function userContent(text: string, query: string) {

  const chunks = [];
  const images = /!\[图片\]\((data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+)\)/gi;
  let offset = 0;

  for (const match of text.matchAll(images)) {
    const before = text.slice(offset, match.index);

    if (before.trim()) {
      chunks.push(<div key={'text-' + offset}>{formatted(before, query)}</div>);
    }

    chunks.push(<img key={'image-' + match.index} loading="lazy" src={match[1]} alt="会话图片"/>);
    offset = match.index + match[0].length;
  }

  if (offset < text.length) {
    chunks.push(<div key={'text-' + offset}>{formatted(text.slice(offset), query)}</div>);
  }

  return <>{chunks}</>;
}

export function Rich({ entry, query }: { entry: Entry; query: string }) {

  const text = entry.text;
  let view: JSX.Element;

  if (Object.hasOwn(roleLabels, entry.role)) {
    view = <details open={Boolean(query)}><summary>{roleLabels[entry.role]}</summary><pre>{highlighted(text, query)}</pre></details>;
  } else if (entry.role === 'user') {
    view = userContent(text, query);
  } else {
    view = formatted(text, query);
  }

  return view;
}
