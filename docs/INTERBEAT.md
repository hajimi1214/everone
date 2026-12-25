# 间拍 / Interbeat

间拍只问一个窄问题：对同一段带人工参考搏动标注的 ECG，哪些相邻 RR 间隔进入汇总，是否会改变 RMSSD？它固定 MIT-BIH record 100 的 `[0,300)` 秒，只比较三条明示的标注处理规则；不是自动检测 R 波，也不从波形重新判断节律。

## 固定档案、署名与许可

来源是 [PhysioNet MIT-BIH Arrhythmia Database v1.0.0](https://physionet.org/content/mitdb/1.0.0/)，记录 100；原始信号和参考标注下载地址分别为 [100.dat](https://physionet.org/files/mitdb/1.0.0/100.dat) 与 [100.atr](https://physionet.org/files/mitdb/1.0.0/100.atr)。仅取这三个文件，不下载其他记录。2026-12-25T10:05:24Z 在线复核时，`100.dat` 为 1,950,000 bytes、SHA-256 `b2ea3c250e56e48f4b7b90697832b8ecd1afa1e0bb31f2dcfea4ed6e1075a639`；`100.atr` 为 4,558 bytes、SHA-256 `8d8a5349fb16638ebbf649f1779d12e96d91b736b2aafe59db43719ae583d471`。两者均与 PhysioNet 同版本 [`SHA256SUMS.txt`](https://physionet.org/files/mitdb/1.0.0/SHA256SUMS.txt) 的条目、在线下载字节和本地字节一致。固定来源及摘要也列在 [`public/interbeat/data.json`](../public/interbeat/data.json)。

官方 `100.hea` 是 143 bytes，SHA-256 `60ebc904c7bf3e04d142638d3fd5c903e8dc9f10f1ea3264e07926aa089ee75e`；在线原始字节于 2026-12-25T10:09:29Z 复核。仓库中的 102-byte `public/interbeat/data/100.hea` **不是原始头文件**：其 SHA-256 为 `88a364a880dfc4b531385148d066227063e9a88abde44e23631d0b5ba2bd8834`，它是与官方完整头文件前 102 bytes 完全一致的前三条技术行（含原行结束符）。末尾 41 bytes 的注释被剔除，不存档、不展示，也不复制年龄、性别、用药等与本分析无关字段。清单在 `files.header.sourceSha256` 记录官方源文件，在 `files.header.sha256` 记录本地派生文件，并写明变换；两种摘要不可混为一谈。

数据署名为 **George B. Moody 与 Roger G. Mark**，不是 Goldberger。按该固定版本页面所列条件，数据库许可为 [ODC Attribution License v1.0 / ODC-By 1.0](https://physionet.org/content/mitdb/view-license/1.0.0/)（许可原文：[ODC-By 1.0](https://opendatacommons.org/licenses/by/1-0/)）。页面随档案提供许可 URI、署名和可见的 Produced Work notice：

> Contains information from the [MIT-BIH Arrhythmia Database](https://physionet.org/content/mitdb/1.0.0/), made available under the [ODC Attribution License](https://opendatacommons.org/licenses/by/1-0/).

ODC-By §4.2 要求公开传递数据库或衍生数据库时附许可证副本或 URI 并保留相关声明；§4.3 要求公开使用 Produced Work 时附上能让使用者知道来源及许可的 notice。清单和本说明分别给出这些信息。该数据库许可按其 §2.4 不自动覆盖内容可能涉及的其他权利，因此这里不把它扩张成对所有内容权利或医学用途的保证。

PhysioNet 页面要求引用数据集和原始论文，也列出平台标准引文：

- Moody, G., & Mark, R. (2005). *MIT-BIH Arrhythmia Database* (version 1.0.0). PhysioNet. RRID:SCR_007345. [doi:10.13026/C2F305](https://doi.org/10.13026/C2F305).
- Moody, G. B., & Mark, R. G. (2001). The impact of the MIT-BIH Arrhythmia Database. *IEEE Engineering in Medicine and Biology Magazine*, 20(3), 45–50. [doi:10.1109/51.932724](https://doi.org/10.1109/51.932724).
- Pollard, T., Moody, B. E., Lehman, L., Gow, B., Fernandes, C., Xie, C., Johnson, A., Mark, R. G., & Heldt, T. (2026). PhysioNet as a global platform for biomedical research. *Nature Health*. [doi:10.1038/s44360-026-00096-z](https://doi.org/10.1038/s44360-026-00096-z).

## 窗口与三种口径

记录 100 的采样率为 360 Hz；分析窗口是半开区间 `[0,300)` 秒，即样本索引 `0..107999`，不含恰在 300 秒的样本。`100.atr` 的参考搏动标注按样本时刻筛选；RR 由相邻被保留搏动的样本差计算：

```text
RRᵢ (ms) = (sampleᵢ₊₁ − sampleᵢ) × 1000 / 360
RMSSD = sqrt(Σ (相邻 RR 差)² / 相邻差数量)
```

窗口中有 371 个 N/A 搏动标注（367 个 N、4 个 A），由此形成 370 个相邻搏动间隔。三种可切换口径不是同一统计量的别名：

| 口径 | 如何构造间隔 / RMSSD 的相邻差 | 间隔数 | RMSSD |
| --- | --- | ---: | ---: |
| 所有相邻标注搏动 | 保留相邻 N/A 标注形成的全部 RR；对原序列的相邻间隔作差 | 370；369 个差 | 55.715668 ms |
| 严格 N→N | 仅保留两端搏动都为 N 的 RR；RMSSD 只比较原序列中彼此紧邻且两项都为 N→N 的间隔，不跨过被排除间隔 | 362；**357 个差** | 25.898539 ms |
| 删除 A 后桥接 | 先删除 A 标注，再连接剩余 N 标注；跨过 A 的新间隔也参与，之后对新序列相邻间隔作差 | 366；365 个差 | 111.202968 ms |

严格 N→N 的 357 项不是 `362−1`：因为原始序列内相邻的一对 N→N 间隔之间，可能隔着接触 A 的 RR，不能把它们压紧后伪装成原本相邻。独立按原始事件顺序计数，严格配对规则为 `Iᵢ = 1` 当且仅当第 `i` 个 RR 的两个端点都标 N：

```text
RMSSD_NN = sqrt(Σᵢ Iᵢ₋₁ Iᵢ (RRᵢ − RRᵢ₋₁)² / Σᵢ Iᵢ₋₁ Iᵢ)
Σᵢ Iᵢ₋₁ Iᵢ = 357
```

桥接规则则先改变搏动序列，再计算差分；它产生 4 个跨 A 的间隔。因而 RMSSD 从 55.715668 变到严格口径的 25.898539，再到桥接口径的 111.202968 ms，展示的是**规则敏感性**，不是同一信号的三次医学结论。实现另显示均值、样本 SDNN 和每个差分数量；以上值来自固定五分钟窗口。

## 能说与不能说

可复核的是：固定记录、固定 300 秒窗口和明确 N/A 参考标注下，选择纳入哪些搏动间隔会改变 RR 描述统计；严格 N→N RMSSD 以 357 个原序列相邻差计算。不能据此诊断心律、评价个体健康或治疗，判断药物作用、推断总体人群，或证明某一口径更正确。标注是该数据库的参考标注，不是本作品独立确认的生理事件；该窗口也不是从 30 分钟记录或人群资料推得的临床结论。没有置信区间、推断检验或预后模型。

这是一段固定 record 100 的有限解析和三种统计定义，不是通用 WFDB 读取器、完整注释编辑器、R 波检测器或 ECG 临床分析软件。只支持页面实际使用的两通道 format-212 信号与该窗口出现的 N/A 搏动标注；不能据此声称兼容任意 WFDB 头、信号格式、注释类型或记录。
