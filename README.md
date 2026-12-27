<div align="center">

# Margin

**读懂英语原文，留下自己的思考。**

An AI-assisted English reading workspace for independent learners.

为中文读者设计的英语阅读工作台。先独立阅读，再按需借助 AI。

[![Release](https://img.shields.io/github/v/release/hungryeleven/Margin?color=236452&style=flat-square)](https://github.com/hungryeleven/Margin/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-236452?style=flat-square)](LICENSE)

**[↓ 下载最新版](https://github.com/hungryeleven/Margin/releases/latest)**　·　[使用指南](docs/使用指南.md)　·　[路线图](ROADMAP.md)　·　[更新记录](CHANGELOG.md)

![Margin 逐题阅读工作台](docs/images/task.png)

</div>

> **发布状态：** 当前正式下载仍为 0.3.0。此审查分支包含下一版候选改动，尚未提供新版本安装包。

## 下一版候选亮点

- 支持直连接口的 DSH 中，普通提问和追问不再为每篇文章新建会话，回答仍保存在原文对应位置。
- 词汇本可以查看原答、搜索、展开，并在读者确认后采纳语境释义。
- 离线 HTML 内嵌约 2.3 万词条的轻量 ECDICT 词典；DSH 插件附带约 77 万词条的完整词典，按需读取，无需另装或联网补查。词典来源、许可和校验值见 [词典数据说明](resources/dictionary/NOTICE.md)。

## 开始阅读

选择适合你的使用方式。普通阅读不需要 AI，也不需要注册。

| | 离线浏览器版 | DeepSeek Harness 插件 |
| --- | --- | --- |
| 适合 | 日常阅读、标注、查词和逐题练习 | 想在原文旁向 AI 提问、核对理解和复盘 |
| 开始 | 下载 HTML，用新版 Chrome 或 Edge 打开 | 下载完整包，安装插件后在 DSH 中打开 Margin |
| 获取 | [↓ 下载 Margin.html](https://github.com/hungryeleven/Margin/releases/latest/download/Margin.html) | [↓ 下载完整包（v0.3.0）](https://github.com/hungryeleven/Margin/releases/download/v0.3.0/Margin-0.3.0.zip) |

完整包包含离线页面、DSH 插件、Windows 安装脚本和示例。也可以单独下载 [插件 TGZ](https://github.com/hungryeleven/Margin/releases/download/v0.3.0/dsh-margin-0.3.0.tgz) 或查看 [全部发布文件与校验值](https://github.com/hungryeleven/Margin/releases/latest)。

<details>
<summary>安装说明与数据备份</summary>

- **浏览器版：** 固定使用同一浏览器配置和文件路径，以便访问原有本地书库。
- **DSH 插件：** 运行过一次宿主后，从应用菜单完全退出。解压完整包，双击 `Install-Margin.cmd`，按提示安装并重开 DSH。已验证宿主：Windows 下 DSH Web 0.3.0-rc.4。
- **旧版升级：** 请先[备份](docs/升级与备份.md)。0.2 可备份整库，0.1 需逐篇导出 JSON；插件用户还需退出 DSH 并备份私有书库。旧版无法读取 v4 数据。

</details>

## 不替你读，而是帮你读

| 先独立理解 | 再处理难点 |
| --- | --- |
| **原文标注**：为难点、重点与存疑添加标签，保留笔记和原句。 | **原位伴读**：选中句子提问，获取线索并核对自己的理解。 |
| ![原文联合标注](docs/images/selection.png) | ![原位提问示例](docs/images/inline.png) |
| **逐题练习**：选答、标记存疑，把原文证据与题目关联。 | **词汇积累**：查词后保留原句，在词汇本集中回看与分析。 |
| ![逐题练习](docs/images/task-tabs.png) | ![词汇本](docs/images/vocabulary.png) |
| **独立书库**：管理文章、分组与归档，支持备份和恢复。 | **阅读复盘**：读完后回看难点与自己的理解，再按需分析。 |
| ![独立书库](docs/images/library.png) | ![阅读复盘示例](docs/images/review.png) |

### 让阅读保持安静

- 普通标注、滚动、本地查词和复看不会调用模型；支持自定义 TSV 词典。
- 智能伴读默认关闭，仅在需要时为当前篇目开启，使用 DSH 当前模型和额度。
- 严格考试模式可关闭查词与伴读。

> 页面中的 AI 伴读及复盘截图采用隔离示例回复。

## 文档

| 使用 Margin | 开发与参与 |
| --- | --- |
| [使用指南](docs/使用指南.md) | [产品路线图](ROADMAP.md) |
| [升级与备份](docs/升级与备份.md) | [架构说明](ARCHITECTURE.md) |
| [更新记录](CHANGELOG.md) | [数据格式](docs/数据格式.md) · [验收与限制](docs/验收报告.md) |

<details>
<summary>从源码运行（Node.js 24）</summary>

```sh
npm ci
npm run check
npm run test:e2e
npm run release
```

真实模型测试需单独授权。

</details>

[MIT 许可](LICENSE) · [第三方许可](THIRD_PARTY_NOTICES.md)
