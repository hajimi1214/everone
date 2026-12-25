# Shared Hours / 共时

独立的本地实验：查看重叠八小时窗口如何共享同一批小时观测，并区分原始资料与模拟缺测。
它不是健康判断、空气质量预报、监管合规计算或法规日最大值的实现。

## 数据与架构

`public/sharedhours/data/hourly.csv` 保存 2025-07-14、15 的 46 条原始小时记录，两天均缺 00:00。
`public/sharedhours/data/eight-hour.csv` 保存 2025-07-14 的 17 条官方八小时记录，起始小时为 07–23。
两文件仅使用站点 `01-003-0010`、参数 `44201`、POC `1`、单位 `Parts per million`。
档案为 https://aqs.epa.gov/aqsweb/airdata/hourly_44201_2025.zip 与 https://aqs.epa.gov/aqsweb/airdata/8hour_44201_2025.zip 。
`research/sharedhours/extract.py` 按站点、日期及标准筛选后重写 CSV；这些是提取件，不是完整原始档案。
`data/extraction.json` 记录筛选条件、条数、字节数、提取件与源 ZIP 的 SHA-256，测试校验本地提取件。

## CSV 接口

`csv.mjs` 是无依赖原生 ES 模块；两个入口均限制 UTF-8 文本不超过 1 MiB、数据行不超过 48。
`parseHourlyCsv(text)` 返回 `{hours, stream, date}`，保留输入行序，`date` 为首行本地日期。
`hours` 行为 `{id: date+'T'+HH, date, hour, value, qualifier}`；`hour` 为 0–23 整数，数值与标记均为原字符串。
`stream` 为 `{site, parameter, poc, units, stateName, countyName}`；两个解析器均校验上述固定数据流。
`parseEightHourCsv(text)` 返回 `{date,hour,value,observationCount,eventCount,nullCount,standard,duration}[]`。
其 `value` 只取 `Mean Including All Data` 原字符串，三个 count 字段是非负安全整数；不回退到排除标记的均值。
仅保留 `Ozone 8-hour 2015`；所有输入行必须属于固定流且 duration 为 `8-HR RUN AVG BEGIN HOUR`，筛选后重复日期小时拒绝。
完整表头可换序；缺失、重复或未知列、坏引号、错误列数、无数据行、无效本地日期或非 `HH:00` 整点均拒绝。
数值仅接受 `-?数字[.数字]` 的非空十进制字符串，不转成浮点数；空值报错，不当作零，缺失小时不补行。
小时记录的 `Qualifier` 包括现有全部 `XS` 原样保留，不因非空标记自动删值；标记含义与官方来源许可由研究说明核实。
语法错误抛 `SyntaxError`，容量超限抛 `RangeError`，其余契约错误抛 `TypeError`；失败不返回部分结果。

## 数据语义与法规分界

