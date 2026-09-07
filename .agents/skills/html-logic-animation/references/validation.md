# 验证、返修与停止条件

验证是独立门禁，不是执行 Agent 的自评。html_animation_logic_validator 和 html_animation_visual_validator 只读 prompt、来源、冻结逻辑链、Lesson、构建产物和前置清单；它们只能写自己被分配的报告路径。

初轮并行验证者应独立判断，不先读取其他验证者的结论，降低锚定。总控在报告完成后合并问题。验证维度互补，不能以多数票忽略任一关键失败。

## 门禁顺序

### G1：逻辑链冻结门

绘制前检查：

- 目标、输入、定义、假设和结束结论明确；
- 每个 Step ID 的依赖存在且无循环，除非循环本身是被解释的算法；
- 公式、规则、状态变化和源码事实有来源或明确假设；
- 不变量、异常路径、退化情况和边界输入已覆盖；
- 每个关键步骤具有可观察的验证预言；
- 推导说明不包含或索取模型隐藏思维过程；
- 低置信度内容不会改变动画结论。

失败返回对应类型化分析 Agent。未通过 G1 不得开始该链的 Lesson。

### G2：Lesson 静态契约门

对每个 Lesson 检查：

- renderer 与节点 kind 匹配；
- Lesson、Frame 和 VisualNode ID 唯一；
- update/remove 只引用活跃节点；
- update patch 不修改 id/kind；
- clear 只出现在 actions 第一项；
- codeLines 为 1-based 且不越界；
- duration 大于 0；
- variables 仅含字符串和数值；
- Canvas2D points 插值前后长度一致；
- Three 对 size、direction、length 的改变没有错误依赖不生效的 update；
- reset 后动作序列能确定性重放；
- manifest 的 chain version 与冻结版本一致。

静态类型检查通过不代表逻辑或视觉通过。

### G3：逻辑覆盖门

逻辑验证者逐项核对覆盖矩阵：

- 每个 critical LC Step 有对应 Lesson/Frame；
- narration、变量、代码行、节点状态和画面结果与冻结推导一致；
- 开始状态、关键帧、结束状态和不变量满足验证预言；
- 公式符号、单位、坐标系、矩阵乘法方向和算法状态没有偷换；
- 省略的中间步骤不会改变结论或误导受众；
- 2D/3D 同时生成时覆盖同一关键步骤并得到相同结论；
- 对源码支持的链，动画未添加不存在的调用、状态或返回值。

旁白正确但画面错误、画面正确但变量或公式错误，都属于 FAIL。

### G4：浏览器与视觉门

视觉验证者在代表性桌面和窄屏视口检查开始、关键帧和结束帧：

- 页面加载无阻断性 console error、未处理 rejection 或缺失资源；
- stage 宽高非零；
- play、pause、上一步、下一步、seek、reset 和 0.25x–4x 速度可用；
- reset 或回退后关键帧结果可复现；
- 标签、公式、代码、控件不明显重叠或溢出；
- 颜色、线宽、箭头、层级和镜头足以区分教学对象；
- 不以颜色作为唯一语义，键盘可达，焦点可见；
- prefers-reduced-motion 时仍能逐步阅读；
- 文本、公式和变量在目标语言中可读；
- 不展示秘密、绝对本机路径或非必要完整源码。

2D 额外检查坐标、比例、箭头端点、网格、标签碰撞和 Canvas 缩放。3D 额外检查相机裁剪、深度遮挡、透视歧义、近远关系、浮动标签、几何更新和 WebGL 资源释放。

视觉验证应保存可复现证据，例如视口、semantic frame ID、操作顺序、截图路径和实际值。仅写“看起来不好”不是有效 finding。

### G5：双模式一致性门

仅在同时生成 2D/3D 时运行：

- semantic frame ID 一一映射；
- 两种模式使用相同定义、变量和结论；
- 允许投影、镜头和图元不同，但不允许增删关键推导；
- 2D 的投影或简化明确标示；
- 3D 的深度确实承载语义，而非纯装饰；
- 任一模式失败都阻止该链通过。

### G6：最终集成与物理单文件门

总控整合后重新启动逻辑和视觉验证实例，检查：

