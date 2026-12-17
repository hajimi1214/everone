# 固定活动时段确认矩阵

受先前结果启发的固定确认矩阵；不是盲测、独立前瞻研究或真实用户验证。

生成：2026-12-17T05:32:02.199Z；Node v26.15.0；计算耗时 0.142 秒。

原始日期 2026-06-21 仅运行一次 `optimizePlan(scene,{count:2,kind:'sail',objective:'fair'})`（评估 250 次候选），随后冻结全部设施。
固定 UTC+8。四日期 × 三个默认群体，共 12 单元。人数、原始活动时段、几何和透射率沿用默认小院；平移上限 ±1.5 小时，每 0.5 小时一个候选。

## 结果

状态：{"ready":12}。当前窗口 12 条；引擎返回候选 78 条（含零平移，实际平移 66 条）；共保留 90 条窗口记录。
所有记录分别进行粗、细 baseline/proposal 分析，共 180 对。粗采样 30 分钟 / 2 米；细采样 15 分钟 / 1 米。
粗最佳候选改善 6/12 单元；粗细方向稳定 12/12；稳定改善 6/12。最佳候选分类：{"stable-improvement":6,"stable-unchanged":6}。
等日间占用资格（包含当前与全部候选，分母不删除不适用记录）：粗 {"eligible":90}；细 {"eligible":85,"not-applicable-unequal-daylight":5}。

粗采样最佳候选选择规则：在引擎返回的全部候选（含零平移）中取粗采样方案日照人时最低者；1e-9 人时内并列时依次取平移绝对值最小、开始最早者。记录全部并列候选，不在细采样重新选择。
表中变化量均为该采样的候选方案日照人时减去其自身当前方案日照人时，负值表示改善；不跨粗细采样比较绝对值。

| 日期 | 群体（人数） | 状态 / 候选数 | 当前 | 粗最佳候选 | 粗 Δ 人时 | 细 Δ 人时 | 细等日间占用 | 方向分类 |
| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| 2026-03-21 | 老人休憩（9） | ready / 7 | 11:00–15:00 | 09:30–13:30 | -3.0000 | -3.1250 | eligible | stable-improvement |
| 2026-03-21 | 儿童游戏（18） | ready / 7 | 12:00–16:00 | 13:30–17:30 | -17.8022 | -17.9505 | eligible | stable-improvement |
| 2026-03-21 | 公交候车（6） | ready / 6 | 11:00–17:00 | 11:00–17:00 | 0.0000 | 0.0000 | eligible | stable-unchanged |
| 2026-06-21 | 老人休憩（9） | ready / 7 | 11:00–15:00 | 09:30–13:30 | -4.5000 | -3.9375 | eligible | stable-improvement |
| 2026-06-21 | 儿童游戏（18） | ready / 7 | 12:00–16:00 | 12:00–16:00 | 0.0000 | 0.0000 | eligible | stable-unchanged |
| 2026-06-21 | 公交候车（6） | ready / 7 | 11:00–17:00 | 11:00–17:00 | 0.0000 | 0.0000 | eligible | stable-unchanged |
| 2026-09-21 | 老人休憩（9） | ready / 7 | 11:00–15:00 | 09:30–13:30 | -3.0000 | -2.8750 | eligible | stable-improvement |
| 2026-09-21 | 儿童游戏（18） | ready / 7 | 12:00–16:00 | 13:30–17:30 | -17.0110 | -16.5165 | eligible | stable-improvement |
| 2026-09-21 | 公交候车（6） | ready / 6 | 11:00–17:00 | 11:00–17:00 | 0.0000 | 0.0000 | eligible | stable-unchanged |
| 2026-12-21 | 老人休憩（9） | ready / 7 | 11:00–15:00 | 11:00–15:00 | 0.0000 | 0.0000 | eligible | stable-unchanged |
| 2026-12-21 | 儿童游戏（18） | ready / 6 | 12:00–16:00 | 10:30–14:30 | -1.9780 | -1.0879 | eligible | stable-improvement |
| 2026-12-21 | 公交候车（6） | ready / 4 | 11:00–17:00 | 11:00–17:00 | 0.0000 | 0.0000 | eligible | stable-unchanged |

探索门槛：达到。存在至少两个群体，在共同的至少两个日期（至少一个非六月）上，粗采样最佳候选在粗、细各自相对当前时段均等日间占用且严格减少方案直射日照人时。
稳定改善涉及群体：child-play、older-rest；日期：2026-03-21、2026-06-21、2026-09-21、2026-12-21。
完整交叉见证：`[{"zoneIds":["child-play","older-rest"],"dates":["2026-03-21","2026-09-21"]}]`。

## 冻结设施