EPA AirData 下载目录把所用 2025 年小时臭氧 archive 标为 8,867,266 行、65,874 KB；对应的 2015 标准八小时 archive 标为 6,389,072 行、53,903 KB，数据列表示截至 2026-06-25。完整站点 archive 未放入仓库；2026-12-26 取得 EPA 原始 ZIP 后做了 SHA-256 指纹和行数统计，再按站点与时间提取可复查的小样本。EPA [AirData 使用许可说明](https://www.epa.gov/outdoor-air-quality-data/do-i-need-request-permission-use-monitoring-data-and-graphics-airdata)确认环境监测数据是公开领域数据。

站点代码 01-003-0010 可对应 Fairhope：其坐标与 Alabama [2025 Ambient Air Monitoring Plan](https://adem.alabama.gov/sites/default/files/2026-05/2025AMBIENTAIRPLANFINAL.pdf#page=38) 中的 Fairhope 站重合。但这只是同一 AQS site / parameter stream 的交叉核对；EPA [POC 定义](https://aqs.epa.gov/aqsweb/documents/codingmanual/html/fromdatabase/POC.html)说明 POC 是参数发生号，不会证明全年始终是同一台物理仪器。本页不做该外推。

这 46 个小时都带 XS；然而随包官方 2015 8-hour 记录的 17 个窗口，其 Observations with Events 全为 0，且 Mean Including All Data / Mean Excluding All Flagged Data / Mean Excluding Concurred Flags 三值逐窗相等。AirData 所称 flagged data 在这些事件排除列中特指受异常事件影响记录，不等于 qualifier 字段任何非空值，所以使用全数据均值不会把 XS 误判为应删数据。

[EPA 文件格式说明](https://aqs.epa.gov/aqsweb/airdata/FileFormats.html)定义 hourly 的 Date Local / Time Local 为本小时 sample 的起点，2015-standard 8hour 的相同字段为整个 8 小时窗的起点；这里 23:00 LST 窗结束于次日 07:00，不把跨午夜数据按日期切断。本例 46 小时全部 UTC−06:00，正好比 GMT 早六小时。此时区按当地标准时，不应用美国夏令时拨钟。CSV 全部 46 个 Qualifier 都是 XS。[EPA QA 代码表](https://aqs.epa.gov/aqsweb/documents/codetables/qualifiers.html)把 XS 定义为 Hearn (1961) 臭氧 cross-section value 的 Standard Reference Photometer 校准溯源标记；这是 QA 标记，不是事件剔除或无效观测。EPA 的 2024-11-12 [校准溯源实施备忘录](https://www.epa.gov/system/files/documents/2024-11/o3xs-implementation-memo_2024november12_final.pdf#page=3)指出 2025-01-01 起依该校准值标注 XS。这里以 Means Including All Data 作复算，保留每个 XS，不擅自删除。

## 窗口与对照

纯 `engine.mjs` 承担窗口、共享观测与模拟缺测计算，UI 承担选择与展示；CSV 模块不计算窗口也不改数据。
本作约定窗口从所标整点开始、覆盖连续八小时，可用观测不少于六条才求均值；该约定不代表完整法规规则。
精确有理数均值与截断至 `.001 ppm` 的值是两个口径；原始基线的 17 个截断值均匹配所附官方记录。
未截断均值的唯一峰为 10:00 的 `.0405 ppm`；档案截断值在 09:00、10:00、11:00 同为 `.040 ppm`，并列不构成矛盾。
人工隐藏小时仅创建独立的模拟缺测选择，不修改原始记录、不冒充观测，也不把模拟结果作为官方八小时记录。

### 2015 窗口不是完整合规判定

对照的是 [40 CFR Appendix U §3](https://www.ecfr.gov/current/title-40/chapter-I/subchapter-C/part-50/appendix-Appendix%20U%20to%20Part%2050) 的 Ozone 8-hour 2015 记录。其法规输入起窗为 07:00–23:00 共 17 个；本页只复算对应开始小时及七个紧接小时。官方 mean 精度到 0.001 ppm、采用截断而非四舍五入；原始基线 17 个截断值与所附 EPA Mean Including All Data 和每窗 Observation Count 都独立匹配。

模型按可用观测数 6、7、8 计算简单均值；**当观测数≤5 时全部返回空均值**。Appendix U §3 对部分 5 小时及以下的高已知浓度窗保留特例，本引擎没有实现这一条，且它不应用未截断峰判决当日法规结果。此外还有 13/17 有效窗口要求、事件剔除和年度第四高的多年规则，均不实现。1997、2008 的可用起窗和短窗处理也不同，不能把这份 2015 切片泛化成所有臭氧窗口规则。

EPA AirData 本身已提供站点数据、滚动均值与窗口统计；[openair rollingMean](https://openair-project.github.io/openair/reference/rollingMean.html) 和 [air-Q Science](https://www.air-q.com/en/features/air-q-science-option) 也有窗口聚合先例。本作不主张新的滚动平均算法；其窄能力是让一个已发布窗口能逐项回指真实小时、显示相邻窗共享几条输入，并对固定的 17 窗做最多两条人工隐藏的最小换峰证词。
