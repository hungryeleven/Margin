# 技术调研与决策 · 2026-12-24

## 取样与版本

本机桌面版捆绑的 `dsh --version` 为 `0.3.0-rc.4`，其中包含本地定制。npm 官方 registry 的 latest 同为 rc.4，next 为 rc.5，alpha 为 0.4.0-alpha.1。对照了安装包 `@deepseek-ai/*/src`、随包中文文档和 [官方仓库 e018ed8](https://github.com/deepseek-ai/deepseek-harness/tree/e018ed8b99eca2bef24dcd5299146e4e9ab002c4)（12 月 23 日，MIT）。开发目标是本机 rc.4，安装时用 engines.dsh 限制主版本范围。兼容范围和实测版本分开记录。

- [打包与安装](https://github.com/deepseek-ai/deepseek-harness/blob/e018ed8b99eca2bef24dcd5299146e4e9ab002c4/docs/user/develop/basic/publish.zh.md) 与 [工具开发](https://github.com/deepseek-ai/deepseek-harness/blob/e018ed8b99eca2bef24dcd5299146e4e9ab002c4/docs/user/develop/basic/tool.zh.md) 确认 bundle、profile、工具输入输出和作用域。浏览器端由 `dsh.client` 声明、`./client` 导出。参考内置 ui-plugin-manager 的 `sidebar.panellist` 和 `main`，用同一宿主 React，无页面抓取。
- [Timeline 宿主](https://github.com/deepseek-ai/deepseek-harness/blob/e018ed8b99eca2bef24dcd5299146e4e9ab002c4/packages/experimental/timeline/src/storage.ts) 与 [Connection](https://github.com/deepseek-ai/deepseek-harness/blob/e018ed8b99eca2bef24dcd5299146e4e9ab002c4/packages/client/connection/src/rpc.ts) 示范 `connection.rpc.handle/call` 与 owner 校验。同源认证、复用宿主，无新端口。读者状态保留本地 JSON，进程中的工具按会话读取最新成功保存的数据。
- [会话控制](https://github.com/deepseek-ai/deepseek-harness/blob/e018ed8b99eca2bef24dcd5299146e4e9ab002c4/packages/api/session-controller/src/index.ts) 和 [原生工具白名单](https://github.com/deepseek-ai/deepseek-harness/blob/e018ed8b99eca2bef24dcd5299146e4e9ab002c4/packages/core/tool-registry-native/src/index.ts) 支持独立 preset、默认模型、会话复用与过滤。每篇文章首次主动提问时才创建会话。工具不使用“最近活跃的会话”猜测目标，绝不接受模型给出的文件路径。先在隔离 DSH 的原生 Agent 中验证读、写，再做完整 UI。

## 参考实现与取舍

| 项目与最近核对的提交日期 | 源码与观察 | 决策 |
|---|---|---|
| [wuke-luke/DSH-PaperReading 0.6.4](https://github.com/wuke-luke/DSH-PaperReading/tree/ff091bd09acc6bae78c56835382986de881190a6) · 11-06 | `lib/client.js` 面板承载 iframe，`web/app.js` 在 mouseup 后翻译，`lib/chat.js` 检索，`lib/store.js` 排队、临时文件替换；清单无运行时依赖，标示 MIT，根目录未见 LICENSE。 | 保留面板入口与原子写入思路。无即时翻译、PDF、同步或自配 LLM 层。旧 client-runtime 注入名不在本机清单。 |
| [mrk-king/dsh-paper-reading 0.0.3](https://github.com/mrk-king/dsh-paper-reading/tree/80b3c27c31dde20f203a327e2dcc57d3fea30357) · 08-17 | `src/index.ts` 封装预设检查、8 个工具、按会话选择论文，有 lastActiveSession 回退。`package.json` 声明 BSD-3-Clause，LICENSE 为 MIT，旧 cordis peer 和工具契约与当前宿主有差异。 | 只参考会话门控。使用专属 preset、原生工具输出契约与精确绑定。未复制两款插件代码。 |
| [Recogito 4.4.0](https://github.com/recogito/text-annotator-js/tree/ce4535d20aa840a35d6827752d5a3f5cd7319924/packages/text-annotator) · 12-22 | BSD-3-Clause，9 个直接依赖。检查 `range-to-selector.ts`、`selection-handler.ts`、两种 renderer 和 W3C adapter。支持任意 DOM 的生命周期、样式、过滤与序列化。 | Margin 控制纯文本与分段，可直接按原始位置分割，省去全 DOM 反算与自定义模型转换。嵌套标注需要底色、下划线和命中列表并存。 |
| [Hypothesis](https://github.com/hypothesis/client/blob/main/src/annotator/anchoring/html.ts)、[W3C 数据模型](https://www.w3.org/TR/annotation-model/#selectors) | 位置与引文组合，文本改动时用上下文恢复。[Apache Annotator](https://github.com/apache/incubator-annotator) 2025-08 已归档。 | 采用组合锚点思路，用 UTF-16 适配 DOM 和 JS，未宣称实现 W3C JSON-LD。歧义交给人核对。 |

长文章需要可命中的彩色交叠区域。[CSS Custom Highlight](https://developer.mozilla.org/en-US/docs/Web/API/CSS_Custom_Highlight_API) 可减少 DOM 干预，但多层同色/异色的命中交互还需要另一套区域映射。采用原生 Selection + 按端点切段，React 转义纯文本。通用能力复用 Zod、React、Lucide、Source Serif 4、Playwright，许可证见项目清单。

## 早期实测

在独立 `DSH_HOME` 运行 CLI 安装、Web、Chrome。第一个测试模块被上级项目的 package.json 识别成第二个 Margin client，宿主拒绝启动；测试夹具改用独立包边界后成功。原生会话实际列出三个工具，执行读状态、写回、结束轮次，前端收到结果。模型流由隔离测试夹具产生，这一次不验证模型推理或在线服务。后续证据见验收报告。

## 0.2 追加核查 · 2026-12-25

仅复核本机 0.3.0-rc.4 安装包新增依赖的接口。路径相对 `@deepseek-ai`，以安装包为准。

- `dsh-client-ui-layout/src/client/{index,service,stores}.ts` 与 `AppFrame.tsx`。面板通过 layout.panelInfo 订阅，根槽的 store.create 返回布局持有的同一个实例。Margin 校验 panelInfo 的对象身份和几何字段，通过原生 toggleSidebar 切换。宽屏收起会忘记拖拽宽度，可用已绑定布局动作 setSidebar 恢复。窗口变窄时尊重宿主的响应式收起。没有查询按钮文字、合成点击或写宿主样式。宿主版本如果改变根槽约定，读不到可信状态就不自动操作。
- `dsh-workspace/src/{index,entity}.ts`、`dsh-api-session-controller/src/commands.ts`。工作区按规范目录去重，改名不影响身份。sessionController.create 携带 workspaceId 和 agentPreset，宿主负责设置 cwd 并附加会话。attachSession 校验不可变的头部 cwd，原 v0.1 对话继续原位使用。移除工作区登记会保留目录和会话，下一次提问时可以按目录找回并重新附加。归档只传本篇的 ID，不强停活动，不批量处理。宿主归档会同时取消原置顶，恢复不自动重新置顶。
- `dsh-session-query/src/index.ts` 与 `dsh-api-session-controller/src/skill-catalog.ts`。查询精确 ID 的观察快照，核验预设和目录，用完即释放。明确区分删除、归档、查询暂时失败，均不自动断开已有绑定。
- `dsh-client-ui-workspace/src/client/navigation.ts`。新浏览器没有上次选中的会话时，宿主可能在最近工作区创建一个普通空白会话。隔离测试实际观察到 standard 和 margin 各一条。只统计预设为 margin 的会话并核对私有绑定，不清理宿主建立的其他对话。

## 0.2 补充核查 · rc.4 的排队与停止

本次只读核对本机安装包 `@deepseek-ai/dsh-api-session-controller/src/` 下的 `index.ts` 与 `commands.ts`。以下结论限于该版宿主。

- `index.ts` 的 `prompt` 在开始接收请求前检查中止信号，把非空提问的 `requestId` 写入 `source.rpcId`，来源为 `user`。Margin 使用 `mode: 'queue'`，在 `commands.ts` 中走 `agent.followup`。收到 `accepted` 只能确认宿主已接收。要把回答归给这次提问，还需等同一会话的 `user/message` 携带匹配的 `rpcId`。
- `cancel` 对当前运行轮次调用 `agent.cancel`，明确传入 `keepInbox: true`。若读者在问题排队时点停止，直接取消会打断正在进行的其他对话，还会留下本次提问。
- `updateQueue` 按 `itemId` 在 `nextTurn` 和 `nextStep` 中找待处理项。Margin 只选来源为 `user` 且 `rpcId` 匹配的一项，传入 `action: { kind: 'remove' }`。已经出队时可能收到 `session/queue-item-not-found`。此时仍须核对本轮开始事件，不能转而清空队列或猜测当前轮次。

[适配器测试](../tests/native.test.ts)检查同队列的其他消息和重试项不被移除。[会话测试](../tests/coach.test.ts)覆盖接收期间停止、出队后才收到本轮事件，以及重复停止。以上时序由夹具控制，未使用真实模型。