| ID | 类型 | x（东） | z（南） | 宽 × 深（米） | 高（米） | 透射率 | 新增 |
| --- | --- | ---: | ---: | --- | ---: | ---: | --- |
| west-building | building | 9 | 29 | 14 × 7 | 8.5 | 0 | false |
| east-building | building | 42 | 7 | 10 × 8 | 6.5 | 0 | false |
| old-tree | tree | 26 | 18 | 6 × 6 | 5.5 | 0.16 | false |
| edge-tree | tree | 44 | 24 | 5 × 5 | 5 | 0.18 | false |
| commonshade-sail-1 | sail | 20 | 17 | 6 × 6 | 3.5 | 0 | true |
| commonshade-sail-2 | sail | 28.5 | 25 | 6 × 6 | 3.5 | 0 | true |

## 全部窗口与等日间占用资格

每单元保留当前窗口以及 API 返回的每个候选（包括与当前相同的零平移）。日间时长列依次为 baseline/proposal；与同一采样当前时长不等时，变化量置为不适用，绝对复算值仍完整保留。baseline 是移除新增设施后的场景，proposal 是冻结设施方案。

### 2026-03-21/older-rest · 老人休憩

状态 `ready`；原始 11:00–15:00；9 人；粗最佳并列窗口 ID：`["2026-03-21/older-rest/candidate/9.5-13.5"]`。

| 类型 | 时段 | 采样 | 日间小时 B/P | baseline 人时 | proposal 人时 | 相对本采样当前 Δ 人时 | 等日间 | 资格 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| current | 11:00–15:00 | coarse | 4.00/4.00 | 36.0000 | 34.0000 | 0.0000 | true | eligible |
| current | 11:00–15:00 | fine | 4.00/4.00 | 36.0000 | 33.8750 | 0.0000 | true | eligible |
| candidate | 09:30–13:30 | coarse | 4.00/4.00 | 36.0000 | 31.0000 | -3.0000 | true | eligible |
| candidate | 09:30–13:30 | fine | 4.00/4.00 | 35.9475 | 30.7500 | -3.1250 | true | eligible |
| candidate | 10:00–14:00 | coarse | 4.00/4.00 | 36.0000 | 32.0000 | -2.0000 | true | eligible |
| candidate | 10:00–14:00 | fine | 4.00/4.00 | 36.0000 | 32.0000 | -1.8750 | true | eligible |
| candidate | 10:30–14:30 | coarse | 4.00/4.00 | 36.0000 | 33.0000 | -1.0000 | true | eligible |
| candidate | 10:30–14:30 | fine | 4.00/4.00 | 36.0000 | 33.0000 | -0.8750 | true | eligible |
| candidate | 11:00–15:00 | coarse | 4.00/4.00 | 36.0000 | 34.0000 | 0.0000 | true | eligible |
| candidate | 11:00–15:00 | fine | 4.00/4.00 | 36.0000 | 33.8750 | 0.0000 | true | eligible |
| candidate | 11:30–15:30 | coarse | 4.00/4.00 | 36.0000 | 34.5000 | 0.5000 | true | eligible |
| candidate | 11:30–15:30 | fine | 4.00/4.00 | 36.0000 | 34.6250 | 0.7500 | true | eligible |
| candidate | 12:00–16:00 | coarse | 4.00/4.00 | 36.0000 | 35.0000 | 1.0000 | true | eligible |
| candidate | 12:00–16:00 | fine | 4.00/4.00 | 36.0000 | 35.1250 | 1.2500 | true | eligible |
| candidate | 12:30–16:30 | coarse | 4.00/4.00 | 36.0000 | 35.5000 | 1.5000 | true | eligible |
| candidate | 12:30–16:30 | fine | 4.00/4.00 | 36.0000 | 35.6250 | 1.7500 | true | eligible |

### 2026-03-21/child-play · 儿童游戏

状态 `ready`；原始 12:00–16:00；18 人；粗最佳并列窗口 ID：`["2026-03-21/child-play/candidate/13.5-17.5"]`。

