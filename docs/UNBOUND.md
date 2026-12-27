# 悬叶 / Unbound（LJS 479）

## 结论

本作品用真实目录比较两种完整书帖假设，显示共轭叶号如何随假设改变；目录未列号不等于缺叶，结果不能当作 LJS 479 的历史复原。

交互并列比较两种模型，默认八叶与十叶、旧号目标叶 `target=12`、帖首 `start=11`。仅在旧号有效且连续、同一原始帖由完整双叶规则套叠组成、没有单叶、插叶或补叶时，令 `end=start+叶数−1`，共轭叶号为 `conjugate=start+end−target`。这是首尾对称位置的算术推导；目标须在帖内，叶数可选 2–24 的偶数。目标及帖起点限 1–10000；由此推导的末端可大于 10000，但超限号不能用作新的目标。

| 假设模型 | 旧号范围 | 目标旧号 | 条件推导的共轭旧号 | 目录列号检索 |
| --- | --- | --- | --- | --- |
| 八叶、四张双叶 | 11–18 | 12 | 17 | `not-listed`：未列号 |
| 十叶、五张双叶 | 11–20 | 12 | 19 | `listed`：已列号 |

`not-listed != missing`；`listed` 也不证明该叶与目标同帖或共轭。界面须允许放宽完整双叶假设，此时共轭关系为 `unknown`，不能沿用公式的确定配对。两种模型都是人为假设，不是目录确认的结构。

## 依据

### 单件来源与完整性

- [Penn OPenn 单件 TEI](https://openn.library.upenn.edu/Data/0001/ljs479/data/ljs479_TEI.xml) 与[原始目录](https://openn.library.upenn.edu/Data/0001/html/ljs479.html) 于 2026-12-27 均返回 HTTP 200；远端 TEI 与保留的 [source.xml](../public/unbound/source.xml) 逐字节一致。两者是同一目录记录的不同表示，不是两份独立历史证据。
- TEI 为 **22,807 字节**，SHA-256 为 `d6a95e56cc0b73485e0e3bf2afdd7e6ef6c04c0f094636f29dad0446ff4d613c`；[data.json](../public/unbound/data.json) 的 `source.bytes/sha256` 指这份原始 XML，不是 JSON 或图像。
- `source.modified=2023-03-15` 来自 `publicationStmt/date[@type='mod-date']/@when`；HTTP Last-Modified 为 `Wed, 15 Mar 2023 16:06:06 GMT`。它不是本地下载时间，也不代表近期重新考证。

### 逐字段提取与计数

适用范围为上述哈希固定的 TEI。`title` 取 `msContents/msItem[1]/title` 的 `Moral and medical miscellany.`，不取带“Description of”前缀的 XML 文档标题；`repository` 原样取 `msIdentifier/repository`，为宾夕法尼亚大学的 Kislak Center for Special Collections, Rare Books and Manuscripts。

`extentText`、`foliationText`、`summaryText` 分别保留 `supportDesc/extent`、`supportDesc/foliation`、`msContents/summary` 的完整原文，包括组合重音和上标；没有将译文当作原始证据。

- **目录事实**：正文为 18 叶；叶号说明另列前后各 `ii (modern)` 护叶。现代正文叶为 `1..18`；`modernSurfaces` 从 TEI 图像面标记提取 `1r, 1v, …, 18r, 18v`，共 36 面，不含护叶、封面、书脊。
- **目录事实**：早期墨书叶号为 `11–12, 19–20, 22, 24, 27, 29, 42–50`；闭区间展开为 `[11,12,19,20,22,24,27,29,42,43,44,45,46,47,48,49,50]`，共 **17 个**。现代铅笔号与早期墨书号是两套编号；目录中的正文引用使用现代号。
- **证据边界**：18 叶与 17 个列号的差不能自动解释为“缺一叶”，也不能按数组位置把旧号配给现代号；`correspondence` 固定为 `null`，不猜测哪个现代叶对应未列旧号。
- **目录事实**：摘要明确说明同一作品的叶常不连续，且未必按序装订；叶号段还记有 `1-2⁴ 3¹⁰` 和现代 `4v` 的接字未接上对应书帖。该现存编排描述不能证明假设的旧号 11–18 或 11–20 曾组成同一原始帖。

### 单件权利

核对的是此件 TEI `publicationStmt/availability/licence` 与此件目录的声明，不将其他 OPenn 藏品的条件套用过来。

| 对象 | 此件声明 | 原始链接与适用范围 |
| --- | --- | --- |
| 目录元数据 | CC0 1.0 Universal | [CC0 法律文本](https://creativecommons.org/publicdomain/zero/1.0/legalcode)；适用于此件元数据，包括本地保留的文字证据 |
| 图像与手稿内容 | Public Domain Mark 1.0 Universal，标记为无已知版权限制 | [此件 TEI 所列 PDM 地址](http://creativecommons.org/publicdomain/mark/1.0/)；是公有领域标记，不应写成 CC0 图像许可 |

Creative Commons 的 [CC0 说明](https://creativecommons.org/publicdomain/zero/1.0/)与 [PDM 说明](https://creativecommons.org/publicdomain/mark/1.0/)分别支持上述术语区分；数据保留此件 TEI 的原始许可链接。当前这两份交付文件不嵌入图像。

### 真实近邻

[VisColl Data Model 2.0](https://viscoll.org/schema/collation/) 已能描述书帖与共轭关系的不确定性；[官方 RNG](https://github.com/KislakCenter/VisColl/blob/master/data/schemas/viscoll-datamodel2.0.rng) 中 `conjoin` 引用 `certainty`，其值为 1、2、3，分别表示很确定、较确定、不确定。[官方 XSD 说明 PDF](https://viscoll.org/wp-content/uploads/2023/09/viscoll-datamodel2.0.pdf#page=14)亦列出该结构；本结论限于核对的 2.0 模型，不混同 VCEditor 应用版本。

因此不宣称首创共轭可视化或不确定性表达。本作品的设计意图仅是让同一目标旧号在两种公开假设下产生不同的检索结果，并在放宽前提时明确返回 `unknown`；没有证明功能优越性或实际使用价值。

## 置信度

**高**：字段、17 个旧号、18 叶/36 面、字节数、SHA-256、单件权利声明与 VisColl 2.0 的 `certainty` 均有原始来源可核对。配对公式及两个默认例子的算术结果在列明假设内确定。

**历史对应未知**：本次没有逐叶旧新号对应、缝线或双叶实物证据，不能把条件计算升级为真实共轭或缺叶判定；恢复历史结构仍缺逐叶与装订证据。

## 已实现的交互

页面启动先核对 XML 字节、SHA-256、三段原文、17 个早期号码与 36 个现代叶面，再启用分析。两套模型可独立更改叶数与完整双叶前提；点击号码只更换目标，不自动更改帖首。超出假设帖范围不推导目标连接；无效编辑保留上一次有效结果并禁用导出。没有工作线程：最多两组各 12 条连接，无需后台计算。

JSON 导出携带来源、完整证据、假设、条件配对与未知状态；独立 SVG 同时保留两张图、可见边界、来源指纹及内嵌同一份 JSON metadata。本机浏览器已实际下载并核验这两种文件，验证默认 17/19 分岔、放宽前提的留白、越界不推导和无效输入的导出禁用。320px 下文档不横向溢出，图仅在自己的面板滚动；浏览器没有控制台错误。
