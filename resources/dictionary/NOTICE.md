# 离线词典数据说明

本目录的 `.bin` 文件由 ECDICT 词典数据生成，供 Margin 离线查词。

- 来源：[skywind3000/ECDICT](https://github.com/skywind3000/ECDICT) 基础版 `ecdict.csv`，固定提交 `39cfb9672c0906b63569e0453c2e6abfb9ab182a`。
- 源文件 SHA-256：`d1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc`。脚本 `scripts/prepare-ecdict.mjs` 只接受校验一致的本地副本，不联网获取。
- 生成日期：2026-12-27。
- 保留列：word、phonetic、translation、pos。tag、bnc、frq 只用于选取轻量层；exchange、definition、collins、oxford、detail、audio 不进入产物。
- 词头经 trim 和大小写折叠后排序且唯一；运行时只做精确匹配，不做词形还原，考试标签不读取本数据。释义中的字面 \n 转为换行。
- 空释义词条跳过：完整层 373 条，轻量层 0 条。折叠冲突 0 条。
- 轻量层 = 内置 cet4、cet6 词表 ∪ bnc 排名 1–20000 ∪ frq 排名 1–20000，并集 23182 个词头，其中有释义的 23182 条。
- 容器：64 字节头部（含来源 SHA-256）+ 每块一个锚点 + 块表 + 每块 1500 条的 gzip 块。同输入同字节。

| 文件 | 词条 | 块数 | 明文 TSV 字节 | 文件字节 | SHA-256 |
| --- | ---: | ---: | ---: | ---: | --- |
| ecdict-full.bin | 770238 | 514 | 39704779 | 15834000 | b79330b88a4fb2f4bc7168b033d8c557c77e78a02297c73f9c668c3423dd30aa |
| ecdict-light.bin | 23182 | 16 | 1603444 | 735220 | d64057d1f4e25e8b286e634843df8197d939b8aa5582126073bc4cc1dca8bd4b |

## 许可

ECDICT 以 MIT 许可发布，全文如下。

```text
MIT License

Copyright (c) 2025 Linwei

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