| 类型 | 时段 | 采样 | 日间小时 B/P | baseline 人时 | proposal 人时 | 相对本采样当前 Δ 人时 | 等日间 | 资格 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| current | 12:00–16:00 | coarse | 4.00/4.00 | 69.4286 | 50.4396 | 0.0000 | true | eligible |
| current | 12:00–16:00 | fine | 4.00/4.00 | 69.1319 | 50.5385 | 0.0000 | true | eligible |
| candidate | 10:30–14:30 | coarse | 4.00/4.00 | 72.0000 | 55.3846 | 4.9451 | true | eligible |
| candidate | 10:30–14:30 | fine | 4.00/4.00 | 72.0000 | 55.5824 | 5.0440 | true | eligible |
| candidate | 11:00–15:00 | coarse | 4.00/4.00 | 72.0000 | 54.5934 | 4.1538 | true | eligible |
| candidate | 11:00–15:00 | fine | 4.00/4.00 | 72.0000 | 54.5934 | 4.0549 | true | eligible |
| candidate | 11:30–15:30 | coarse | 4.00/4.00 | 72.0000 | 53.8022 | 3.3626 | true | eligible |
| candidate | 11:30–15:30 | fine | 4.00/4.00 | 71.7033 | 53.5055 | 2.9670 | true | eligible |
| candidate | 12:00–16:00 | coarse | 4.00/4.00 | 69.4286 | 50.4396 | 0.0000 | true | eligible |
| candidate | 12:00–16:00 | fine | 4.00/4.00 | 69.1319 | 50.5385 | 0.0000 | true | eligible |
| candidate | 12:30–16:30 | coarse | 4.00/4.00 | 62.9011 | 45.0989 | -5.3407 | true | eligible |
| candidate | 12:30–16:30 | fine | 4.00/4.00 | 62.8516 | 44.8516 | -5.6868 | true | eligible |
| candidate | 13:00–17:00 | coarse | 4.00/4.00 | 53.9011 | 38.4725 | -11.9670 | true | eligible |
| candidate | 13:00–17:00 | fine | 4.00/4.00 | 53.9011 | 38.2747 | -12.2637 | true | eligible |
| candidate | 13:30–17:30 | coarse | 4.00/4.00 | 45.6923 | 32.6374 | -17.8022 | true | eligible |
| candidate | 13:30–17:30 | fine | 4.00/4.00 | 45.8407 | 32.5879 | -17.9505 | true | eligible |

### 2026-03-21/bus-queue · 公交候车

状态 `ready`；原始 11:00–17:00；6 人；粗最佳并列窗口 ID：`["2026-03-21/bus-queue/candidate/11-17","2026-03-21/bus-queue/candidate/11.5-17.5"]`。

| 类型 | 时段 | 采样 | 日间小时 B/P | baseline 人时 | proposal 人时 | 相对本采样当前 Δ 人时 | 等日间 | 资格 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| current | 11:00–17:00 | coarse | 6.00/6.00 | 26.1720 | 21.6720 | 0.0000 | true | eligible |
| current | 11:00–17:00 | fine | 6.00/6.00 | 26.4555 | 21.7680 | 0.0000 | true | eligible |
| candidate | 09:30–15:30 | coarse | 6.00/6.00 | 26.8020 | 26.8020 | 5.1300 | true | eligible |
| candidate | 09:30–15:30 | fine | 6.00/6.00 | 27.1170 | 26.9295 | 5.1615 | true | eligible |
| candidate | 10:00–16:00 | coarse | 6.00/6.00 | 26.1720 | 25.4220 | 3.7500 | true | eligible |
| candidate | 10:00–16:00 | fine | 6.00/6.00 | 26.4555 | 25.5180 | 3.7500 | true | eligible |
| candidate | 10:30–16:30 | coarse | 6.00/6.00 | 26.1720 | 23.9220 | 2.2500 | true | eligible |
| candidate | 10:30–16:30 | fine | 6.00/6.00 | 26.4555 | 23.8305 | 2.0625 | true | eligible |
| candidate | 11:00–17:00 | coarse | 6.00/6.00 | 26.1720 | 21.6720 | 0.0000 | true | eligible |
| candidate | 11:00–17:00 | fine | 6.00/6.00 | 26.4555 | 21.7680 | 0.0000 | true | eligible |
| candidate | 11:30–17:30 | coarse | 6.00/6.00 | 26.1720 | 21.6720 | 0.0000 | true | eligible |
| candidate | 11:30–17:30 | fine | 6.00/6.00 | 26.5500 | 21.6750 | -0.0930 | true | eligible |
| candidate | 12:00–18:00 | coarse | 6.00/6.00 | 26.5500 | 22.0500 | 0.3780 | true | eligible |
| candidate | 12:00–18:00 | fine | 6.00/6.00 | 26.8650 | 21.9900 | 0.2220 | true | eligible |

### 2026-06-21/older-rest · 老人休憩

状态 `ready`；原始 11:00–15:00；9 人；粗最佳并列窗口 ID：`["2026-06-21/older-rest/candidate/9.5-13.5"]`。

