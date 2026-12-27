<div align="center">

# Margin

**读懂英语原文，留下自己的思考。**

面向中文读者的英语阅读工作台，支持离线阅读与 DeepSeek Harness 原位伴读。

[![Release](https://img.shields.io/github/v/release/hungryeleven/Margin?label=release&color=236452)](https://github.com/hungryeleven/Margin/releases)
[![License](https://img.shields.io/badge/license-MIT-236452)](LICENSE)
[![Node](https://img.shields.io/badge/Node.js-24-236452)](https://nodejs.org/)

[下载 0.3.0](https://github.com/hungryeleven/Margin/releases/tag/v0.3.0) · [使用指南](docs/使用指南.md) · [升级与备份](docs/升级与备份.md)

![逐题阅读工作台](docs/images/task.png)

</div>

> **发布状态：** 当前正式下载仍为 0.3.0。此审查分支包含下一版候选改动，尚未提供新版本安装包。

## 下一版候选亮点

- 支持直连接口的 DSH 中，普通提问和追问不再为每篇文章新建会话，回答仍保存在原文对应位置。
- 词汇本可以查看原答、搜索、展开，并在读者确认后采纳语境释义。
- 离线 HTML 内嵌约 2.3 万词条的轻量 ECDICT 词典；DSH 插件附带约 77 万词条的完整词典，按需读取，无需另装或联网补查。词典来源、许可和校验值见 [词典数据说明](resources/dictionary/NOTICE.md)。

## 阅读时可以做什么

- **标注原文**　为难点、重点和存疑添加组合标签，保留原句与笔记。
- **逐题练习**　选答、标记存疑，把不连续的原文片段关联到题目。严格考试模式可关闭查词与伴读。
- **按需伴读**　在 DSH 中选中句子提问，获取线索、核对理解，读完后按需复盘。
- **集中查词**　在词汇本回看原句，按需预览和确认词条分析。支持本地词典及自定义 TSV。
- **管理书库**　独立书库支持分组、归档、备份与恢复。

![独立书库](docs/images/library.png)

## 快速开始

从 [GitHub Releases](https://github.com/hungryeleven/Margin/releases/tag/v0.3.0) 获取文件。

| 文件 | 用途 |
| --- | --- |
| `Margin-0.3.0.zip` | 完整阅读包，含离线页面、插件、Windows 安装脚本和示例 |
| `Margin.html` | 在新版 Chrome 或 Edge 中直接打开 |
| `dsh-margin-0.3.0.tgz` | DSH 插件，完整包内附安装脚本 |
| `SHA256SUMS.txt` | 下载文件的校验值 |

完整解压后，用浏览器打开 `Margin.html`。固定使用同一浏览器配置和文件路径以访问本地书库。

使用 DSH 时，先运行过一次宿主并从应用菜单完全退出。Windows 双击包内的 `Install-Margin.cmd`，按提示安装，重开 DSH 后点击左侧 Margin。已验证的宿主为 Windows 下的 DSH Web 0.3.0-rc.4。

**旧版用户请先[备份再升级](docs/升级与备份.md)。** 0.2 可备份整库，0.1 需逐篇导出 JSON。插件用户还需退出 DSH 并备份私有书库。旧版无法读取 v4 数据。

## 画面

| 阅读与标注 | 原位伴读 |
| --- | --- |
| ![联合标注](docs/images/selection.png) | ![原位提问示例](docs/images/inline.png) |

| 词汇本 | 阅读复盘 |
| --- | --- |
| ![词汇本](docs/images/vocabulary.png) | ![复盘示例](docs/images/review.png) |

伴读和复盘画面使用隔离示例回复。普通标注、滚动、查本地词典和复看不会调用模型。智能伴读默认关闭，需为本篇单独开启，使用 DSH 当前模型和额度。

## 从源码运行

```sh
npm ci
npm run check
npm run test:e2e
npm run release
```

使用 Node 24。更多细节见[架构](ARCHITECTURE.md)、[数据格式](docs/数据格式.md)、[验收与限制](docs/验收报告.md)和[更新记录](CHANGELOG.md)。真实模型测试需单独授权。

[MIT 许可](LICENSE) · [第三方许可](THIRD_PARTY_NOTICES.md)