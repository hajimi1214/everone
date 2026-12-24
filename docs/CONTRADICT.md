# 矛盾 / Conflict

矛盾是一个小型布尔条件证词仪器。给定明确命名的变量与有限约束，它枚举所有满足条件的世界；若没有世界，则返回包含极小冲突核心、包含极小修复集，以及两者各自的最小基数证词。用户可以改名、改约束、移除条件、重算和导出完整证据。

## 精确模型

- 变量为 1–12 个布尔值；引擎检查全部 2^n 个赋值，不采样。
- 每条约束属于固定变量值、对变量子集的 atLeast / atMost / exactly 计数阈值、蕴含 ifVariable ⇒ thenVariable，或 notBoth。
- 约束必须有唯一、可理解的来源标签。返回的证词沿用这些标签，不将它们改写成内部子句，再冒充用户原话。
- 一组约束可满足，当且仅当完整枚举中至少存在一个赋值同时满足该组所有约束。没有被纳入的事实不会偷偷加进模型。

## MUS 与 MCS

令约束集为 C。

- 一个 MUS（minimal unsatisfiable subset）是 U ⊆ C，U 本身不可满足，而删除其中任意一项后可满足。这里的“极小”是包含极小；返回每个这样的核心。
- 一个 MCS（minimal correction subset）是 R ⊆ C，撤销 R 后剩余 C\R 可满足，而将 R 中任意一项加回后重新不可满足。这里同样是包含极小；返回每个这样的修复集合。
- 另外分别计算核心最小基数和修复最小基数，并显示达到该基数的数量。包含极小不等于最小基数；某个极小集合未必最短。
- 精确布尔位集缓存所有赋值与子集交集，最多处理 4,096 个赋值、4,096 个约束子集。所有核心与修复都来自显式约束子集，不使用贪心解释或概率排名。

默认例子有三条冲突条件：“甲乙最多一人”“甲必须在场”“乙必须在场”，另有一条不相关的“丙不能在场”。唯一的包含极小冲突核心由前三条组成；有三个包含极小修复，任意撤销其中一条即可恢复可行。改用可行预设后，页面枚举全部两个世界，并将甲标为强制真、丙标为强制假。

## 成熟先例与边界

全部模型枚举已有 [LogicNG 文档](https://logicng.org/documentation/model-counting-enumeration/) 和 [PySAT 模型枚举示例](https://pysathq.github.io/docs/html/api/examples/models.html)；MUS/MCS 的正式定义与枚举背景见 [MARCO 论文](https://markliffiton.com/publications/constraints_liffiton_marco.pdf#page=4)，现成 MUS 提取见 [PySAT MUSX](https://pysathq.github.io/docs/html/api/examples/musx.html)，修复集提取与枚举见 [PySAT LBX](https://pysathq.github.io/docs/api/examples/lbx.html)。这些问题和算法均不是本作发明。本作的窄交互差异是保留输入层的可读约束名称，把全部世界、每个最小冲突和撤销修复放在同一份可携带证词中；这不是交互首创声明。

本页不是 SAT/CNF 通用求解器，不处理多值变量、软权重、概率、开放世界推理、逻辑依赖来源或真实合同/政策/医疗/财务结论。删除一条约束只表示在本模型内撤销一个假设，不代表现实中应该取消它。尚无真实用户效果证据。