| 类型 | 时段 | 采样 | 日间小时 B/P | baseline 人时 | proposal 人时 | 相对本采样当前 Δ 人时 | 等日间 | 资格 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| current | 11:00–15:00 | coarse | 4.00/4.00 | 36.0000 | 33.0000 | 0.0000 | true | eligible |
| current | 11:00–15:00 | fine | 4.00/4.00 | 36.0000 | 32.8125 | 0.0000 | true | eligible |
| candidate | 09:30–13:30 | coarse | 4.00/4.00 | 36.0000 | 28.5000 | -4.5000 | true | eligible |
| candidate | 09:30–13:30 | fine | 4.00/4.00 | 36.0000 | 28.8750 | -3.9375 | true | eligible |
| candidate | 10:00–14:00 | coarse | 4.00/4.00 | 36.0000 | 30.0000 | -3.0000 | true | eligible |
| candidate | 10:00–14:00 | fine | 4.00/4.00 | 36.0000 | 30.3750 | -2.4375 | true | eligible |
| candidate | 10:30–14:30 | coarse | 4.00/4.00 | 36.0000 | 31.5000 | -1.5000 | true | eligible |
| candidate | 10:30–14:30 | fine | 4.00/4.00 | 36.0000 | 31.6875 | -1.1250 | true | eligible |
| candidate | 11:00–15:00 | coarse | 4.00/4.00 | 36.0000 | 33.0000 | 0.0000 | true | eligible |
| candidate | 11:00–15:00 | fine | 4.00/4.00 | 36.0000 | 32.8125 | 0.0000 | true | eligible |
| candidate | 11:30–15:30 | coarse | 4.00/4.00 | 36.0000 | 33.7500 | 0.7500 | true | eligible |
| candidate | 11:30–15:30 | fine | 4.00/4.00 | 36.0000 | 33.7500 | 0.9375 | true | eligible |
| candidate | 12:00–16:00 | coarse | 4.00/4.00 | 36.0000 | 34.5000 | 1.5000 | true | eligible |
| candidate | 12:00–16:00 | fine | 4.00/4.00 | 36.0000 | 34.5000 | 1.6875 | true | eligible |
| candidate | 12:30–16:30 | coarse | 4.00/4.00 | 36.0000 | 35.2500 | 2.2500 | true | eligible |
| candidate | 12:30–16:30 | fine | 4.00/4.00 | 36.0000 | 35.2500 | 2.4375 | true | eligible |

### 2026-06-21/child-play · 儿童游戏

状态 `ready`；原始 12:00–16:00；18 人；粗最佳并列窗口 ID：`["2026-06-21/child-play/candidate/12-16"]`。

| 类型 | 时段 | 采样 | 日间小时 B/P | baseline 人时 | proposal 人时 | 相对本采样当前 Δ 人时 | 等日间 | 资格 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| current | 12:00–16:00 | coarse | 4.00/4.00 | 72.0000 | 42.3297 | 0.0000 | true | eligible |
| current | 12:00–16:00 | fine | 4.00/4.00 | 71.9011 | 44.0110 | 0.0000 | true | eligible |
| candidate | 10:30–14:30 | coarse | 4.00/4.00 | 72.0000 | 47.0769 | 4.7473 | true | eligible |
| candidate | 10:30–14:30 | fine | 4.00/4.00 | 72.0000 | 46.7802 | 2.7692 | true | eligible |
| candidate | 11:00–15:00 | coarse | 4.00/4.00 | 72.0000 | 45.8901 | 3.5604 | true | eligible |
| candidate | 11:00–15:00 | fine | 4.00/4.00 | 72.0000 | 45.5934 | 1.5824 | true | eligible |
| candidate | 11:30–15:30 | coarse | 4.00/4.00 | 72.0000 | 44.1099 | 1.7802 | true | eligible |
| candidate | 11:30–15:30 | fine | 4.00/4.00 | 72.0000 | 44.7033 | 0.6923 | true | eligible |
| candidate | 12:00–16:00 | coarse | 4.00/4.00 | 72.0000 | 42.3297 | 0.0000 | true | eligible |
| candidate | 12:00–16:00 | fine | 4.00/4.00 | 71.9011 | 44.0110 | 0.0000 | true | eligible |
| candidate | 12:30–16:30 | coarse | 4.00/4.00 | 71.8022 | 42.7253 | 0.3956 | true | eligible |
| candidate | 12:30–16:30 | fine | 4.00/4.00 | 71.4046 | 43.2178 | -0.7932 | true | eligible |
| candidate | 13:00–17:00 | coarse | 4.00/4.00 | 70.9714 | 42.4879 | 0.1582 | true | eligible |
| candidate | 13:00–17:00 | fine | 4.00/4.00 | 70.6905 | 43.0971 | -0.9138 | true | eligible |
| candidate | 13:30–17:30 | coarse | 4.00/4.00 | 70.3068 | 42.7134 | 0.3837 | true | eligible |
| candidate | 13:30–17:30 | fine | 4.00/4.00 | 70.2336 | 43.8765 | -0.1345 | true | eligible |

### 2026-06-21/bus-queue · 公交候车

状态 `ready`；原始 11:00–17:00；6 人；粗最佳并列窗口 ID：`["2026-06-21/bus-queue/candidate/11-17","2026-06-21/bus-queue/candidate/11.5-17.5"]`。

