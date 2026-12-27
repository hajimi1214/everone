# 幸存时刻 / Surviving Times — 固定来源

- 唯一数据源是 NOAA/NOS/CO-OPS 的 Cedar Key 8727520 `water_level`：2023-08-29 00:00 至 2023-08-31 23:54 UTC，米，MLLW。完整固定查询见 `public/survivaltime/data.json`。未下载其他站点、一分钟产品或新基准元数据。
- 2026-12-27T06:26:52.411Z 取得的原响应保存为 `public/survivaltime/data/levels.json`，未解析重写、格式化或改变行尾。53,995 bytes；SHA-256 `36b87673e90de78da19789e83ee4c63e82c59bea121f9fcecd8213043ddabe44`，与前次研究报告完全一致。数据目录内的 `.gitattributes` 防止 Git 转换原档行尾。
- 720 条完整六分钟记录全部明确带 `q=v`、`f=0,0,0,0`。原 `v` 实际有 1、2、3 位小数；`parseWaterLevels(raw)` 接受 UTF-8 字符串、ArrayBuffer 或字节视图，保留原文本并精确转换整数毫米。它验证完整字段、固定首尾、顺序及质量，不补零、去重或排序；文件身份由应用在解析前按清单验证。返回的 `index` 是 JSON `data[index]`，不是文本行号。
- `data[368]` 是唯一最高报告值：2023-08-30 12:48 UTC，3.257 m；相邻 367、369 分别为 12:42、12:54 的 3.241 m。三点均值为 9739/3 mm；此局部算式本身不证明整窗平滑后未检出。

## 许可、质量与基准

[对应 Verified Six Minute 产品目录](https://catalog.data.gov/dataset/water-level-verified-six-minute)标记 CC0 1.0，但标题 verified 与正文 preliminary 存在冲突。质量采用实际每行 `q` 和[官方字段定义](https://api.tidesandcurrents.noaa.gov/api/prod/responseHelp.html)，不用目录标题或许可证明质量。verified 和零标记不代表无测量误差；`s` 是构成水位的一秒样本标准差，不是本作的误差界。

[CO-OPS 复用说明](https://tidesandcurrents.noaa.gov/disclaimers.html)与 [NOAA Library 版权说明](https://library.noaa.gov/blogs/news-research-highlights/question-of-the-quarter-noaacopyright)支持 NOAA 自有政府资料的署名复用；不将这一许可扩展到第三方素材，不暗示 NOAA 背书，EVERONE 派生结果不冒充官方材料。

MLLW 是垂直基准，不是水深；不直接混用 MHHW/NAVD88。原响应不自带单位、时区、datum 或 epoch，约定由固定查询与字节身份限定。本包未另取基准元数据，不声称已固定某个 epoch 版本。

## 先例与分析分界

[NOAA Inundation Analysis](https://tidesandcurrents.noaa.gov/inundationanalysis/analysisParams.html?station=8727520)早已有自定义阈值、基准、六分钟／小时分析及导出。[官方手册](https://www.tidesandcurrents.noaa.gov/inundationanalysis/usersguide/Inundation_Analysis_Tool_User_Guide.pdf)说明六分钟流程先用 Verified High/Low 识别高潮；这里则固定同一六分钟源，先居中平滑、再按原索引相位抽取、最后按 ≥ 阈值判定，不能将两个流程差别全归因于采样率。

居中平滑使用未来样本，只供离线回看；有效处理点未检出不证明未采样位置没有超阈。有限规则比例不是概率，时间跨度不是置信区间。这不是风暴抵达检测、洪水影响推断、实时预警或安全建议。
