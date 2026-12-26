# 第三方组件

Margin 代码、原创阅读练习、灯塔插图和文档采用 [MIT](LICENSE)。第三方组件沿用各自许可证。下表对应 package-lock.json 里的实测版本。

| 随产品分发 | 版本 | 用途与许可证 |
| --- | --- | --- |
| [React](https://github.com/facebook/react) | 19.3.1 | 独立版界面，[MIT](licenses/react.txt) |
| React DOM | 19.3.1 | 独立版渲染器，[MIT](licenses/react-dom.txt) |
| Scheduler | 0.28.0 | React 调度，[MIT](licenses/scheduler.txt) |
| [Zod](https://github.com/colinhacks/zod) | 4.6.7 | 数据与工具参数校验，[MIT](licenses/zod.txt) |
| [Lucide React](https://github.com/lucide-icons/lucide) | 1.96.0 | 图标，[ISC 与部分图标 MIT](licenses/lucide-react.txt) |
| [Source Serif 4](https://github.com/adobe-fonts/source-serif) | @fontsource-variable/source-serif-4 5.3.2 | 内嵌拉丁字形常规可变字体，[SIL OFL 1.1](licenses/source-serif-4.txt) |

单文件 HTML 源码内附许可证，插件包内附 licenses 文件夹。字体采用 Fontsource 提供的 WOFF2；保留随包声明和 [Source Serif 项目署名](https://github.com/google/fonts/blob/main/ofl/sourceserif4/OFL.txt)。插件通过 DSH 加载宿主 React，不捆绑 DSH 或模型。

构建及测试使用 TypeScript 5.9.3、Playwright 1.66.1（Apache-2.0）、esbuild 0.28.2（MIT）与相关类型包。它们不随成品安装。完整开发依赖和具体许可证见 package-lock.json 及 npm 安装目录。

[技术调研](docs/RESEARCH.md) 中的同类阅读项目仅供比较。示例 JSON 中两条自然语言批注来自经过授权的 DSH 实测，仅作交互记录。DSH 界面截图中的名称、商标和宿主界面归各自权利人所有。