| 类型 | 时段 | 采样 | 日间小时 B/P | baseline 人时 | proposal 人时 | 相对本采样当前 Δ 人时 | 等日间 | 资格 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| current | 11:00–17:00 | coarse | 6.00/6.00 | 33.7320 | 33.4320 | 0.0000 | true | eligible |
| current | 11:00–17:00 | fine | 6.00/6.00 | 33.1335 | 32.7210 | 0.0000 | true | eligible |
| candidate | 09:30–15:30 | coarse | 6.00/6.00 | 33.8580 | 33.8580 | 0.4260 | true | eligible |
| candidate | 09:30–15:30 | fine | 6.00/6.00 | 33.2910 | 33.2910 | 0.5700 | true | eligible |
| candidate | 10:00–16:00 | coarse | 6.00/6.00 | 33.7320 | 33.7320 | 0.3000 | true | eligible |
| candidate | 10:00–16:00 | fine | 6.00/6.00 | 33.1335 | 33.0585 | 0.3375 | true | eligible |
| candidate | 10:30–16:30 | coarse | 6.00/6.00 | 33.7320 | 33.5820 | 0.1500 | true | eligible |
| candidate | 10:30–16:30 | fine | 6.00/6.00 | 33.1335 | 32.9085 | 0.1875 | true | eligible |
| candidate | 11:00–17:00 | coarse | 6.00/6.00 | 33.7320 | 33.4320 | 0.0000 | true | eligible |
| candidate | 11:00–17:00 | fine | 6.00/6.00 | 33.1335 | 32.7210 | 0.0000 | true | eligible |
| candidate | 11:30–17:30 | coarse | 6.00/6.00 | 33.7320 | 33.4320 | 0.0000 | true | eligible |
| candidate | 11:30–17:30 | fine | 6.00/6.00 | 33.1965 | 32.7840 | 0.0630 | true | eligible |
| candidate | 12:00–18:00 | coarse | 6.00/6.00 | 33.8580 | 33.5580 | 0.1260 | true | eligible |
| candidate | 12:00–18:00 | fine | 6.00/6.00 | 33.3540 | 32.9415 | 0.2205 | true | eligible |
| candidate | 12:30–18:30 | coarse | 6.00/6.00 | 33.9840 | 33.6840 | 0.2520 | true | eligible |
| candidate | 12:30–18:30 | fine | 6.00/6.00 | 33.5745 | 33.1620 | 0.4410 | true | eligible |

### 2026-09-21/older-rest · 老人休憩

状态 `ready`；原始 11:00–15:00；9 人；粗最佳并列窗口 ID：`["2026-09-21/older-rest/candidate/9.5-13.5"]`。

| 类型 | 时段 | 采样 | 日间小时 B/P | baseline 人时 | proposal 人时 | 相对本采样当前 Δ 人时 | 等日间 | 资格 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| current | 11:00–15:00 | coarse | 4.00/4.00 | 36.0000 | 34.5000 | 0.0000 | true | eligible |
| current | 11:00–15:00 | fine | 4.00/4.00 | 36.0000 | 34.1250 | 0.0000 | true | eligible |
| candidate | 09:30–13:30 | coarse | 4.00/4.00 | 36.0000 | 31.5000 | -3.0000 | true | eligible |
| candidate | 09:30–13:30 | fine | 4.00/4.00 | 36.0000 | 31.2500 | -2.8750 | true | eligible |
| candidate | 10:00–14:00 | coarse | 4.00/4.00 | 36.0000 | 32.5000 | -2.0000 | true | eligible |
| candidate | 10:00–14:00 | fine | 4.00/4.00 | 36.0000 | 32.3750 | -1.7500 | true | eligible |
| candidate | 10:30–14:30 | coarse | 4.00/4.00 | 36.0000 | 33.5000 | -1.0000 | true | eligible |
| candidate | 10:30–14:30 | fine | 4.00/4.00 | 36.0000 | 33.3750 | -0.7500 | true | eligible |
| candidate | 11:00–15:00 | coarse | 4.00/4.00 | 36.0000 | 34.5000 | 0.0000 | true | eligible |
| candidate | 11:00–15:00 | fine | 4.00/4.00 | 36.0000 | 34.1250 | 0.0000 | true | eligible |
| candidate | 11:30–15:30 | coarse | 4.00/4.00 | 36.0000 | 35.0000 | 0.5000 | true | eligible |
| candidate | 11:30–15:30 | fine | 4.00/4.00 | 36.0000 | 34.7500 | 0.6250 | true | eligible |
| candidate | 12:00–16:00 | coarse | 4.00/4.00 | 36.0000 | 35.5000 | 1.0000 | true | eligible |
| candidate | 12:00–16:00 | fine | 4.00/4.00 | 36.0000 | 35.2500 | 1.1250 | true | eligible |
| candidate | 12:30–16:30 | coarse | 4.00/4.00 | 36.0000 | 36.0000 | 1.5000 | true | eligible |
| candidate | 12:30–16:30 | fine | 4.00/4.00 | 36.0000 | 35.6250 | 1.5000 | true | eligible |

### 2026-09-21/child-play · 儿童游戏

状态 `ready`；原始 12:00–16:00；18 人；粗最佳并列窗口 ID：`["2026-09-21/child-play/candidate/13.5-17.5"]`。

