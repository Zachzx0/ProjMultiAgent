# tutorialAnimGen 适配契约

本契约基于默认库目录：

    E:\LocalProgram\VibeLearn\sth\tutorialAnimGen

库作为只读生成依赖。运行前仍应读取当前 src/index.ts、src/core/types、sample/main.ts、package.json 和构建配置；若实际版本变化，以当前源码为准并更新本次 source manifest，不能沿用过期假设。

## 已确认入口与公开面

- 示例入口：index.html 加载 /sample/main.ts。
- 库入口：src/index.ts。
- 已公开导出：core/types、TimelinePlayer、CompositeRuntime、Canvas2DRenderer、ThreeRenderer。
- TeachingPanelRuntime 当前没有从 src/index.ts 导出；不要把它当作公开 API 导入。
- package.json 当前 private: true，且没有可供普通包解析使用的 exports、main 或 types。

在默认版本下，最稳妥的生成项目适配方式是让 Vite alias 直接指向绝对的 src/index.ts。生成物不得把该绝对本机路径写入最终可分享 HTML；路径只存在于本地构建配置和审计记录中。若用户移动库目录，重新解析 alias。

## Lesson 与 Frame

一个 Lesson 的核心形态为：

    Lesson
      id: string
      title: string
      eyebrow: string
      summary: string
      renderer: "canvas2d" | "three"
      code: string
      frames: LessonFrame[]

一个 LessonFrame 的核心形态为：

    LessonFrame
      id: string
      title: string
      narration: string
      duration?: number
      codeLines?: number[]
      variables?: Record<string, string | number>
      actions: Action[]

执行 Agent 必须从当前类型定义核对完整字段，不得仅凭本说明猜测未列出的节点属性。

每个 Lesson 的 renderer 是单值。用户要求同时生成 2D 和 3D 时，为同一 LC 链创建两个 Lesson：

    LC-001-2D  renderer: "canvas2d"
    LC-001-3D  renderer: "three"

两个 Lesson 共享逻辑步骤、术语、结论和关键时间点，但拥有独立舞台、节点和相机表达。不能把 canvas2d 与 three 直接塞入同一个 Lesson，也不能把两者作为 VisualNode 混入同一个 CompositeRuntime；当前实现对不同节点族存在基于 renderer 的强制解释，不具备安全的混合判别。

## 动作与节点约束

动作类型仅使用当前库支持的：

- add
- update
- remove
- clear

静态硬约束：

- Lesson ID、Frame ID 和同一运行时内的可视节点 ID 唯一；
- update 和 remove 只能引用此前已经 add 且尚未 remove/clear 的节点；
- update patch 不得改变 id 或 kind；
- clear 若存在于某帧，只能位于该帧 actions 的第一项；
- codeLines 使用 1-based 行号，且每一项都在 Lesson.code 的真实行数内；
- duration 若提供必须大于 0；
- variables 的值只能是字符串或数值；
- 所有节点 kind 必须与 Lesson.renderer 匹配。

Canvas2D 当前图元族：

- point
- line
- polyline
- polygon
- circle
- rect
- text
- grid
- arrow

Three 当前图元族：

- box
- sphere
- line
- plane
- grid
- arrow

不要为了视觉效果虚构库中不存在的 kind。需要复合对象时用多个稳定 ID 的已支持节点组成。

## 动画与更新限制

TimelinePlayer 默认帧时长约 650ms，速度范围为 0.25x 到 4x。seek、后退或重新定位会 reset 后从头重放到目标帧，因此动作序列必须确定且可重放：

- 使用固定随机种子或预先计算的数据；
- add/update/remove 的结果不能依赖不可重复的墙上时间；
- reset 后必须能从空状态重建同一画面；
- 不依赖帧外可变全局状态；
- 每个 Lesson 都要有明确初始状态和结束状态。

Canvas2D 平滑插值只应用于当前实现支持的几何和样式字段，例如 x、y、width、height、radius、等长 points、lineWidth 和 opacity。points 长度变化时不要假设能平滑插值，应 remove 后 add 新节点或拆成稳定子节点。

Three 平滑插值主要针对 position、rotation、scale 和 opacity。当前 update 修改 size、direction 或 length 不会自动重建底层几何；需要改变这些几何属性时，使用 remove + add，或把变化表达为 transform。验证者必须检查这种“数据已更新但几何未变化”的假成功。

## 宿主与控件

挂载舞台必须具有非零宽高；在 mount 前或最终浏览器验证中检查实际布局尺寸。每个 Lesson 至少提供：

- 播放和暂停；
- 上一步、下一步和重置；
- 0.25x–4x 范围内的速度控制；
- 当前步骤标题和 narration；
- 关键变量和代码行高亮；
- 键盘可操作性；
- prefers-reduced-motion 下的降级表现；
- 画面不可用时仍可阅读的文字推导。

2D 与 3D 同时存在时可使用切换或并排布局，但各自维护独立 runtime。同步控制器只同步语义 frame 索引和播放意图，不共享 VisualNode 集合。

## 构建与物理单文件

当前库的标准构建命令包括：

    pnpm exec tsc --noEmit -p tsconfig.json
    pnpm run build

现有 package scripts 提供 dev、build 和 preview，没有自动化测试脚本。TypeScript 检查和 Vite build 是必要但不充分的验证。

标准 Vite build 当前会生成 dist/index.html 和 /assets/*.js、/assets/*.css 引用，所以 dist/index.html 本身不是物理单文件。总控在所有 Lesson 通过后执行以下结果导向的打包步骤：

1. 在生成工作区中完成类型检查和生产构建，不修改只读库源码；
2. 将 HTML 引用的本地 JavaScript、CSS 和所需资源内联；
3. 保留脚本的模块语义和执行顺序；
4. 删除 stylesheet href、script src、modulepreload 及其他本地 asset 引用；
5. 确认所有必要字体、图片、数据和着色器也已内联或不再使用；
6. 在确认没有引用后移除可分发目录中的冗余 assets；
7. 最终分发目录只保留 index.html。

不允许 CDN、远程字体、分析追踪或运行时访问默认库路径。若依赖无法合法、可靠地内联，任务状态为 BLOCKED，不能把“单入口 HTML”冒充“物理单文件 HTML”。

## 构建后最低检查

- 最终目录只有 index.html；
- HTML 不含 script src；
- HTML 不含 rel="stylesheet" 的外部 href；
- HTML 不含 modulepreload 外链；
- HTML 不含 E:\LocalProgram 或其他绝对本机路径；
- 在网络断开时仍能加载全部必需内容；
- 页面无阻断性 console error 或未处理 promise rejection；
- 每个 Lesson 能 play、pause、seek、回退、reset 和销毁；
- 2D/3D 舞台非零尺寸；
- reset 后关键帧状态可复现。

静态契约检查不能替代逻辑和视觉验证。类型正确的动画仍可能在公式、空间关系、标签遮挡、镜头或教学顺序上错误。
