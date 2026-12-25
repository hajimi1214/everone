# 回环 / Loopback

回环用一段固定的 USGS 连续点观测检验一个窄问题：**只知道当前水位，能否得到唯一流量？**它不是 rating-curve 重建器、洪水预报、风险预警或水动力模型。

## 固定档案

测站 `USGS-05536890`：CHICAGO SANITARY AND SHIP CANAL NR LEMONT, IL。时间窗为 `[2013-04-01T00:00:00Z, 2013-04-04T00:00:00Z]`，每条序列有 433 个经批准记录。

- Discharge：time series `780aeeffa15b4f2aa6dba896ab41ceb7`，parameter `00060`，unit `ft^3/s`，76,711 bytes，SHA-256 `448aca76b2d0310b72dde03233eada3682927c39879a519e8f423f29a3609e61`。
- Gage height：time series `99c6f76ca1bd4c1295d1e5afba4cbc00`，parameter `00065`，unit `ft`，75,496 bytes，SHA-256 `495f4a36d420014a0ca4cf462ba8e7505df0d6c36d333b087271317b1b281d27`。
- 两份归档均为 10 分钟 `Points / Instantaneous` 序列，按完全相同的显式 UTC 时间戳精确连接 433 对；没有插值、最近邻匹配或重复使用一个时刻。
- 精确元数据：[`discharge series`](https://api.waterdata.usgs.gov/ogcapi/v1/collections/time-series-metadata/items?id=780aeeffa15b4f2aa6dba896ab41ceb7&f=json&limit=1)、[`gage-height series`](https://api.waterdata.usgs.gov/ogcapi/v1/collections/time-series-metadata/items?id=99c6f76ca1bd4c1295d1e5afba4cbc00&f=json&limit=1)。以具体 `time_series_id` 元数据为准，而不是参数目录中通用的时间/统计描述。

## 碰撞

精确报告值 `H=24.73 ft` 出现 9 次，对应 9 个流量：`342, 489, 2850, 1820, 1780, 2000, -248, -63.8, -138 ft^3/s`。最小 `-248`、最大 `2850`、跨度 `3098 ft^3/s`，中位数 `489 ft^3/s`。这个具体观测碰撞已经足以反驳“本切片内当前水位可以决定唯一流量”的简单函数假设。

默认半开水位带 `[24.70, 24.75)` 包含 26 对，流量范围同为 `-248..2850 ft^3/s`，中位数 `470 ft^3/s`。按当前报告水位相对前一条记录的数值变化方向分组：上升 14 对，中位数 `452`；下降 9 对，中位数 `1300`；未变 3 对，中位数 `-26.9 ft^3/s`。若扩大水位带并包含时间窗第一条记录，页面还会把没有前一条水位的首条报告单独列为 `first`，而不是伪造方向。这里的上升/下降只是相邻采样数值关系，不代表水流传播、坡降、控制结构状态或因果机制。

## 复现

从仓库根目录启动无依赖服务：

```sh
node server.mjs
```

浏览器打开 `http://127.0.0.1:4173/loopback/index.html`。运行时只读取这两个同源本地快照；每个文件须同时通过清单长度和 SHA-256 检查。页面调整水位带或方向分组，均从同一批 433 对重新计算。导出的 JSON 只含可核对的参数、统计摘要、来源指纹和选中记录上下文。

## 字段、署名与界限

`00065` 是以英尺表示的 gage height，`00060` 是以立方英尺每秒表示的 discharge；本页不把二者的数值等同于水深、流速或横截面流量公式。值是 USGS 固定档案中的观测字段，而不是模型输出。`Approved` 与空 qualifier 是源记录字段，不代表无仪器误差或整条时间序列不存在修订。

USGS 表示其作者生成的数据与信息属于美国公有领域：[Copyrights and Credits](https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits)。本作仍标明 USGS、测站、参数、时间序列和原始 API 来源；这一政策不自动覆盖网站中的第三方内容。

不能从这 3 天、1 个测站推断普遍滞回规律、评级曲线错误、负流量成因、洪水风险、设施操作或因果机制。快照的后续在线修订不会自动改变归档结果；清单的 SHA-256 是文件身份核验，不是独立测量真实性证明。