| 类型 | 时段 | 采样 | 日间小时 B/P | baseline 人时 | proposal 人时 | 相对本采样当前 Δ 人时 | 等日间 | 资格 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| current | 12:00–16:00 | coarse | 4.00/4.00 | 66.4615 | 47.4725 | 0.0000 | true | eligible |
| current | 12:00–16:00 | fine | 4.00/4.00 | 66.6593 | 46.9286 | 0.0000 | true | eligible |
| candidate | 10:30–14:30 | coarse | 4.00/4.00 | 72.0000 | 55.3846 | 7.9121 | true | eligible |
| candidate | 10:30–14:30 | fine | 4.00/4.00 | 72.0000 | 54.9890 | 8.0604 | true | eligible |
| candidate | 11:00–15:00 | coarse | 4.00/4.00 | 72.0000 | 54.5934 | 7.1209 | true | eligible |
| candidate | 11:00–15:00 | fine | 4.00/4.00 | 72.0000 | 54.1978 | 7.2692 | true | eligible |
| candidate | 11:30–15:30 | coarse | 4.00/4.00 | 70.6154 | 52.4176 | 4.9451 | true | eligible |
| candidate | 11:30–15:30 | fine | 4.00/4.00 | 70.7143 | 51.7253 | 4.7967 | true | eligible |
| candidate | 12:00–16:00 | coarse | 4.00/4.00 | 66.4615 | 47.4725 | 0.0000 | true | eligible |
| candidate | 12:00–16:00 | fine | 4.00/4.00 | 66.6593 | 46.9286 | 0.0000 | true | eligible |
| candidate | 12:30–16:30 | coarse | 4.00/4.00 | 58.1538 | 41.1429 | -6.3297 | true | eligible |
| candidate | 12:30–16:30 | fine | 4.00/4.00 | 58.7473 | 40.4505 | -6.4780 | true | eligible |
| candidate | 13:00–17:00 | coarse | 4.00/4.00 | 49.1538 | 34.5165 | -12.9560 | true | eligible |
| candidate | 13:00–17:00 | fine | 4.00/4.00 | 50.0934 | 34.1703 | -12.7582 | true | eligible |
| candidate | 13:30–17:30 | coarse | 4.00/4.00 | 42.7253 | 30.4615 | -17.0110 | true | eligible |
| candidate | 13:30–17:30 | fine | 4.00/4.00 | 43.9615 | 30.4121 | -16.5165 | true | eligible |

### 2026-09-21/bus-queue · 公交候车

状态 `ready`；原始 11:00–17:00；6 人；粗最佳并列窗口 ID：`["2026-09-21/bus-queue/candidate/11-17"]`。

| 类型 | 时段 | 采样 | 日间小时 B/P | baseline 人时 | proposal 人时 | 相对本采样当前 Δ 人时 | 等日间 | 资格 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| current | 11:00–17:00 | coarse | 6.00/6.00 | 26.2980 | 21.0480 | 0.0000 | true | eligible |
| current | 11:00–17:00 | fine | 6.00/6.00 | 26.8650 | 22.9650 | 0.0000 | true | eligible |
| candidate | 09:30–15:30 | coarse | 6.00/6.00 | 26.6760 | 25.9260 | 4.8780 | true | eligible |
| candidate | 09:30–15:30 | fine | 6.00/6.00 | 27.0855 | 26.6355 | 3.6705 | true | eligible |
| candidate | 10:00–16:00 | coarse | 6.00/6.00 | 26.2980 | 24.7980 | 3.7500 | true | eligible |
| candidate | 10:00–16:00 | fine | 6.00/6.00 | 26.8650 | 25.6650 | 2.7000 | true | eligible |
| candidate | 10:30–16:30 | coarse | 6.00/6.00 | 26.2980 | 22.5480 | 1.5000 | true | eligible |
| candidate | 10:30–16:30 | fine | 6.00/6.00 | 26.8650 | 24.0150 | 1.0500 | true | eligible |
| candidate | 11:00–17:00 | coarse | 6.00/6.00 | 26.2980 | 21.0480 | 0.0000 | true | eligible |
| candidate | 11:00–17:00 | fine | 6.00/6.00 | 26.8650 | 22.9650 | 0.0000 | true | eligible |
| candidate | 11:30–17:30 | coarse | 6.00/6.00 | 26.5500 | 21.3000 | 0.2520 | true | eligible |
| candidate | 11:30–17:30 | fine | 6.00/6.00 | 27.0855 | 23.1855 | 0.2205 | true | eligible |
| candidate | 12:00–18:00 | coarse | 6.00/6.00 | 26.9280 | 21.6780 | 0.6300 | true | eligible |
| candidate | 12:00–18:00 | fine | 5.75/5.75 | 26.0265 | 22.1265 | 不适用 | false | not-applicable-unequal-daylight |

### 2026-12-21/older-rest · 老人休憩

状态 `ready`；原始 11:00–15:00；9 人；粗最佳并列窗口 ID：`["2026-12-21/older-rest/candidate/11-15"]`。

