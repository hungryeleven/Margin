# 第三方组件

Margin 代码、原创阅读练习、灯塔插图和文档采用 [MIT](LICENSE)。第三方组件沿用各自许可证。下表列出锁定的软件依赖与离线资料来源。

| 随产品分发 | 版本 | 用途与许可证 |
| --- | --- | --- |
| [React](https://github.com/facebook/react) | 19.3.1 | 独立版界面，[MIT](licenses/react.txt) |
| React DOM | 19.3.1 | 独立版渲染器，[MIT](licenses/react-dom.txt) |
| Scheduler | 0.28.0 | React 调度，[MIT](licenses/scheduler.txt) |
| [Zod](https://github.com/colinhacks/zod) | 4.6.7 | 数据与工具参数校验，[MIT](licenses/zod.txt) |
| [Lucide React](https://github.com/lucide-icons/lucide) | 1.96.0 | 图标，[ISC 与部分图标 MIT](licenses/lucide-react.txt) |
| [Source Serif 4](https://github.com/adobe-fonts/source-serif) | @fontsource-variable/source-serif-4 5.3.2 | 内嵌拉丁字形常规可变字体，[SIL OFL 1.1](licenses/source-serif-4.txt) |
| [ECDICT](https://github.com/skywind3000/ECDICT/tree/39cfb9672c0906b63569e0453c2e6abfb9ab182a) | 39cfb96 | 四级、六级拼写与收录标签、部分词形关系，及离线释义、音标与词性，[MIT](licenses/ecdict.txt) |

词表基于 [ecdict.csv](https://github.com/skywind3000/ECDICT/blob/39cfb9672c0906b63569e0453c2e6abfb9ab182a/ecdict.csv) 的 770,611 条记录。从 tag 字段完整提取 cet4 和 cet6，转小写、分别去重、排序。四级 3,849 个词条，六级 5,407 个，重合 3,451 个。仅代表这份数据的标记，未对照官方考纲，不据此判定超纲。

另从 exchange 字段提取上述词表和少量常用词的屈折变化。索引只收录词头与词形双向对应且没有其他候选词头的记录，排除本身已列为词头的拼写。词形关系不能确定具体语境义。

离线释义同样来自这份 ecdict.csv：resources/dictionary 下的完整层 770,238 条、轻量层 23,182 条（四六级词表与 bnc、frq 排名前 20,000 的并集），只保留 word、phonetic、translation、pos 四列，按块压缩、按需解压，仅做精确词头匹配，不参与词形归并或考试标签。独立 HTML 内嵌轻量层，插件包随附完整层。由 `node scripts/prepare-ecdict.mjs <ecdict.csv 路径>` 从校验过 SHA-256 的本地副本生成，来源与许可见 [resources/dictionary/NOTICE.md](resources/dictionary/NOTICE.md)。

维护者取得固定提交的原始 CSV 后，可在仓库根目录运行 `python scripts/prepare-cet.py <ecdict.csv 路径>` 复现。脚本验证原文件 SHA-256，只用 Python 标准库。正常构建和阅读均不需要 Python、原始 CSV 或联网。

单文件 HTML 源码内附许可证，插件包内附 licenses 文件夹。字体采用 Fontsource 提供的 WOFF2；保留随包声明和 [Source Serif 项目署名](https://github.com/google/fonts/blob/main/ofl/sourceserif4/OFL.txt)。插件通过 DSH 加载宿主 React，不捆绑 DSH 或模型。

构建及测试使用 TypeScript 5.9.3、Playwright 1.66.1（Apache-2.0）、esbuild 0.28.2（MIT）与相关类型包。它们不随成品安装。完整开发依赖和具体许可证见 package-lock.json 及 npm 安装目录。

[技术调研](docs/RESEARCH.md) 中的同类阅读项目仅供比较。示例 JSON 中两条自然语言批注来自经过授权的 DSH 实测，仅作交互记录。DSH 界面截图中的名称、商标和宿主界面归各自权利人所有。
