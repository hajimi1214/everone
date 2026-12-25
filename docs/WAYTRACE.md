# Waytrace：选定对象见证

问题：同一条真实 OSM way，为什么首尾节点没变，中间节点却被解码错了？这里只追踪归档 Bremen PBF 的 way `3999478`，不是通用 OSM 阅读器，也不是导航工具。

## 新用户：5 分钟跑通
在仓库根目录使用 Node.js ≥22 和 PowerShell；无需安装依赖或构建。先核对归档，再启动本地服务：
```powershell
node --version
(Get-Item public/waytrace/data/bremen-latest.osm.pbf).Length
(Get-FileHash public/waytrace/data/bremen-latest.osm.pbf -Algorithm SHA256).Hash
npm start
```
长度应为 `21334636`；SHA-256 应为 `7129b2606d82aad524343354fe90df106bd487485eec7793c7f585a504cf9899`（不区分大小写）。页面入口为 `http://127.0.0.1:4173/waytrace/index.html`；Ctrl+C 停服。

## 使用者：理解 delta 与固定反例
OSM way 保存有序节点引用，不直接等于坐标；节点 ID 大小和差值都不是空间距离。PBF 文件块先解析 BlobHeader，再取 raw 或解压 zlib 数据，进入 PrimitiveBlock。
按[官方字段定义](https://github.com/openstreetmap/OSM-binary/blob/master/osmpbf/osmformat.proto)，`Way.id` 是 `int64`；`Way.refs` 是 packed `sint64`，须先读无符号 varint、做 ZigZag 反解，再从 0 累加，每条 way 重置。负 delta 合法，不得取绝对值、排序或跨 way 续加。
`DenseNodes.id/lat/lon` 各自做有符号 delta 累加，每个 DenseNodes 消息重置；普通 `Node.id/lat/lon` 是 `sint64`，不做前缀累加。坐标按各自 PrimitiveBlock 的 `(offset + granularity × value) / 10^9` 转成度，默认 offset=0、granularity=100。
本归档 way 的 `name` 是 `Lilienthaler Heerstraße`，`highway=secondary`；这些是快照标签，不是现场路况证据。其全部引用如下：

| 顺序 | 无符号 varint 值 | ZigZag 后 delta | 累加后节点 ID | 纬度，经度（度） |
| --- | --- | --- | --- | --- |
| 1 | 41917646 | 20958823 | 20958823 | 53.1016340, 8.8805731 |
| 2 | 24180477852 | 12090238926 | 12111197749 | 53.1016596, 8.8806326 |
| 3 | 24180447693 | -12090223847 | 20973902 | 53.1016854, 8.8806867 |

正确反解为 `(u >> 1n) ^ -(u & 1n)`，输入和累加器都用 BigInt。错误对照特指 `(Number(u) >>> 1) ^ -(Number(u) & 1)`：Number 位运算会截成 32 位，得到引用 `20958823 → 1373779509 → 20973902`。首尾相同不能证明中间正确；这三个原始值仍在 Number 安全整数范围内，出错原因是位运算宽度。
下面只复现表中已核实的编码值和错误机制，不冒充重新解析整份 PBF：
```powershell
@'
const encoded = [41917646n, 24180477852n, 24180447693n];
for (const decode of [value => (value >> 1n) ^ -(value & 1n), value => BigInt((Number(value) >>> 1) ^ -(Number(value) & 1))]) {
  let reference = 0n;
  console.log(encoded.map(value => String(reference += decode(value))).join(' -> '));
}
'@ | node --input-type=module
```
应依次输出正确的 `20958823 -> 12111197749 -> 20973902` 和上述错误序列。另一个独立错误是把 signed delta 直接当节点 ID：本例只有第一项碰巧正确。

## 对接方：静态数据接口与复现边界
`GET /waytrace/data.json` 请求无参数；JSON 响应包含 `schemaVersion:1`、`sourceFile:"data/bremen-latest.osm.pbf"`、`bytes:21334636`、`wayId:"3999478"`，以及完整 `sha256/sourceUrl/accessedAt/attribution/license/licenseUrl/scope`；完整响应即[清单文件](../public/waytrace/data.json)。
请求示例：`Invoke-RestMethod http://127.0.0.1:4173/waytrace/data.json | Select-Object wayId,bytes`，应得到 `3999478` 与 `21334636`。`sourceFile` 相对清单 URL 解析，不能相对站点根路径解析。
`GET /waytrace/data/bremen-latest.osm.pbf` 请求无参数；成功响应为原始二进制、`application/octet-stream`、21334636 字节，不是 JSON。示例：`(Invoke-WebRequest -Method Head http://127.0.0.1:4173/waytrace/data/bremen-latest.osm.pbf).Headers["Content-Length"]`。
以上静态服务缺失文件返回 404；数据身份由长度和 SHA-256 共同核对。校验失败不能继续引用本表；OSM ID 在 JSON 中用十进制字符串，不把 BigInt 直接传给 JSON.stringify。
算法边界是这份归档和这一个选定对象：不承诺读取任意 PBF、全部压缩格式、历史版本、relations、转向限制或任意 way。节点必须按还原后的 ID 找到坐标，缺失不能跳过后直接连接两端；绘图也不证明道路连通、通行许可或现实安全。
复现必须使用仓库归档；[Geofabrik Bremen](https://download.geofabrik.de/europe/germany/bremen.html) 的 latest URL 会变化。本次 HEAD 跳转到 `https://download.geofabrik.de/europe/germany/bremen/bremen-261224.osm.pbf`；固定文件名仍需核对哈希。
`accessedAt` 记录本次读取并校验归档的 UTC 时刻，不是地图采集日期；归档 HeaderBlock 的 replication timestamp 为 `2026-12-24T21:21:14Z`，也不代表每个节点的观测时刻。

## 数据署名与许可
地图数据：**© OpenStreetMap contributors**；区域提取由 Geofabrik 提供。使用数据或其图示时保留可见署名，并链接 [OSM copyright](https://www.openstreetmap.org/copyright)；分发数据时直接附上 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)。仓库代码的 MIT 许可不替代地图数据许可。
ODbL 区分数据库与 Produced Work：不能据此断言整个应用都须采用 ODbL；公开使用衍生数据库时应遵守同许可及机器可读副本或变更说明的提供要求（§4.4、§4.6）。图像上的署名不能替代数据库分发义务。

## 本次变更说明
新增分层说明、来源清单、无依赖解析器与本地回放页面；从归档核实全部三个引用、坐标、标签及时间戳，并保留 32 位错误对照。
