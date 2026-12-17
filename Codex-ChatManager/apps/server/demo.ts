import { Store } from '../../packages/database/store';
import { blankSession } from '../../packages/protocol/types';
import { Organizer } from '../../packages/database/organize';

const examples = [
  ['共享目录的会话同步', 'Shared', 'VS Code', 'Executing', '检查两个工作区的状态是否一致', '同步'],
  ['梳理登录页的交互细节', 'Client', '桌面端', 'Planning', '保留键盘焦点，错误提示放到输入框下方。', '设计'],
  ['会话列表的搜索优化', 'Server', '命令行', 'Completed', '中文短词和文件名的检索用例都已通过。', '检索'],
  ['排查资源加载延迟', 'Client', 'VS Code', 'Discussing', '先核对首屏资源的体积和加载顺序。', '性能'],
  ['整理接口变更记录', 'Server', '桌面端', '', '补充了请求字段和兼容版本说明。', '文档'],
  ['引导流程与状态机', 'Shared', '命令行', 'Planning', '明天从首次登录的流程继续验证。', '设计'],
  ['修复构建缓存', 'Client', 'VS Code', 'Closed', '全量构建和增量构建均已确认。', '构建'],
  ['数据库迁移演练', 'Server', '命令行', 'Completed', '已完成一次备份与恢复。', '数据'],
  ['图标资源整理', 'Client', '桌面端', 'Abandoned', '保留现有图标，关闭备选方案。', '设计'],
  ['旧版本发布清单', 'Shared', '桌面端', 'Closed', '版本已归档。', '发布'],
  ['子会话 · 逐条检查', 'Shared', '命令行', '', '检查两个窗口的目录映射。', '同步'],
];

const conversation = [
  ['user', '客户端和服务器都引用了 Shared。改一次会话状态，两个工作区能同步看到吗？'],
  ['assistant', '可以。两个工作区引用同一条会话，阶段变更只写入一次。\n\n我会用 `GuideController.ts` 的修改记录做验证，再重启服务检查结果。'],
  ['command', '运行共享目录测试\n✓ Client / Shared\n✓ Server / Shared'],
  ['tool', '客户端与服务器均找到共享目录'],
  ['command', '检查 Shared-next 的目录边界'],
  ['tool', '路径边界测试成功'],
  ['user', '再检查一下，同名前缀的目录会不会混进来？'],
  ['assistant', '已确认目录按完整路径段匹配。两个工作区都能找到 **Shared**，搜索结果不会混入 `Shared-next`。\n\n| 工作区 | 找到的会话 |\n| --- | --- |\n| 客户端 | 共享目录的会话同步 |\n| 服务器 | 共享目录的会话同步 |'],
];

export function seedDemo(store: Store) {

  const organizer = new Organizer(store);
  const now = Date.now();
  store.assignRoots('workspace', '客户端', ['D:/Studio/Client', 'D:/Studio/Shared']);
  store.assignRoots('workspace', '服务器', ['D:/Studio/Server', 'D:/Studio/Shared']);

  for (const [index, example] of examples.entries()) {
    const [title, project, source, phase, summary, tag] = example;
    const updated = now - ((index * index + 1) * 600000);
    const id = 'example-' + index;
    const cwd = 'D:/Studio/' + project;
    const parent = index === 10 ? 'example-0' : '';
    store.upsert({
      ...blankSession(id), title, cwd, parent, source, created: updated - 2400000, updated,
      model: 'gpt-5', branch: index % 2 ? 'main' : 'feature/workspace', repo: 'studio/' + project,
      worktree: cwd, bArchived: index === 9,
    }, '脱敏示例');
    const items = index === 0 ? conversation : [['user', title], ['assistant', summary]];

    for (const [seq, item] of items.entries()) {
      const [role, text] = item;
      store.append(id, { seq, time: updated - ((items.length - 1 - seq) * 120000), role, text });
    }

    store.refreshSummary(id);
    organizer.addTag(id, tag);
    organizer.pin(id, index < 2);

    if (index !== 2 && index !== 4) {
      organizer.edit({ id, cursor: items.length - 1 });
    }

    if (phase) {
      store.transition({ id, requestId: 'seed-' + id, phase, expectedVersion: 0, reason: '示例' }, '演示');
      store.sql('UPDATE session_state_history SET changed=? WHERE id=?').run(updated - 180000, id);
      store.sql('UPDATE session_workflows SET changed=? WHERE id=?').run(updated - 180000, id);
    }

    const runtime = ['idle', 'input', 'terminated', 'running', 'approval', 'error'][index] ?? 'unknown';
    store.sql('INSERT INTO activity VALUES(?,?,?,?)').run(id, runtime, updated, '');
  }
}
