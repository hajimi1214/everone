# Probe Ledger：两次预选标量测量

这是一个独立的二维 exact BigInt 小实验，不修改 `public/probeledger` 引擎或测试，也不声称原创。模型是一个非空有限凸域 `P ⊂ R²`、目标 `g·z ± r`，以及两次事前选定的测量：

```text
y_i = a_i·z + n_i,       |n_i| ≤ h_i,       ||a_i||₁ ≤ B_i
```

实验把系数的绝对值之和作为方向预算。对固定 pair，两个世界相减后必须满足

```text
d ∈ D = P − P
|a₁·d| ≤ 2h₁
|a₂·d| ≤ 2h₂
```

所以共享目标宽度按差集直接计算为

```text
max { g·d : d ∈ D, |a₁·d| ≤ 2h₁, |a₂·d| ≤ 2h₂ }
```

如果报告目标 `g·z ± r` 的完整区间宽度，则在这个共享宽度上加 `2r`。程序没有把两次读数的实际数值混入事前最坏宽度；它只计算读数未知时的兼容差集。

## 实验方法

[`two-probe.mjs`](two-probe.mjs) 使用 `BigInt` 约分有理数，依次完成：

1. 对 `P` 的顶点两两相减并取凸包得到 `D`。
2. 对每个测量方向裁剪两个半平面 `a_i·d ≤ 2h_i` 与 `−a_i·d ≤ 2h_i`。
3. 用裁剪后多边形的顶点计算 `g` 的 exact support。点和线段退化也保留为合法凸集。
4. 计算 baseline、只用第一次测量、两次测量和交换顺序后的 exact 宽度。
5. 检查方向满足各自的 `L1` budget，并检查第二次测量是否严格降低宽度。

候选方向包括两个坐标轴、target-aligned `(1/2,1/2)` 和 oblique `(2/3,1/3)`；重复方向使用同方向同噪声半宽的独立候选 ID。实验只枚举这些有限 pair，不宣称全局最优 pair。

## 真实运行

运行命令：

```text
node research/probeledger/two-probe.mjs
```

实际输出摘要：

```text
exactPairChecks: 8
strict second-measurement improvements: 4
ineffective repeated directions: 2
order-independent pair checks: 8/8
```

其中 8 个 pair 检查来自 square 的 5 对和 oblique triangle 的 3 对。所有结果都用 exact 分数输出。

## 代表结果

### Square

取 `P=[−1,1]²`、`g=(1,1)`、`r=1/10`，axis 测量的噪声半宽均为 `1/4`。

| pair | baseline target width | first-only target width | pair target width | 结论 |
|---|---:|---:|---:|---|
| axis-x, axis-y | `21/5` | `27/10` | `6/5` | 第二次严格改善 |
| axis-y, axis-x | `21/5` | `27/10` | `6/5` | 顺序不变 |
| axis-x, axis-x-repeat | `21/5` | `27/10` | `27/10` | 重复方向无效 |
| target-aligned, oblique | `21/5` | `6/5` | `6/5` | 第二次无额外改善 |
| axis-x, target-aligned | `21/5` | `27/10` | `6/5` | 第二次严格改善 |

例如 axis-x/axis-y 的共享宽度从 `4` 降到 `1`；加入目标的 `2r=1/5` 后，完整目标宽度从 `27/10` 降到 `6/5`。

### Oblique triangle

取 `P` 的顶点为 `(0,0),(2,0),(0,1)`、`g=(1,2)`、`r=1/5`：

| pair | baseline target width | first-only target width | pair target width | 结论 |
|---|---:|---:|---:|---|
| axis-x, axis-y | `12/5` | `12/5` | `19/10` | 第二次严格改善 |
| target-aligned, oblique | `12/5` | `12/5` | `12/5` | 第二次无改善 |
| target-aligned, target-aligned | `12/5` | `12/5` | `12/5` | 重复方向无效 |

所有 pair 都满足 `orderIndependent=true`。重复方向无效的含义是：同一方向、同一噪声半宽只重复同一个 strip，不是说不同噪声半宽下的重复方向永远无效。

## 结论与限制

本实验确认了固定 pair 的交集公式在这些有限凸多边形、轴/目标对齐/斜向候选上的 exact 计算结果；也找到了第二次测量严格改善、交换顺序不影响结果、以及重复 strip 无效的实际例子。

它没有解决或声称解决：

- 连续方向对的全局最优设计；
- 测量顺序有实际成本或自适应选方向的情形；
- 读数后的条件宽度，而不是事前最坏宽度；
- 相关噪声、方向相关噪声、非 `L1` 成本、三维及更高维因子；
- `P` 的非多面体或无限域。