| 类型 | 时段 | 采样 | 日间小时 B/P | baseline 人时 | proposal 人时 | 相对本采样当前 Δ 人时 | 等日间 | 资格 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| current | 11:00–15:00 | coarse | 4.00/4.00 | 5.2500 | 4.5000 | 0.0000 | true | eligible |
| current | 11:00–15:00 | fine | 4.00/4.00 | 5.3125 | 4.9063 | 0.0000 | true | eligible |
| candidate | 09:30–13:30 | coarse | 4.00/4.00 | 12.0000 | 11.2500 | 6.7500 | true | eligible |
| candidate | 09:30–13:30 | fine | 4.00/4.00 | 11.5938 | 10.6875 | 5.7813 | true | eligible |
| candidate | 10:00–14:00 | coarse | 4.00/4.00 | 9.0000 | 8.2500 | 3.7500 | true | eligible |
| candidate | 10:00–14:00 | fine | 4.00/4.00 | 8.5313 | 7.6250 | 2.7187 | true | eligible |
| candidate | 10:30–14:30 | coarse | 4.00/4.00 | 6.7500 | 6.0000 | 1.5000 | true | eligible |
| candidate | 10:30–14:30 | fine | 4.00/4.00 | 6.3750 | 5.7500 | 0.8438 | true | eligible |
| candidate | 11:00–15:00 | coarse | 4.00/4.00 | 5.2500 | 4.5000 | 0.0000 | true | eligible |
| candidate | 11:00–15:00 | fine | 4.00/4.00 | 5.3125 | 4.9063 | 0.0000 | true | eligible |
| candidate | 11:30–15:30 | coarse | 4.00/4.00 | 5.2500 | 4.7500 | 0.2500 | true | eligible |
| candidate | 11:30–15:30 | fine | 4.00/4.00 | 5.2813 | 5.0625 | 0.1563 | true | eligible |
| candidate | 12:00–16:00 | coarse | 4.00/4.00 | 6.0000 | 5.7500 | 1.2500 | true | eligible |
| candidate | 12:00–16:00 | fine | 4.00/4.00 | 6.3750 | 6.2813 | 1.3750 | true | eligible |
| candidate | 12:30–16:30 | coarse | 4.00/4.00 | 8.5000 | 8.5000 | 4.0000 | true | eligible |
| candidate | 12:30–16:30 | fine | 4.00/4.00 | 8.8438 | 8.8438 | 3.9375 | true | eligible |

### 2026-12-21/child-play · 儿童游戏

状态 `ready`；原始 12:00–16:00；18 人；粗最佳并列窗口 ID：`["2026-12-21/child-play/candidate/10.5-14.5"]`。

| 类型 | 时段 | 采样 | 日间小时 B/P | baseline 人时 | proposal 人时 | 相对本采样当前 Δ 人时 | 等日间 | 资格 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| current | 12:00–16:00 | coarse | 4.00/4.00 | 71.6044 | 66.8571 | 0.0000 | true | eligible |
| current | 12:00–16:00 | fine | 4.00/4.00 | 71.1593 | 67.9945 | 0.0000 | true | eligible |
| candidate | 10:30–14:30 | coarse | 4.00/4.00 | 72.0000 | 64.8791 | -1.9780 | true | eligible |
| candidate | 10:30–14:30 | fine | 4.00/4.00 | 72.0000 | 66.9066 | -1.0879 | true | eligible |
| candidate | 11:00–15:00 | coarse | 4.00/4.00 | 72.0000 | 65.6703 | -1.1868 | true | eligible |
| candidate | 11:00–15:00 | fine | 4.00/4.00 | 72.0000 | 67.2527 | -0.7418 | true | eligible |
| candidate | 11:30–15:30 | coarse | 4.00/4.00 | 72.0000 | 66.4615 | -0.3956 | true | eligible |
| candidate | 11:30–15:30 | fine | 4.00/4.00 | 71.8022 | 67.6484 | -0.3462 | true | eligible |
| candidate | 12:00–16:00 | coarse | 4.00/4.00 | 71.6044 | 66.8571 | 0.0000 | true | eligible |
| candidate | 12:00–16:00 | fine | 4.00/4.00 | 71.1593 | 67.9945 | 0.0000 | true | eligible |
| candidate | 12:30–16:30 | coarse | 4.00/4.00 | 70.0220 | 66.4615 | -0.3956 | true | eligible |
| candidate | 12:30–16:30 | fine | 4.00/4.00 | 69.7253 | 67.6484 | -0.3462 | true | eligible |
| candidate | 13:00–17:00 | coarse | 4.00/4.00 | 67.6484 | 65.2747 | -1.5824 | true | eligible |
| candidate | 13:00–17:00 | fine | 3.75/3.75 | 64.0879 | 62.6044 | 不适用 | false | not-applicable-unequal-daylight |

### 2026-12-21/bus-queue · 公交候车

状态 `ready`；原始 11:00–17:00；6 人；粗最佳并列窗口 ID：`["2026-12-21/bus-queue/candidate/11-17"]`。

