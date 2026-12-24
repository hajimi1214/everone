# 众轮 / Many Rings

众轮是一则可逐行核对的年份见证，不是一套通用树轮重建工具。它并列读取 Arizona 的 Grasshopper Recollection（AZ523）档案中 **1929 与 1930** 两年的原始 RWL 序列及同年发布的标准化站点年表。

## 可复核结果

- 有 26 条测量序列在两年都有值；其中 14 条变窄、12 条变宽、0 条相同。编号是测量序列，不证明独立树木数量；同一棵树可能贡献多条取芯。
- 原始 RWL 归档单位是 0.01 mm。固定配对的原始均宽是 1.055769… → 1.078462… mm；先求两年均值再算比值，结果 **+2.149%**。逐序列百分比变化的均值是 +0.937%，中位数是 **−1.729%**，不是同一个统计量。
- 26 条记录的变宽差值总和是 **+2.69 mm**，变窄差值幅度总和是 **2.10 mm**，有符号净差是 **+0.59 mm**。这是样芯记录值的算术和，不是树木半径、林分体积或生态量。
- 发布年表指数是 1.209 → 1.219，变化 **+0.827%**。它是已标准化的指数，不是原始毫米宽度均值；两种记录回答不同问题。这里没有把方向差异说成数据错误或某种已识别的处理原因。

## 来源与限制

站点与档案：Donald A. Graybill, *Grasshopper Recollection*, PIPO, ITRDB AZ523，NOAA NCEI study DOI [10.25921/98e4-0a86](https://doi.org/10.25921/98e4-0a86)，访问日期 2026-12-24。页面只嵌入该数据源中的 **26 × 2 个原始数值**及两个年表条目，完整原件仍由 NOAA NCEI 发布：[study 与引用说明](https://www.ncei.noaa.gov/metadata/geoportal/rest/metadata/item/noaa-tree-3359/html)、[原始测量 `.rwl`](https://www.ncei.noaa.gov/pub/data/paleo/treering/measurements/northamerica/usa/az523.rwl)、[标准化年表](https://www.ncei.noaa.gov/pub/data/paleo/treering/chronologies/northamerica/usa/az523-crn-noaa.txt)、[RWL 与年表格式说明](https://www.ncei.noaa.gov/pub/data/paleo/treering/treeinfo.pdf)。按 NCEI study 页面保留调查者、档案与数据出处；不替旧档案声明页面没有注明的特定再许可。页面可以导出当前见证值与图形。

两年比较不识别统计差异成因，不代表本地点的所有树木，也不能支持气候、森林状态或因果结论。其他年份不在这一见证中，本地应用不会推测或插值。

## 既有先例

年轮标准化、年表生成与交叉定年已有成熟方法；R 的 [dplR](https://github.com/OpenDendro/dplR) 和图形化 [detrendeR](https://cran.r-project.org/web/packages/detrendeR/index.html) 都是强先例。众轮不声称这些分析首创；窄价值是让非专家能在同一屏上沿着一个真实反例从汇总指数回看 26 条有单位的原始记录，同时把样本来源与估计量边界直接摆出来。交互对理解或学习的帮助尚未进行用户研究验证。