- 最终分发目录只有 index.html；
- HTML 没有 script src、外部 stylesheet href、modulepreload、CDN、远程字体或本地 assets 依赖；
- HTML 不含默认库绝对路径或用户源目录绝对路径；
- 离线打开仍能加载所有必需内容；
- Lesson ID、DOM ID、CSS 和全局变量没有跨场景冲突；
- 全局控制器不会把 2D runtime 节点交给 3D runtime，反之亦然；
- 场景切换、销毁、重开、reset 和速度控制不泄漏状态；
- 所有已选择且必需的逻辑链都存在；
- 集成没有改变已经通过的关键帧结果；
- 最终 HTML 哈希与报告中的 artifact_hash 一致。

合并前的 PASS 不能替代 G6。

## 严重度和结论

严重度：

- critical：逻辑结论错误、缺少必需链、运行失败、非物理单文件、秘密泄漏、模式混用；
- major：关键步骤误导、明显遮挡、控件不可用、reset 不确定、重要边界缺失；
- warning：不影响正确性和可用性的改进建议。

报告结论：

- PASS：无未解决 finding；
- PASS_WITH_WARNINGS：只有 warning；
- FAIL：存在 critical 或 major。

所有必需报告必须是 PASS 或 PASS_WITH_WARNINGS。一个验证者的 PASS 不能覆盖另一个验证维度的 FAIL。验证者意见矛盾时，总控比较 criterion、证据和冻结预言；仍无法裁决时只允许增加一次独立同级验证，之后暂停请求用户或领域专家判断。

## 定向返修

总控按问题归属派回：

- 定义、公式、因果或证据错误 → 原类型化逻辑分析 Agent；
- Lesson 动作、节点、帧或 renderer 错误 → 对应 2D/3D 执行 Agent；
- 标签、镜头、布局和控件问题 → 对应执行 Agent；
- 命名空间、资源内联、全局控制和整合问题 → html_animation_director。

验证者不得自行修改被验证产物。执行者只修改 finding 指定的 allowed_writes，保留其他通过内容。修复后：

- 只改 Lesson 局部时重跑 G2、G3、G4 和相应跨模式检查；
- 修改共享宿主或时间轴时重跑所有受影响 Lesson 的 G4/G5/G6；
- 修改冻结逻辑链时递增 version，并使实际依赖该链的 storyboard、Lesson 和验证报告失效；
- 修改最终 HTML 后至少完整重跑 G6。

每轮记录输入哈希、输出哈希、修复摘要和 failure_signature。没有产物差异却声称已经修复，视为无进展。

## 重试预算

默认上限：

- 单条逻辑链修订：2 轮；
- 单个 Lesson 返修：3 轮；
- 最终集成返修：3 轮；
- 矛盾验证的独立裁决：1 次。

以下任一情况提前停止：

- 同一 failure_signature 在修复后连续出现 2 次；
- 连续 2 轮没有相关文件差异或可测指标改善；
- 修复需要超出用户授权的依赖安装、源项目修改或外部写入；
- 必需来源、库、模型或浏览器能力不可用；
- 关键定义存在两个会显著改变结论的合理解释；
- 用户取消或明确要求停止。

第一轮通常由原 owner 修复。第二轮仍失败时可以停止旧 owner 并把所有权转交新执行 Agent；不能并发修改。第三轮只在有新的可操作证据时进行，不能为了耗尽额度机械重试。

## 完成和阻塞

DONE 的必要条件：

    所有入选 critical LC Step 已映射
    AND 每个必需 chain × render_mode Lesson 存在
    AND G1–G5 的适用报告通过
    AND 最终 index.html 通过 G6
    AND run manifest 与最终哈希一致

存在 warning 时可以完成，但必须在 run-report.md 中列出。

达到停止条件时：

1. 把 run status 写为 blocked；
2. 保留最后通过的逻辑链、Lesson、报告和 HTML；
3. 列出未解决 criterion、failure_signature 和已用轮次；
4. 写明最小恢复动作及 next_action；
5. 不把失败产物标成完成，不静默省略 3D 或必需逻辑链。

只有用户明确接受缩减范围后才可更新 selection 并作为新范围重新验证；“部分生成成功”本身不等于 DONE。

## 精简输出

报告采用 artifact-contracts.md 的 html-animation-validation/v2 JSON。PASS 只写检查范围、目标/标准哈希和证据引用；
WARN/FAIL 附实际 findings，不重复叙述所有通过项。工具检查结构，LLM 检查语义和视觉；两者都必须保存证据。
初审独立，返修可读取未关闭 finding。最终验证使用业务源码、运行轨迹、截图和已验证映射，避免把内联依赖全文送入模型。
