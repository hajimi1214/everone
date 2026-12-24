# 范围 / Range

范围把一份真实 PBDB 出现记录快照中的年龄区间放进明确的时间箱，并列显示中点计数、逐箱可行界，以及每个集合恰落一个允许箱时的全局最低峰与分配证词。它比较的是同一批数据库记录在不同规则下的摘要，不重建化石的真实年代。

## 快照、许可与离线回查

- 查询对象：`Tyrannosaurus`；[PBDB 原始条目查询](https://paleobiodb.org/data1.2/occs/list.json?datainfo&rowcount&base_name=Tyrannosaurus&show=entname,ident&limit=all)。查询使用 `show=entname,ident`，保留录入者与鉴定字段。
- 访问时间：`2026-12-24T19:17:10Z`，对应响应中的 `Thu 2026-12-24 19:17:10 GMT`。在线数据库可能更新，本文数字绑定这份快照，不保证以后同一查询仍返回相同记录。
- 原始响应：[pbdb-response.json](../public/range/pbdb-response.json)，UTF-8 共 **22,711 bytes**；SHA-256 为 `575aa0a298a6f99fd04b417683fee137a27799cfeea4082e1532ae0dd5feb3a8`。
- 最小映射：[records.json](../public/range/records.json)，保留全部 **85 行**，与归档逐行对应；汇总元数据与三组年龄区间见 [data.json](../public/range/data.json)。原始响应与最小映射行数相同，不等于分析时有 85 个独立集合。
- 许可：原始响应声明 `Creative Commons CC0`，链接至 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。此处只转述该响应的数据许可，不将其扩展为所引论文或其他网站素材的许可。

归档中的 `oid → occurrenceId`、`cid → collectionId`、`tna → taxon`、`idn → identification`（缺失时为 `null`）、`eag → olderMa`、`lag → youngerMa`、`oei → intervalLabel`、`rid → referenceId`、`ent → enteredBy`，可在断网时重新映射核对。按 `collectionId` 去重后有 **82 个集合**；本快照同一 collection 的重复行具有相同年龄区间。逐条 occurrence ID、collection ID 和参考文献 ID 保持关联，不能把去重后的计数解释成标本数或动物数。归档只是来源与映射的可核查副本，不是新增科学证据，也不独立验证数据库中的鉴定或地层年龄。

按相同年龄老界、新界汇成三组，Ma 表示距今年龄的百万年：

| 年龄组 | 老界 → 新界（Ma） | 出现记录行数 | 去重 collection 数 |
| --- | --- | --- | --- |
| G1 | 72.2 → 66 | 80 | 77 |
| G2 | 83.6 → 72.2 | 4 | 4 |
| G3 | 83.6 → 66 | 1 | 1 |
| 合计 | — | 85 | 82 |

## 地层字段也不是更细的年龄

范围另外归档了 PBDB show=entname,ident,strat 查询响应 [pbdb-strat-response.json](../public/range/pbdb-strat-response.json)，并保存每个唯一 collection 的 sfm formation 映射 [stratigraphy.json](../public/range/stratigraphy.json)。访问时间为 2026-12-24 19:54:50 UTC；归档 24,647 UTF-8 bytes，SHA-256 为 c21d4caee1e9b0d6ea124c701169a7116fa91110d6d4bab4aa5175c652ec4650。这份稍后的 strat 查询逐条匹配主快照的 **85 个 occurrence ID 和年龄界限**，再映射回 **82 个 collection ID**；引擎未将 formation 当作独立样本或年龄值。

已记录 **16 个 formation 名称**；有 **6 个名称**各关联多于一个 collection，共 **72 个 collection**。Hell Creek 出现在 47 个 collection 上，但其 47 条均只得到相同的宽界 72.2–66 Ma。这提供地层归属上下文，却没有在 formation 内区分 1 Ma 时间箱的依据。把共享 formation 直接强制分到同一个小时间箱会人为添加 PBDB 查询并未提供的同步年代；所以 UI 在逐集合证词旁显示 formation 及这份分配的组成，但它不参与可行箱判定、最小峰优化或下界证明。PBDB 将 sfm 定义为“集合所在的地层 formation（如已知）”，不是该集合在 formation 内的精确年代或垂向顺序，详见其 [occurrences list API field definitions](https://paleobiodb.org/data1.2/occs/list_doc.html)。

## 分箱与三种问题

时间网格从 66 到 84 Ma，支持名义箱宽 0.5、1、2、5 Ma。最后一箱在 84 Ma 截止：**选择 5 Ma 时，末箱为 81–84 Ma，实际只有 3 Ma**，不能把它当成完整的 5 Ma 箱；页面显示集合计数，不按箱长折算速率。

每个 collection 保留一个年龄区间，允许落入与该区间有正长度交集的箱；只有端点相触不算。对箱 `[start,end)`，判据为 `youngerMa < end && olderMa > start`。中点按半开箱归属，最末箱包含最老边界。

1. **中点计数**：每个集合取年龄区间中点，只计入一个箱。这是一种点化规则，不是实测年龄，也不意味着中点更可能。
2. **逐箱界**：对某一箱，可能上界是允许落入该箱的集合数；强制下界是唯一允许该箱的集合数。每箱单独求界，不同箱的上界一般不能由同一份分配同时实现，也不能把各箱下界拼成完整分配。
3. **全局最低峰**：要求全部 82 个集合各恰落一个允许箱，在这些完整分配中最小化最大箱计数。其见证是一份同时满足约束的分配，不是逐箱下界曲线；求解器返回的可行分配也不必唯一。

## 容量下界与可行分配

一个年龄区间对应连续的一段允许箱。算法扫描每个连续箱段 `I`，数出其全部允许箱都被包含在 `I` 内的集合数 `N(I)`。这些集合无法安排到段外，故每箱容量至少为 `ceil(N(I) / 箱数(I))`。取所有连续箱段下界的最大值，得到区间邻接 Hall 容量下界；再以增广匹配构造同容量的完整可行分配。

下界与实际分配的最大箱计数相同，才构成最低峰的双向证词：一份分配说明该容量能实现，一个阻挡段说明容量 `minimumPeak - 1` 不可能。对记录感知的引擎调用，`assignment.byGroup` 给出每组允许箱与逐箱计数；`assignment.collections` 给出真实 `collectionId`、年龄组索引和所选箱，每个 collection 恰出现一次，且所选箱在其允许范围内。把完整的最小映射对象 `records.json` 作为记录参数传入 `analyzeRange(snapshot, 1, records)` 或 `compareRanges(snapshot, records)`，返回的分配 ID 才与 PBDB collection 对应；仅传汇总 `data.json` 时，内部单位由年龄组和序号合成，不能回查成具体 collection。通过真实映射中的 occurrence ID 与 reference ID 可以继续交叉核对。`minimumPeakObstruction` 给出连续箱段索引、受限年龄组索引、必需集合数、较低容量、总槽位及超额；它证明确实有 `N(I) > capacity × 箱数(I)`，不能仅用一条摘要曲线代替这些检查。

## 1 Ma 的可复核见证

默认 1 Ma 网格下：

- 中点计数峰为 **77**：G1 的中点 69.1 Ma 落在 69–70 Ma 箱。
- 单箱可能上界的最大值为 **82**：72–73 Ma 与三组区间都有正长度交集。这只表示每个集合可以分别安排到这个宽箱，不证明 82 个集合存在同一个真实年代。
- 全局最低峰为 **11**：G1 的 77 个集合只允许落入 66–73 Ma 的 7 个箱。若每箱容量为 10，整段只有 `7 × 10 = 70` 个槽位，小于 77，缺少 7 个；这是容量 10 不可能的显式阻挡段。

一份可手工检查的组级可行构造如下：

| 所选箱（Ma） | G1 | G2 | G3 | 该箱总数 |
| --- | --- | --- | --- | --- |
| 66–67、67–68、68–69、69–70、70–71、71–72、72–73，分别 | 各 11 | 各 0 | 各 0 | 各 11 |
| 73–74 | 0 | 4 | 0 | 4 |
| 74–75 | 0 | 0 | 1 | 1 |
| 其余箱 | 0 | 0 | 0 | 0 |

该构造保留 G1/G2/G3 的 77/4/1 个集合，所有分配均合法，峰值为 11；与容量 10 的阻挡证词合起来，确定本模型的最低峰恰为 11。它说明组级见证应满足的计数，不替代引擎给出的逐 collection ID 证词。

## 已有方法与作品边界

[PBDB Navigator](https://paleobiodb.org/navigator/) 已支持按时间与分类群浏览 collection；[PBDB User Guide Version 2.0，§2.6](https://escholarship.org/content/qt9gg7n69f/qt9gg7n69f.pdf) 说明了地图、时间筛选以及从汇总回到 collection 记录的入口。[palaeoverse 的 bin_time 参考文档](https://cran.case.edu/web/packages/palaeoverse/refman/palaeoverse.html#bin_time) 已列出 `mid`（中点）、`majority`（最大重叠）、`all`（覆盖各箱）、`random` 和 `point` 等分箱方法。数据浏览、区间分箱、Hall 容量条件和增广匹配均不是本作首创。

范围的窄价值是把逐箱界、全局完整分配与较低容量的阻挡证词并列，并让这些结果能够回查到真实记录和离线响应。这里不声称优于已有工具，也没有用户研究来证明这种呈现改善理解。

这是**独立集合分配模型**：每个 collection 可分别选择允许箱，忽略共同地层年龄、同一地质单元或其他关联造成的年龄耦合。同属一个年龄组只是允许区间相同，不保证真实年龄独立；匹配在这个放宽模型下可行，不证明分配在真实地层关系中共同可行。

记录数与 collection 数不是丰度或多样性；API 年龄上下界不是实验测年误差、置信区间或概率分布。模型不处理保存与采样偏差、年代相关性、分类修订或灭绝机制，不把同箱解释成真实同时代，也不把最低峰解释成真实历史峰值。
