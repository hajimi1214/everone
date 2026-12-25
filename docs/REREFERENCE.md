# 换参 / Re-reference

换参使用一份固定的真实 EEG 记录，核对一个有限问题：从所有 EEG 通道逐点减去同一条参考后，单通道的表达可以改变，C3−C4 的逐点差值为什么保持不变。数据、事件、幅值和窗口都来自下述 EDF；不生成受试者、不推断意图，也不声称重参考方法首创。

## 一、新用户：5 分钟完成第一次核验

前提：已取得本仓库，安装 Node.js 22 或更新版本。以下 PowerShell 命令在仓库根目录执行，不安装依赖，不改写原始 EDF。

```powershell
@'
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const manifest = JSON.parse(readFileSync('public/reref/data.json', 'utf8'));
const bytes = readFileSync(new URL(manifest.sourceFile, new URL('./public/reref/', import.meta.url)));
assert.equal(bytes.length, manifest.bytes);
assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.sha256);
console.log(`verified ${bytes.length} bytes; ${manifest.license}; ${manifest.doi}`);
'@ | node --input-type=module
```

预期输出：

```text
verified 2596896 bytes; ODC-By-1.0; 10.13026/C28G6P
```

这一步验证所用字节与清单一致，不等于验证医学解释。第三节的 Python 示例会进一步从原始字节独立计算事件窗口、标准差和不变量。页面入口是 `/reref/index.html`；启动本地服务：

```powershell
npm start
```

在浏览器打开 `http://127.0.0.1:4173/reref/index.html`。静态服务器不把 `/reref/` 自动映射为目录首页，因此应使用完整入口。`Ctrl+C` 停止服务。此文档的可重复数值依据是下述离线示例；页面加载、绘图与交互需要另外完成集成验收。启动命令和端口依据为 [package.json](../package.json)、[server.mjs](../server.mjs)。

## 二、使用者：数据、计算与解释边界

### 固定来源与署名

