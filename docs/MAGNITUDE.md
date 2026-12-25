# 震尺 / Magnitude

震尺是一个本地、离线的震级阈值敏感性实验。它固定读取 USGS ComCat 的 GeoJSON 查询，不改变事件目录，只移动纳入估计的最低震级，观察同一个 b 值摘要如何变化。

## 固定目录

- 查询地址：[USGS FDSN Event Web Service query](https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=2019-07-04T17:00:00&endtime=2019-07-06T00:00:00&latitude=35.77&longitude=-117.60&maxradiuskm=40&minmagnitude=1&orderby=time-asc&limit=20000)
- 范围：2019-07-04 17:00 至 2019-07-06 00:00 UTC；以 35.77, −117.60 为中心 40 km；查询最小震级 M1；按时间排序。
- 归档：2,546 条事件，UTF-8 1,847,236 bytes，SHA-256 dec65bbb4506d307a9127ffbfb4d04b76f9a32edb98f605959674b7863f21468。manifest 和原始 GeoJSON 随页面离线保存。
- 数据出处：USGS ComCat/FDSN 服务公开提供地震事件目录；页面不运行时访问 API，固定来源与访问日期写在 public/magnitude/data.json。

## 计算

对阈值 Mc，只保留震级 M >= Mc 的事件。页面使用 0.1 震级分辨率的常见最大似然形式：

b = log10(e) / (mean(M) - (Mc - 0.05))

每个阈值同时显示事件数、平均震级、最大震级和 b 值；点击阈值只改变估计集合，时间—震级点图保留全部归档事件，并用横线标出当前下限。

这个公式没有替页面决定真正的完整性震级。小震漏检、目录更新、震级类型混合、余震序列非平稳性和空间范围都会影响解释；M5 以上在这个切片只有很少事件，b 值尤其不稳定。结果不是余震预测、危险等级、地区发生率、地震概率或工程建议。

## 这个反例说明什么

在本次归档中，M1 下限有 2,546 条事件，M2 有 683 条，M3 有 145 条，M4 有 20 条，M4.5 只有 5 条。对应的 b 摘要约为 0.550、0.676、0.747、0.965 和 0.681。最后一个数不应被视为“更准确”：它来自五个事件，恰好展示阈值、样本量和估计稳定性不可分开。

Gutenberg–Richter 关系、完整性震级和最大似然 b 估计已有成熟文献与工具；震尺不声称算法首创。它的窄价值是把一条目录、一个可移动阈值、原始事件点和样本量放在同一张可回查的屏幕上，避免把单一 b 值从其纳入规则中剥离出来。

相关入口：[USGS FDSN 文档](https://earthquake.usgs.gov/fdsnws/event/1/)、[ComCat](https://earthquake.usgs.gov/data/comcat/)。
