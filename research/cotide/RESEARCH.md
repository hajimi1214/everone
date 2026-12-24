# 共潮 / Cotide — 有界数据核验

核验时间：2026-12-24 UTC。对象是 NOAA CO-OPS San Francisco, CA 水位站 9414290。NOAA CNRFC 将 2023-01-04 至 01-17 列作“Multiple ARs & a Bomb Cyclone”；这里有意取其最初三整 UTC 日，观测窗不是风暴因果归属。[CNRFC 时间线](https://www.cnrfc.noaa.gov/storm_summaries/dec2022Jan2023storms.php)

## 可重放切片

- [water_level 观测 API](https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?begin_date=20230104%2000%3A00&end_date=20230106%2023%3A54&station=9414290&product=water_level&datum=MLLW&time_zone=gmt&units=metric&format=json)；[6 分钟 predictions API](https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?begin_date=20230104%2000%3A00&end_date=20230106%2023%3A54&station=9414290&product=predictions&datum=MLLW&time_zone=gmt&units=metric&format=json&interval=6)。
- 两者都用 UTC/GMT、米和 MLLW；观测由 `water_level` 依数据可用性返回 6 分钟 verified 或 preliminary，预测的 `interval=6` 明确请求 6 分钟。[Data API 产品、时间窗及长度限制](https://api.tidesandcurrents.noaa.gov/api/prod/)
- 2023-01-04 00:00Z—2023-01-06 23:54Z（含两端）每组均有 720 点，时间戳逐个匹配预期 6 分钟格点；重复点与缺点均为 0。两个 API 的完整配对逐点快照收录于 [public/cotide/data.json](../../public/cotide/data.json)。逐个 UTC 时间计算 `observed - prediction`，无插值；并列极值时取最早点。

## 真实见证与限制

- 最高观测：2023-01-05 17:54Z，**2.350 m MLLW**；同刻预测 1.901 m，差值 0.449 m。
- 最大正 `observed − prediction`：2023-01-05 03:42Z，**1.104 − 0.524 = 0.580 m**。它比最高观测**早 14 小时 12 分钟**（−852 分钟）。
- 这只说明同一采样窗中两个离散序列极值的时间差。观测减谐波潮汐预测是潮位残差，不是纯风暴潮测量，也不是风暴潮与潮汐的因果分解；结果只限于此站、此窗、此预测版本与 6 分钟采样。

## 质量与复用

- API 对 720 个观测都返回 `q=v`（verified）；没有 `q=p`（preliminary）。CO-OPS 说明 `q=p` 是 preliminary、`q=v` 是 verified；`water_level` 产品可随可用性混合这两类，不应只凭产品名判断。preliminary 页面明确称其原始值尚未完成 NOS QA/QC，需谨慎使用。[字段、sigma 与 verified flags 说明](https://api.tidesandcurrents.noaa.gov/api/prod/responseHelp.html)
- Sigma 为 **0.025–0.148 m**。NOAA 将 `s` 定义为形成水位高度的 1 秒样本标准差；它不是 `observed − prediction` 残差误差或该差值的置信区间。verified flags 顺序为 `I,F,R,T`：推算值、平坦容差、变化率容差、超预期高/低限。全窗唯一非零 flags 是 2023-01-05 19:12Z `0,0,1,0`，即仅 `R=1`；其 `q` 仍是 `v`。快照保留这一行，不静默剔除。
- Data.gov 把 CO-OPS **Verified Six Minute** 数据目录列为公开、CC0；但同一页面的描述又有“raw data ... preliminary”的笼统文字，与目录标题和本次 API 720 行的 `q=v` 矛盾。对观测许可采用明确的 CC0 字段，同时标注这处元数据冲突。精确的 6 分钟 predictions API 输出没有找到对应的同名 CC0 目录项；NOAA Library 说明仅 NOAA/联邦政府作品一般属公有领域，使用时仍应署名并避免暗示 NOAA 背书。不要把 60 分钟预测目录的 CC0 说成已单独验证过本 6 分钟 API 序列的目录许可。[Verified Six Minute 目录](https://catalog.data.gov/dataset/water-level-verified-six-minute) · [NOAA Library 版权说明](https://library.noaa.gov/blogs/news-research-highlights/question-of-the-quarter-noaacopyright)
- NOAA 站点另有 2024 年 1—7 月异常水位警示；这不是本研究的 2023 年 1 月窗口。[9414290 站点与警示](https://tidesandcurrents.noaa.gov/stationhome.html?id=9414290)

## 产品先例

普通“观测线叠加预测线”已有 NOAA 站点水位图和 NOAA Coastal Inundation Dashboard（后者还叠加洪水阈值及历史影响），不是值得重复的产品空白。[NOAA 水位页](https://tidesandcurrents.noaa.gov/waterlevels.html?id=9414290) · [Inundation Dashboard](https://tidesandcurrents.noaa.gov/inundationdb/)

更有辨识度的本地交互是**双峰时钟**：用户收窄/扩宽 UTC 窗口，界面同步重选最高观测与最大正残差两条精确配对记录，直接回报有符号时间差、两处预测/观测值、数据覆盖与质量 flag；让人检查结论是否被窗口边缘或单个 flagged 样本改变。主界面先给极值见证与证据审计，而不是先给一条待读的曲线；不把残差命名为 surge，也不将两个极值的时差归因于风暴机制。