| 项目 | 本次固定值与依据 |
| --- | --- |
| 数据集 | [EEG Motor Movement/Imagery Dataset 1.0.0，PhysioNet](https://physionet.org/content/eegmmidb/1.0.0/) |
| 文件 | [S001/S001R04.edf](https://physionet.org/files/eegmmidb/1.0.0/S001/S001R04.edf)；本地 `public/reref/data/S001R04.edf` |
| 长度 | 2,596,896 bytes；本地文件与本次重新取得的远端文件一致 |
| SHA-256 | `3d161f88e1c00632585287d2ce584c2bc0f08862438eb255ea8723e00fac693d`；亦与官方 [SHA256SUMS.txt](https://physionet.org/files/eegmmidb/1.0.0/SHA256SUMS.txt) 中该文件的行一致 |
| 访问时间 | `2026-12-25T07:05:43Z`，UTC；这是本次远端字节核验时间，不是采集时间 |
| 许可 | [Open Data Commons Attribution License v1.0 / ODC-By 1.0](https://physionet.org/content/eegmmidb/view-license/1.0.0/)；清单标识 `ODC-By-1.0` |
| DOI | [10.13026/C28G6P](https://doi.org/10.13026/C28G6P) |

数据署名：Schalk, G. (2009). *EEG Motor Movement/Imagery Dataset*, version 1.0.0. PhysioNet. DOI: 10.13026/C28G6P。采集系统原论文：Schalk, G. 等，*BCI2000: A General-Purpose Brain-Computer Interface (BCI) System*, IEEE TBME 51(6):1034–1043, 2004，[DOI 10.1109/TBME.2004.827072](https://doi.org/10.1109/TBME.2004.827072)。

对外分发原始档案或由其生成的结果时，应保留来源、许可链接和清楚的数据署名；更完整的适用条件以许可原文为准。本项目的软件许可不代替数据许可。PhysioNet 主页当前另列平台引用 Pollard 等 (2026), *PhysioNet as a global platform for biomedical research*，[DOI 10.1038/s44360-026-00096-z](https://doi.org/10.1038/s44360-026-00096-z)；数据集版本年份、采集系统论文年份和平台论文年份应分开记录。

### 通道、采样与实际时长

数据集主页说明采用 BCI2000、国际 10–10 电极布局、64 路 EEG、160 Hz 和 EDF+ 标注。本文件头与原始记录实测进一步给出：

- `EDF+C` 连续记录；65 个信号字段是 64 个 EEG 通道加 `EDF Annotations`，不是 65 个 EEG 电极。
- 头长 16,896 bytes；125 个一秒数据记录。每个 EEG 每条记录 160 个 little-endian 有符号 16 位样本，共 20,000 点。真实时长是 125 秒，不能因数据集将任务概述为“两分钟”而截成 120 秒。
- 样本时刻为 `sampleIndex / 160` 秒；最后一点在 124.99375 秒，记录边界为 125 秒。时间从文件起点算，不把头信息日期解释为已核实的采集时间或 UTC。
- EEG 的物理单位为 `uV`。本文件各 EEG 的物理范围和数字范围均为 −8092 至 8092，所以本文件的标定恰好为 1 µV/数字单位；这个结论不能推广到其他 EDF。
- `EDF Annotations` 每条记录占 160 bytes，头字段写作 80 个 16 位存储槽；它承载 TAL 时间/注释字节，不是可纳入平均的 80 Hz 生理波形。

原始 EEG 标签按文件顺序如下，保留大小写与填充点：

```text
Fc5. Fc3. Fc1. Fcz. Fc2. Fc4. Fc6. C5.. C3.. C1.. Cz.. C2.. C4.. C6..
Cp5. Cp3. Cp1. Cpz. Cp2. Cp4. Cp6. Fp1. Fpz. Fp2. Af7. Af3. Afz. Af4. Af8.
F7.. F5.. F3.. F1.. Fz.. F2.. F4.. F6.. F8.. Ft7. Ft8. T7.. T8.. T9.. T10.
Tp7. Tp8. P7.. P5.. P3.. P1.. Pz.. P2.. P4.. P6.. P8.. Po7. Po3. Poz. Po4. Po8.
O1.. Oz.. O2.. Iz..
```

本文简称 C3、C4 分别对应原始标签 `C3..`、`C4..`，零起算下标为 8、12。按标签查找，不混用电极图的一起算编号。文件保存的原始参考不是“绝对电位零点”；本次所核资料未建立它对应哪一个物理参考电极，不补写为 Cz、耳垂或乳突参考。

### R04 任务与事件边界

[MNE 的 EEGBCI 运行号表](https://mne.tools/stable/generated/mne.datasets.eegbci.load_data.html)明确将第 4、8、12 次运行列为左/右手运动想象；结合 PhysioNet 的单侧拳任务说明，本次 R04 为想象开合左拳或右拳，不是实际开合拳。`T0` 是静息，`T1` 是左拳想象，`T2` 是右拳想象。不同运行中相同代码可能表示双拳/双脚任务，不能跨运行直接套用这张映射。标注只是实验条件记录，不证明参与者实际想了什么，也不是分类器输出。

本 EDF 内有 30 个任务/静息 TAL：`T0 × 15`、`T1 × 8`、`T2 × 7`。直接使用每条 TAL 的起点和持续时间，并使用左闭右开窗口 `[onset, onset + duration)`：

| 示例窗口 | 时间范围，秒 | 样本范围，终点不包含 | 样本数 |
| --- | --- | --- | --- |
| 首个 T0 | [0, 4.2) | [0, 672) | 672 |
| 首个 T2 | [4.2, 8.3) | [672, 1328) | 656 |
| 首个 T1 | [12.5, 16.6) | [2000, 2656) | 656 |
| 最后一个 T1 | [120.4, 124.5) | [19264, 19920) | 656 |
| 未标注尾段 | [124.5, 125) | [19920, 20000) | 80 |

这份文件的全部静息窗口持续 4.2 秒，全部想象窗口持续 4.1 秒；不能自行补齐为 4 秒或用下一事件起点替换明确持续时间。末尾 0.5 秒不继承 T1，也不自动补为 T0。边界都对齐 160 Hz 采样格；四舍五入只消除浮点表示误差，若出现实质不对齐应报错，不能暗中重采样。

### 重参考公式与标准差

先按每个通道自身的 EDF 标定，把数字量 `d` 转为 µV：

```text
x = physicalMin + (d − digitalMin) × (physicalMax − physicalMin) / (digitalMax − digitalMin)
r[n] = (x₁[n] + … + x₆₄[n]) / 64
yᵢ[n] = xᵢ[n] − r[n]
```

这里 `r` 是同一采样时刻全部 64 路 EEG 的等权算术平均，包含 C3、C4，排除注释信号；不是每个通道的时间平均。比较固定原始样本，不增设滤波、重采样、坏导剔除、插值、伪迹清理或基线校正。改变参与平均的通道集合就改变了重参考问题，复现时必须说明。

对窗口内 N 个点，使用总体标准差 `SD(x) = sqrt(Σ(x[n] − mean(x))² / N)`，即分母 N，不是 N−1。它是该窗口波形离散程度的描述，不是标准误、置信区间或频带功率。

同一窗口的逐点差分满足：

```text
yC3[n] − yC4[n] = (xC3[n] − r[n]) − (xC4[n] − r[n])
                   = xC3[n] − xC4[n]
eMax = maxₙ |(yC3[n] − yC4[n]) − (xC3[n] − xC4[n])|
```

成立前提是同一批同步样本、相同单位、两个通道逐点减去完全相同的参考，且不额外改变某一条波形。此结论对任意共同参考都成立；不依赖该参考一定是平均参考。两条差分的 SD 相等不足以证明逐点相等，必须另外检查 `eMax`。有限精度下以明确数值容差验算；下例为 `1e-9 µV`。

从原始字节独立复算得到以下描述性见证，保留六位小数；差分两列由各自波形分别计算：

| 窗口 | C3 原参考 SD / µV | C3 平均参考 SD / µV | C3−C4 原参考 SD / µV | C3−C4 平均参考 SD / µV |
| --- | ---: | ---: | ---: | ---: |
| T0 [0, 4.2) | 53.903486 | 17.600404 | 30.974616 | 30.974616 |
| T2 [4.2, 8.3) | 58.627226 | 16.855850 | 30.206104 | 30.206104 |
| T1 [12.5, 16.6) | 41.817935 | 15.534659 | 23.262245 | 23.262245 |

这些选定窗口展示数值变换，不构成左右手差异检验。代数上 `var(xᵢ−r) = var(xᵢ)+var(r)−2cov(xᵢ,r)`；单通道 SD 可以变小也可以变大，没有普遍“改善”的方向。

### 能说明与不能说明

可以说明：在明确的共同参考变换下，单通道波形/SD 依赖参考，而 C3−C4 的逐点差分保持不变。64 路平均参考后的逐点通道均值为零；这是构造结果，不是脑电全局均值物理上为零的证据。该变换的矩阵秩为 63，输出通道仍为 64；不能从输出单独恢复丢去的共同分量，比较原参考时应保留原数据。

不能据此声称：

- SD 下降证明噪声被清除、信噪比增加、脑活动变弱，或平均参考更接近“真实脑信号”。共同分量也可能包含神经活动、伪迹或混合来源。
- 某条波形、幅度或单次任务窗口证明疾病、癫痫、心理状态、意识水平、健康程度，或支持治疗和医学诊断。
- T1/T2 是读心结果、实际动作证据、运动想象识别准确率，或定位了某个脑区/病灶。
- 一个受试者代号的一次 125 秒记录支持人群效应、临床有效性、跨受试者泛化或方法优越性。

头字段中的 `HP:0Hz LP:0Hz N:0Hz` 只按原字符串记录，不能替代对采集系统实际频响、硬件滤波或伪迹质量的核查。

### MNE / EEGLAB 已有先例

重参考、平均参考和双极差分是既有方法。官方一手资料包括 [MNE：Setting the EEG reference](https://mne.tools/stable/auto_tutorials/preprocessing/55_setting_eeg_reference.html)、[mne.set_eeg_reference](https://mne.tools/stable/generated/mne.set_eeg_reference.html)、[EEGLAB 重参考教程](https://eeglab.org/tutorials/05_Preprocess/rereferencing.html)与 [EEGLAB 参考背景说明](https://eeglab.org/tutorials/ConceptsGuide/rereferencing_background.html)。它们说明变更参考是成熟工具中的既有操作；不构成本页独创性或临床适用性的证据。

在这些工具中复核同一有限计算时：

1. 导入这份经长度/哈希校验的 EDF，保留未变换副本；对照 64 个原始 EEG 标签和独立的事件标注。MNE 使用 `mne.io.read_raw_edf`；EEGLAB 官方导入指南提供 BIOSIG/File-IO 路径，所需导入插件必须另行安装。
2. 固定同一 64 路集合，不加回虚构的旧参考电极，不删除坏导或插值。MNE 的坏导设置会影响平均参考所用通道；复现本例应核对集合没有因此变化。
3. MNE 的 `set_eeg_reference(ref_channels="average", projection=False)` 直接应用平均参考；`projection=True` 添加的投影在应用前不能当作已变换样本。EEGLAB 的 `Tools → Re-reference the data` 对应 `pop_reref`，空参考列表表示算术平均参考；不要启用另一个鲁棒参考算法。
4. 统一单位后，分别在原副本和变换副本上取 C3−C4。MNE 默认 EEG 数组单位为 V，比较本文 µV 值前乘以 10⁶；不要漏掉这个因子。按上表同一左闭右开样本切片计算 SD，分母使用 N，再逐点比较两条差分。

本次实际运行的是下一节仅用 Python 标准库的独立复现，未安装或运行 MNE、MATLAB、EEGLAB；以上是依据官方文档的对照方法，不把它写作本次已完成的软件间一致性测试。

## 三、对接方：清单、静态资源与离线复现

### 清单契约

[public/reref/data.json](../public/reref/data.json) 是 UTF-8 JSON；`schemaVersion: 1` 表示本清单结构版本，不是 PhysioNet 数据集版本。

| 必需字段 | 类型与含义 |
| --- | --- |
| `schemaVersion` | 整数，当前为 `1` |
| `sourceFile` | 字符串，相对本清单所在目录的本地资源路径，`data/S001R04.edf` |
| `sourceUrl` | 字符串，固定版本的原始 EDF HTTPS 地址 |
| `bytes` | 正整数，原始二进制字节数，不是 UTF-8 文本长度 |
| `sha256` | 64 位小写十六进制，原始文件字节的 SHA-256 |
| `accessedAt` | 字符串，ISO 8601 UTC 访问时间，末尾为 `Z` |
| `license` / `licenseUrl` | 字符串，数据许可标识及本版本的官方许可页 |
| `doi` | 字符串，裸 DOI `10.13026/C28G6P` |
| `scope` | 字符串，计算范围与禁止扩大解释的边界 |

`title`、`datasetUrl` 和 `recording` 补充人可读来源、采样和事件映射。`recording` 中的计数由这份 EDF 核验，事件时序仍以 EDF 内 TAL 为依据，不能用摘要重建或补全未标注窗口。读取者应先校验清单结构及本地路径，再核对长度、哈希和 EDF 结构；任何失败均不应伪造零值、切换其他受试者文件或显示未核验结果。

### 静态资源请求与响应

本项目使用 [server.mjs](../server.mjs) 静态服务，没有新增远端计算接口。服务已启动后，另开 PowerShell：

```powershell
$manifest = Invoke-RestMethod 'http://127.0.0.1:4173/reref/data.json'
$manifest | Select-Object schemaVersion, sourceFile, bytes, doi
```

`GET /reref/data.json` 返回 `200`、`Content-Type: application/json; charset=utf-8`；响应对象所选字段为：

```json
{
  "schemaVersion": 1,
  "sourceFile": "data/S001R04.edf",
  "bytes": 2596896,
  "doi": "10.13026/C28G6P"
}
```

EDF 的最小元信息请求：

```powershell
$response = Invoke-WebRequest -Method Head 'http://127.0.0.1:4173/reref/data/S001R04.edf'
$response.StatusCode
$response.Headers['Content-Length']
```

预期为 `200` 和 `2596896`。对应 `GET /reref/data/S001R04.edf` 返回完整二进制 EDF，当前服务类型为 `application/octet-stream`；HEAD 只检查响应元信息，不能代替对 GET 正文计算 SHA-256。不存在的资源返回 `404` 和 `Not found`，其他非 GET/HEAD 方法返回 `405` 和 `Method not allowed`。这些是本地静态服务器响应，不是 PhysioNet 的 API 契约。

### 从原始字节独立复现

需要 Python 3.10 或更新版本，无第三方包。在仓库根目录完整粘贴下列 PowerShell 块；它只读清单与原始文件，验证标定、30 个事件和未标注尾段，再从全部 20,000 个同步样本验算不变量。它是这份固定 EDF 的最小复核器，不是通用 EDF 读取器。文件布局/标定与 TAL 依据分别为 [EDF 规范](https://www.edfplus.info/specs/edf.html)、[EDF+ 规范](https://www.edfplus.info/specs/edfplus.html)。

```powershell
@'
from pathlib import Path
from collections import Counter
import hashlib, json, math, struct

root = Path('public/reref')
manifest = json.loads((root / 'data.json').read_text(encoding='utf-8'))
raw = (root / manifest['sourceFile']).read_bytes()
assert len(raw) == manifest['bytes'] == 2596896
assert hashlib.sha256(raw).hexdigest() == manifest['sha256']
signal_count = int(raw[252:256])
header_bytes, records = int(raw[184:192]), int(raw[236:244])
assert (signal_count, header_bytes, records) == (65, 16896, 125)
assert float(raw[244:252]) == 1 and raw[192:236].strip() == b'EDF+C'
header, offset = {}, 256
for name, width in [('labels',16), ('transducer',80), ('units',8),
                    ('pmin',8), ('pmax',8), ('dmin',8), ('dmax',8),
                    ('prefilter',80), ('samples',8), ('reserved',32)]:
    header[name] = [raw[offset + index*width:offset + (index+1)*width]
                    .decode('ascii').strip() for index in range(signal_count)]
    offset += width * signal_count
assert header['samples'] == ['160']*64 + ['80']
assert header['labels'][-1] == 'EDF Annotations'
assert header['units'][:64] == ['uV']*64
for field in ['pmin', 'dmin']:
    assert set(header[field][:64]) == {'-8092'}
for field in ['pmax', 'dmax']:
    assert set(header[field][:64]) == {'8092'}
record_bytes = 2 * sum(map(int, header['samples']))
assert header_bytes + records*record_bytes == len(raw)
channels, events = [[] for unused in range(64)], []
for record_index in range(records):
    offset = header_bytes + record_index*record_bytes
    for channel_index in range(64):
        channels[channel_index].extend(struct.unpack_from('<160h', raw, offset))
        offset += 320
    for token in raw[offset:offset+160].split(b'\0'):
        if not token:
            continue
        timing, *labels = token.split(b'\x14')
        timing = timing.split(b'\x15')
        for label in labels:
            if label in (b'T0', b'T1', b'T2'):
                events.append((label.decode(), float(timing[0]), float(timing[1])))
assert Counter(event[0] for event in events) == {'T0':15, 'T1':8, 'T2':7}
assert len(channels[0]) == 20000
assert events[-1] == ('T1', 120.4, 4.1)
assert round((events[-1][1] + events[-1][2])*160) == 19920
c3, c4 = [channels[header['labels'].index(label)] for label in ('C3..','C4..')]
reference = [sum(values)/64 for values in zip(*channels)]
original = [left-right for left, right in zip(c3, c4)]
transformed = [(left-common)-(right-common)
               for left, right, common in zip(c3, c4, reference)]
error = max(abs(left-right) for left, right in zip(original, transformed))
assert error <= 1e-9
def sd(values):
    mean = sum(values)/len(values)
    return math.sqrt(sum((value-mean)**2 for value in values)/len(values))
for label, onset, duration in events:
    for boundary in (onset*160, (onset+duration)*160):
        assert abs(boundary-round(boundary)) < 1e-6
for label, onset, duration in (events[0], events[1], events[3]):
    start, stop = round(onset*160), round((onset+duration)*160)
    rereferenced = [value-common for value, common in zip(c3[start:stop], reference[start:stop])]
    values = (sd(c3[start:stop]), sd(rereferenced), sd(original[start:stop]), sd(transformed[start:stop]))
    print(label, f'[{onset:g}, {onset+duration:g})', ' '.join(f'{value:.6f}' for value in values))
print(f'samples={len(c3)} events={len(events)} tail=80 maxErrorUv={error:g}')
'@ | python -
```

预期输出，四个数依次是 C3 原参考/C3 平均参考/C3−C4 原参考/C3−C4 平均参考的总体 SD，单位 µV：

```text
T0 [0, 4.2) 53.903486 17.600404 30.974616 30.974616
T2 [4.2, 8.3) 58.627226 16.855850 30.206104 30.206104
T1 [12.5, 16.6) 41.817935 15.534659 23.262245 23.262245
samples=20000 events=30 tail=80 maxErrorUv=0
```

本文件的单位标定和 1/64 平均在此计算中恰好得到逐点误差 0；对任意其他参考/文件/数值实现，数学恒等式并不保证浮点误差一定逐位为零。

## 本次变更说明

- 新增分层文档：快速字节核验、使用手册、清单字段及静态资源契约、完整离线复现。
- 新增固定清单，记录指定 URL、字节数、SHA-256、UTC 访问时间、ODC-By 1.0、DOI 与有限解释范围。
- 明确区分数据集通用说明和此文件实测：125 秒、30 个事件、末尾 0.5 秒无标注，以及 R04 的运动想象语义。
- 写明共同平均参考、总体 SD、C3−C4 逐点不变量、MNE/EEGLAB 先例和医学结论边界。
- 已运行文中 Node 字节核验和 Python 独立复现；核对全部 64 个原始标签、清单元数据，以及本地 JSON/EDF 的 GET、HEAD、404、405 响应。全记录 20,000 点的差分最大误差为 0 µV；页面交互和 MNE/EEGLAB 执行不在该验证结论内。
- 本作同时提供 `public/reref/edf.mjs`、`public/reref/analysis.mjs`、`public/reref/worker.mjs` 与 `public/reref/index.html`；原始 EDF 随作品固定归档，页面只读取同源本地字节。