| 类型 | 时段 | 采样 | 日间小时 B/P | baseline 人时 | proposal 人时 | 相对本采样当前 Δ 人时 | 等日间 | 资格 |
| --- | --- | --- | --- | ---: | ---: | ---: | --- | --- |
| current | 11:00–17:00 | coarse | 6.00/6.00 | 21.7440 | 21.4440 | 0.0000 | true | eligible |
| current | 11:00–17:00 | fine | 5.75/5.75 | 21.7230 | 21.1230 | 0.0000 | true | eligible |
| candidate | 09:30–15:30 | coarse | 6.00/6.00 | 30.7440 | 30.4440 | 9.0000 | true | eligible |
| candidate | 09:30–15:30 | fine | 6.00/6.00 | 30.7230 | 30.1230 | 不适用 | false | not-applicable-unequal-daylight |
| candidate | 10:00–16:00 | coarse | 6.00/6.00 | 27.7440 | 27.4440 | 6.0000 | true | eligible |
| candidate | 10:00–16:00 | fine | 6.00/6.00 | 27.7230 | 27.1230 | 不适用 | false | not-applicable-unequal-daylight |
| candidate | 10:30–16:30 | coarse | 6.00/6.00 | 24.7440 | 24.4440 | 3.0000 | true | eligible |
| candidate | 10:30–16:30 | fine | 6.00/6.00 | 24.7230 | 24.1230 | 不适用 | false | not-applicable-unequal-daylight |
| candidate | 11:00–17:00 | coarse | 6.00/6.00 | 21.7440 | 21.4440 | 0.0000 | true | eligible |
| candidate | 11:00–17:00 | fine | 5.75/5.75 | 21.7230 | 21.1230 | 0.0000 | true | eligible |

## 复现与文件

首次生成前执行只读 preflight；该模式也会完整计算与验证所有待输出记录，但不写文件。默认模式在同样的完整 preflight 之后以 `wx` 写入 JSON 与 Markdown，已有任一输出即拒绝覆盖。

```powershell
node research/windows/occupancy-window-matrix.mjs --preflight
node research/windows/occupancy-window-matrix.mjs
node research/windows/occupancy-window-matrix.mjs --verify research/windows/occupancy-window-matrix-v1.json
node --test research/windows/occupancy-window-matrix.test.mjs
```

`--verify` 只读校验输入与脚本的 SHA-256、内嵌源码、JSON 内容完整性、配套 Markdown 与所有汇总，并重新优化一次后完整重建十二单元的粗细分析；重算不会修改保存的方案或结果。

JSON：`D:\everone\research\windows\occupancy-window-matrix-v1.json`

Markdown：`D:\everone\research\windows\occupancy-window-matrix-v1.md`

原始场景 SHA-256：`3816ac658813e1ef28982664a217d7247e7ce01a8f0cecb51cb59906d1193db9`

冻结设施 SHA-256：`f33db51c2a99821fbf897c61de5456258263da1505204b6ab46befac77e46848`

| 输入绝对路径 | 字节 | SHA-256 |
| --- | ---: | --- |
| D:\everone\public\presets.mjs | 1252 | b65407854896e5c8d38e85c3ec100ab321be6507055d5bdce1e90b8d5b8a61ca |
| D:\everone\public\project.mjs | 11393 | 1fa55b5d4c8b5d68cbe7cb14d39c9803b58bf81d7e571eb775841dbe73a9613c |
| D:\everone\public\engine\analysis.mjs | 13672 | 09d8d251d734649726df26fbde74de99994cefcac7303aad51e0c595fb77c21c |
| D:\everone\public\engine\windows.mjs | 3980 | 80f6d4e414486cb35460c2b872d43b30d94f2217a91af57cbf06d85beef2e30a |
| D:\everone\public\engine\geometry.mjs | 5869 | 6b6bc8e81478c5904d38ef90373baa8a0a144d61cbef9ea17d0793712c119983 |
| D:\everone\public\engine\solar.mjs | 3124 | 5a0792d2b3f2a5e4f09c0ad8903410a19bdf568349f59d52d318350782e154a4 |
| D:\everone\research\windows\occupancy-window-matrix.mjs | 32500 | dd94924d62a09f82052adc0a8f1b558f260e2df819096f06099bebf9898d65c1 |

## 解释边界

- 同一虚构小院与一套六月优化后冻结的设施；仅改日期和单个活动时段，不改人数、原始时段定义、固定 UTC+8、几何或任何透射率。
- 每种采样只与其自身当前时段比较；细采样不等日间占用时保留原始复算值、将时段变化量与方向标为不适用，不从分母删除。
- 15 分钟 / 1 米同时改变时间与空间采样，只是固定方案的数值方向检查，不能分离两种误差，也不是真值或误差界。
- 各单元的时段替代是分别计算的条件方案；不推断活动可移动、全年表现、个体轨迹、温度、UV、健康安全或工程适用性。
