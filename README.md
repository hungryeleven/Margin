# Margin 0.2.0 · 英语阅读助手

我在阅读文章，AI 在阅读我的阅读过程。

**v0.2.0 Beta**　[下载完整安装包](https://github.com/hungryeleven/Margin/releases/download/v0.2.0/Margin-0.2.0.zip) · [仅下载离线 HTML](https://github.com/hungryeleven/Margin/releases/download/v0.2.0/Margin.html) · [发布说明与校验值](https://github.com/hungryeleven/Margin/releases/tag/v0.2.0)

Margin 面向希望独立读懂英语原文的中文读者。无需登录即可在浏览器里标记难句、逐题找证据、回看生词。安装 DeepSeek Harness 插件后，还能在原文旁提问，让 AI 对照你的理解给出线索。

在英文原文上圈出难点，写下猜测。遇到拿不准的句子，可以先要一条线索，再决定是否值得停下来。读完后，自己的理解、作答和证据依然留在原处。

![Margin 逐题阅读](docs/images/task.png)

## 开始阅读

**从 0.1 升级，请先看[升级与备份](docs/升级与备份.md)。** 用旧版逐篇导出 JSON，包括已归档的文章。插件用户还要完全退出 DSH，另存整个私有书库。保留旧安装包。0.1 无法读取升级后的 v3 文件。

完整解压 `Margin-0.2.0.zip`，选一种方式开始。

- **离线**　用新版 Edge 或 Chrome 打开 `Margin.html`。文章、词典、标注、答题、个人总结和已保存的问答离线可用。书库在浏览器配置中，复制 HTML 不会带走它。
- **DSH 插件**　先运行过一次 DeepSeek Harness，再从应用菜单完全退出。Windows 双击 `Install-Margin.cmd`，按提示安装同目录的 `dsh-margin.tgz`，重开宿主后点左侧 Margin。Web 用户见[使用指南](docs/使用指南.md)。本轮验证的原生宿主是 Windows 下的 DSH Web 0.3.0-rc.4。

两端各自保存书库。点「书库 → 备份整库」可以导出文章和归档状态，另一端用「导入 → 选择文件」恢复。同 ID 另建副本，导出不携带 DSH 会话绑定。备份含原文和私人笔记，请妥善保管。

## 先试一篇

1. 在「书库 → 添加逐题练习」打开原创的 [What the Repair Table Could Not Count](examples/What%20the%20Repair%20Table%20Could%20Not%20Count.txt) 和[五道选择题](examples/Repair%20Table%20-%20Questions.txt)。想按考试要求练习，编辑题目选「严格考试」，交卷前关闭查词与伴读。
2. 想计时再点「开始阅读」。点击段号设书签。划选原文按 **E** 关联本题证据，可按住 Ctrl 追加不连续的片段。选答、标记存疑或跳题，正文停在当前位置。[做完再自查](examples/做完再看-修理桌.md)。
3. 双击单词，按 **1** 收录到生词本。经典方案保留 **2 难句、3 关键句、4 搭配、5 存疑、6 备注**。在「阅读设置」可另选精简键位或隐藏菜单。按 **?** 查看当前方案。
4. 在插件里，选中文字按 **Q** 直接提问，Enter 发送。可以继续向下读。选区仍在眼前时原位显示答复，读远了只给提示。**Esc** 收起浮层或取消选区，**F** 切换专注阅读。
5. 点文末或「… → 完成阅读」可直接结束、先写个人总结，或在插件内主动请求快速总结、个性化复盘和核对自述。已保存的总结可离线重看。

![原位提问与线索，隔离示例回复](docs/images/inline.png)

## 什么时候使用模型

普通划选、标注、滚动、计时、导入和复看不调用模型。内置小词典只在本地查询，可选仅记录，支持[补充 TSV](examples/本地词典示例.tsv)。首次实际请求时，插件会用 DSH 当前模型和额度，按需读取本篇原文、目标、标注、理解、题目及讨论。不同文章各用一个会话。

**智能伴读默认关闭。** 为当前文章单独开启后，新标的英文生词会等待 5 秒再合并。每批最多 6 词，本次最多 1–3 轮，最长 1 小时。点顶栏随时关闭。每轮可能涉及多次模型与工具往返，已发出的请求可能已经产生用量。

[导入旧版两轮真实记录](examples/station.margin.json)可以直接查看历史回答。本轮新增教学流程使用隔离示例流验证。在线回答效果与桌面端实测范围见[验收报告](docs/验收报告.md)。

## 从源码运行

用 Node 24 和 npm，在源码根目录执行以下命令。

```sh
npm ci
npm run check
npm run test:e2e
npm run release
```

- `check` 完成类型检查、单元测试与构建，离线文件在 `dist/Margin.html`。端到端测试默认调用无头 Chrome，可用环境变量 `MARGIN_BROWSER=msedge` 切换 Edge。
- `release` 生成本地 ZIP、TGZ 和 SHA-256 清单。只打插件用 `npm run pack:plugin`。Windows 使用 PowerShell，其他系统需有 zip 命令。
- 安装 DSH 后，运行 `npm run test:dsh -- artifacts/dsh-margin-0.2.0.tgz` 验证独立 Web 配置。使用测试流，无需真实模型。跨版本回归用 `npm run test:upgrade -- <旧包路径> <新包路径>`。真实模型测试须单独授权。

## 文档与画面

[使用指南](docs/使用指南.md) · [升级与备份](docs/升级与备份.md) · [更新记录](CHANGELOG.md) · [验收与限制](docs/验收报告.md) · [路线图](ROADMAP.md)

[标准阅读](docs/images/reader.png) · [联合标注](docs/images/selection.png) · [深色主题](docs/images/night.png) · [本地查词](docs/images/dictionary.png) · [跨篇生词本](docs/images/vocabulary.png) · [复盘示例](docs/images/review.png)

[产品范围](PRD.md) · [技术调研](docs/RESEARCH.md) · [架构](ARCHITECTURE.md) · [数据格式](docs/数据格式.md) · [开发约定](AGENTS.md) · [进度](PROGRESS.md) · [第三方许可](THIRD_PARTY_NOTICES.md) · [MIT](LICENSE)
