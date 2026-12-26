# Keytravel：校正下压测量切片

这里只保存可重放的数据切片和来源审计，不包含界面。

## 来源、固定版本与实际署名

测量作者：**bluepylons**。项目：**Open-Switch-Curve-Meter**。原文件：
**Zealios-V2-65g-remeasured.ods**。

- [原始 ODS 固定链接](https://raw.githubusercontent.com/bluepylons/Open-Switch-Curve-Meter/279e3dd3a6f428a273b00b3203e36f3ed965cac9/Force%20curve%20measurements/Zealios-V2-65g-remeasured.ods)
- [GitHub 固定版本页面](https://github.com/bluepylons/Open-Switch-Curve-Meter/blob/279e3dd3a6f428a273b00b3203e36f3ed965cac9/Force%20curve%20measurements/Zealios-V2-65g-remeasured.ods)
- 提交：`279e3dd3a6f428a273b00b3203e36f3ed965cac9`，提交时间 `2023-04-24T04:54:24Z`。这不是已确认的采集日期。
- 原文件大小：**119,161 bytes**。SHA-256：`9c41f59a38a1b3e8ff209a2f546a657ea4a61f5172c2736fd2a97e7bea85ce1e`。
- ZIP 内 `content.xml` SHA-256：`5622a660c998009bc9c3883533252e1994ea2557dd082d0e42ed0df1cdec46b8`。
- [同提交 README 第 11 行的授权声明](https://github.com/bluepylons/Open-Switch-Curve-Meter/blob/279e3dd3a6f428a273b00b3203e36f3ed965cac9/README.md#L11)明确把该目录的 ODS 表格和 PNG 曲线授权为 **[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)**；硬件、软件另用 CERN OHL-S，不能混作数据许可。
- [README 原始字节](https://raw.githubusercontent.com/bluepylons/Open-Switch-Curve-Meter/279e3dd3a6f428a273b00b3203e36f3ed965cac9/README.md)：14,156 bytes；SHA-256：`9ba2288fe4c22b48d4844de30bfa580a37e386a3d119e46bac34423d3bf68852`。

本切片实际使用以下署名（亦内嵌于 JSON）：

> 测量与原始曲线：bluepylons，Open-Switch-Curve-Meter，Zealios-V2-65g-remeasured.ods，固定提交 279e3dd3a6f428a273b00b3203e36f3ed965cac9；原文件与许可声明见以上链接；数据依 CC BY 4.0 使用。EVERONE 派生处理：提取全部 818 个已发布的校正下压 F/G 数值对，保留源十进制数值文本和表格行号，另行计算路径阈值及机械功报告。未暗示原作者认可这些派生分析。

所附 JSON 数据切片和派生报告在保留以上署名、来源和许可链接的前提下，按 **CC BY 4.0** 提供。此处只声明对应 JSON 资料的许可，不把源项目的 CERN OHL-S 改写成数据许可。

ODS 仅在内存中下载、验哈希和解压，不随本切片保存，也不放入 `public/`。

## 表、列、起点与完整性

- 工作表是 **`Sheet1`**；`F1` 为 `Corrected Downstroke`；`F2` 为 **`X (mm)`**，`G2` 为 **`Force (gf)`**。
- 完整选择范围：**`F3:G820`，818 对**。JSON 每行是 `[sourceRow, displacementMm, forceGf]`；表格行号从 1 起，后两项保留 ODS `office:value` 十进制字符串，避免先转浮点再序列化。
- 第一点是 **F3=0 mm，G3=0.28 gf**；最后一点是 **F820=4.085 mm，G820=123.21 gf**。全部 817 个相邻位移差均为 **0.005 mm**。没有负位移、负力或零力测点。
- 0 mm 是作者已发布的校正坐标原点；这里不把初始 0.28 gf 归零，不重设接触点、不裁去起始段或末端高力段。末端不另称触底位置。
- 原始 **A/B** 区域另有 **1,736 条**记录，`A2=X (microns)`、`B2=Force (gf)`，包含下压和返回；其中 B 列有 **101 个负力值**，最低 **−0.19 gf**（B45，A45=210 microns）。它们不是 F/G 中被过滤掉的点。导出目标始终是作者另外提供的完整校正下压列；不从 A/B 自行复原校正，不混入 H/I 的校正回弹列。
- F/G 是**位移轴，不是时间轴**。该切片没有时戳、采样周期或按压速度；不得把 0.005 mm 当时间步长，也不从硬件通用说明反推本次采样频率。
- 工作表含 1,740 个 XML 行元素，最后一个重复空行将逻辑表扩展到 1,048,576 行。解析器按 ODF 重复计数保持真实行号，不把空行当测点，也不分配一百万行数组；扫描到工作表结束，验证第 820 行之后 F/G 全空。
- `meta.xml` 的创建时间 `2017-10-20T23:41:04.964000000` 与修改时间 `2021-05-20T22:40:36.841000000` 仅按文档元数据记录，均不宣称是测量日期。

## 可重放脚本与严格失败

Python **3.10+**，仅标准库：`urllib.request`、`zipfile`、`xml.etree.ElementTree`、`decimal`、`fractions` 等。脚本默认不写文件、不保留 ODS；从固定 URL 在内存重取 ODS 和 README，核对固定大小及 SHA-256，再复算并逐字节检查两个 JSON：

```powershell
python -B research/keytravel/derive.py
python -B -m unittest discover -s research/keytravel -p 'test_*.py'
```

已有两份固定原文件时可离线重放（文件可以存于其他位置，脚本只读）：

```powershell
python -B research/keytravel/derive.py --ods 'D:/data/Zealios-V2-65g-remeasured.ods' --readme 'D:/data/pinned-README.md'
```

`--emit-data` 或 `--emit-report` 只向标准输出发出对应 JSON；`--emit-patch` 输出两个 JSON 的 `apply_patch` 新增文件补丁。本目录初次生成 JSON 即使用该补丁方式。所有来源和整张目标列校验完成后才会输出派生数据。

ZIP 重名成员、加密、CRC 错误、异常体积，XML DTD/实体、错误表名或单位、重复数值行、被合并/覆盖的数值格、公式缓存、缺失成对单元格、非有限值、显示/存储数值矛盾、数据中间空洞、意外新增点、错误端点或位移步长均明确失败。读取的是已存储数值，不执行表格公式。

## 2 mm / 50 gf 的派生见证

`derive-report.json` 从实际 F/G 点重新计算，不从本说明中的数值生成数据。

| 项目 | 实际来源与结果 |
| --- | --- |
| 分析前缀 | 0–2 mm，401 个点、400 个区间 |
| 终点力 | F403=2 mm；G403=33.22 gf |
| 前缀峰值 | F124=0.605 mm；G124=56.23 gf |
| 首次记录到超过 50 gf | F79=0.38 mm；G79=50.09 gf |
| 前一个测点 | F78=0.375 mm；G78=49.75 gf |
| 下压机械功 | 有理数梯形积分 **0.8530216436 mJ** |

前缀规则为 `max(F_i for x_i <= d) <= C`；本例终点满足阈值、整段不满足。阈值括点只报告两个实测点，不把点间插值称为实测越线位置。机械功按 `sum((x_next-x_previous)*(F_next+F_previous)/2)` 算出，使用精确有理数并按 **1 gf·mm = 0.00980665 mJ** 换算。该积分对指定的分段线性曲线精确，点间线性连接是分析假设。

测量方法见[作者对线性位移台、步进位置与力传感器的说明](https://github.com/bluepylons/Open-Switch-Curve-Meter/blob/279e3dd3a6f428a273b00b3203e36f3ed965cac9/README.md#L13)；功的定义见 [OpenStax University Physics Vol. 1 §7.1](https://openstax.org/books/university-physics-volume-1/pages/7-1-work)。这里只检查所记录的位移控制路径，不预测人手可达性、触发行为、舒适度、疲劳、快速敲击动力学或同型号轴体总体性质。
