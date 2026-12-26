import type { ProjectResult } from '../../../packages/chatmanager/project';
import type { Controls } from './controls';

function waitForReply(resolve: () => void) {

  window.setTimeout(resolve, 180);
}

// 只在本窗口内持有未消费的确认。长查询轮询期间保留宿主心跳。
export class ProjectChannel {
  private readonly call: Controls['call'];

  private readonly cursor: string;

  private pending = '';

  private bClosed = false;

  public constructor(controls: Controls) {

    this.call = controls.call;
    this.cursor = controls.snapshot.library.focus.cursor;
  }

  public close() {

    if (this.bClosed) {
      return;
    }

    void this.discard();
    this.bClosed = true;
  }

  public async discard() {

    const token = this.pending;
    this.pending = '';

    if (token) {
      try {
        await this.send({ phase: 'dismiss', token });
      } catch {
        // 连接或焦点已改变时，后台已丢弃该窗口的预览。
      }
    }
  }

  public async request(data: Record<string, unknown>) {

    if (this.bClosed) {
      throw new Error('项目窗口已关闭。');
    }

    let result = await this.send(data);

    while (result.pending) {
      this.pending = result.pending;
      await new Promise<void>(waitForReply);

      if (this.bClosed) {
        break;
      }

      result = await this.send({ phase: 'poll', token: result.pending });
    }

    this.pending = result.pending ?? '';

    if (result.action) {
      this.pending = result.token ?? '';
    }

    if (this.bClosed) {
      await this.discard();
      throw new Error('项目窗口已关闭。');
    }

    return result;
  }

  private async send(data: Record<string, unknown>): Promise<ProjectResult> {

    const view = await this.call({ ...data, op: 'project', cursor: this.cursor });
    const response = view.lookup;

    if (!response || !response.project) {
      throw new Error('未收到项目查询结果，请重试。');
    }

    return response.project;
  }
}
