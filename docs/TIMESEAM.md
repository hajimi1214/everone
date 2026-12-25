# 时缝 / Time Seam

## 快速开始

### 这件作品回答什么问题

同一段 UTC 边界，用 JavaScript / POSIX 的连续 Unix 秒计算，和把 UTC 闰秒接缝补进 TAI 线性计数，结果会不会一样？**时缝**让使用者输入两个 UTC 瞬间，直接并列显示 POSIX 秒数、跨过的闰秒数量、TAI 秒数和结束时的 `TAI − UTC`。它展示的是一个有明确数据快照的时间尺度见证，不是时钟同步服务。

### 5 分钟跑通

仓库不需要安装依赖或构建：

```sh
node server.mjs
```

打开 `http://127.0.0.1:4173/timeseam/index.html`。页面默认填入：

```text
开始：2016-12-31T23:59:58Z
结束：2017-01-01T00:00:01Z
```

点击“比较这段时间”，应看到：

| 指标 | 数值 |
| --- | ---: |
| JavaScript / POSIX 显示的秒数 | `3` |
| 跨过的闰秒数量 | `+1` |
| TAI 线性秒数 | `4` |
| 结束时 `TAI − UTC` | `37 s` |

接缝标签是 `2016-12-31 23:59:60 UTC`。它不是 JavaScript `Date` 能表示的时间戳；页面把它作为闰秒标签显示，并把对应的实际生效边界定位在 `2017-01-01T00:00:00.000Z`。

## 使用者手册

### 数据来源与完整性

页面运行时读取随项目保存的 `public/timeseam/leap-seconds.list`，不向数据源发起运行时请求。`public/timeseam/data.json` 是这份本地快照的清单：

- 来源：IANA tzdb 的 [`leap-seconds.list`](https://data.iana.org/time-zones/tzdb/leap-seconds.list)；
- 清单记录的抓取时间：`2026-12-24T21:20:00Z`；
- UTF-8 字节数：`5065`；
- SHA-256：`db5a895f16853b03bfc865e8d68f9fc8710ef1740e3400c701cd46a5bbbc3433`；
- 快照包含 `1972-01-01` 的初始 `TAI − UTC = 10 s`，以及截至 `2017-01-01` 生效的最终 `37 s`；初始行是基准行，之后有 `27` 次正闰秒；
- 文件说明其内容更新至 IERS Bulletin C，并解释 UTC、TAI、UT1 的关系。页面同时提供 [IERS Bulletin C](https://hpiers.obspm.fr/iers/bul/bulc/) 作为原始机构入口。

启动时，页面用 Web Crypto 对本地文件计算 SHA-256，并同时核对字节数和清单哈希；任一不一致就停在“来源校验失败”，不开放比较按钮。

### 三个预设

- **2016 闰秒附近**：`2016-12-31T23:59:58Z` → `2017-01-01T00:00:01Z`，POSIX 为 `3 s`，跨过 `1` 个闰秒，TAI 为 `4 s`。
- **1972 → 2017**：`1972-01-01T00:00:00Z` → `2017-01-01T00:00:00Z`，POSIX 为 `1,420,156,800 s`，跨过 `27` 个闰秒，TAI 为 `1,420,156,827 s`；`TAI − UTC` 从 `10 s` 变为 `37 s`。
- **一个普通 UTC 日**：`2020-01-01T00:00:00Z` → `2020-01-02T00:00:00Z`，POSIX 和 TAI 都是 `86,400 s`，跨过 `0` 个已归档闰秒，结束偏移仍为 `37 s`。这只说明该区间没有表中的接缝，不把所有 UTC 日预设为固定长度。

输入应使用带 `Z` 的 ISO 8601 UTC 字符串。页面会把结果端点规范化为带毫秒的 ISO 字符串；起点和终点必须可被 JavaScript `Date.parse` 解析，且终点晚于起点。

### 闰秒标签与 POSIX / TAI 边界

`leap-seconds.list` 的每个数据行给出 NTP 秒数、`TAI − UTC` 偏移和一个生效日期。例如：

```text
3692217600      37      # 1 Jan 2017
```

引擎把该生效日期解释为 `2017-01-01T00:00:00Z`，并把插入的 UTC 标签显示为前一秒所在日期的 `23:59:60 UTC`：

```text
生效边界：2017-01-01T00:00:00.000Z
闰秒标签：2016-12-31 23:59:60 UTC
```

边界的计数口径是：

```text
POSIX 秒数 = (结束毫秒 − 开始毫秒) / 1000
闰秒数量 = 结束时偏移 − 开始时偏移
TAI 线性秒数 = POSIX 秒数 + 闰秒数量
```

`offsetAt` 在生效瞬间采用新偏移；`compareScales` 把 `effectiveMs > startMs && effectiveMs <= endMs` 的行列为这段区间跨过的接缝。因此，起点严格排除同一毫秒的接缝，终点包含同一毫秒的接缝。POSIX 的 `Date` 时间轴没有额外插入一个可寻址的 `23:59:60` 毫秒，TAI 结果通过端点偏移差补回该秒。

## 算法与接口

### 页面流程

1. `app.mjs` 读取 `data.json` 清单，并从相对路径加载 `leap-seconds.list`。
2. 校验字节数和 SHA-256；通过后调用 `parseLeapSeconds`。当前快照解析为 `28` 行，其中 `1` 行是初始偏移，`27` 行对应正闰秒。
3. 预设或手动边界调用 `compareScales`；页面按整数秒显示三个时长指标，完整表格由 `formatLeapRows` 生成。
4. 时间线把每个接缝显示在其 `23:59:60 UTC` 标签位置；点击完整表中的一行，会把比较区间设为该生效边界前后各约两秒。

### `public/timeseam/engine.mjs` 导出

以下接口是本地 ES module 的纯计算入口；它们不读取文件、不访问网络，也不修改传入数组。示例均使用仓库内的快照。

#### `parseLeapSeconds(source)`

**请求**：闰秒表文本字符串。解析形如 `NTP 秒数 偏移 # 日期标签` 的行，忽略注释和其他行。

**响应**：按文件顺序返回对象数组，每项包含 `ntpSeconds`、`offset`、`effectiveMs` 和 `dateLabel`，数组另带 `validUntilMs`。逐行检查 NTP 与日期注释完全一致；本档案始于 1972 年偏移 10，末行为 2017 年偏移 37，中间偏移每次增加 1。

```js
const entries = parseLeapSeconds(await readFile('public/timeseam/leap-seconds.list', 'utf8'))
console.log(entries.length) // 28
console.log(entries.at(-1).offset) // 37
```

非法文本、无效日期、非安全整数或不满足递增规则时抛出 `TypeError` 或 `RangeError`。

#### `offsetAt(entries, epochMs)`

**请求**：`parseLeapSeconds` 的结果和 Unix 毫秒数。

**响应**：该时刻的 `TAI − UTC` 秒数；生效边界本身已经采用新偏移。

```js
offsetAt(entries, Date.parse('2017-01-01T00:00:00Z')) // 37
```

#### `compareScales(entries, startIso, endIso)`

**请求**：闰秒条目数组，以及两个严格 ISO UTC `Z` 边界字符串（最多三位小数）；拒绝本地时间、无时区输入和不存在的日历日期；`endIso` 必须晚于 `startIso`。

**响应**：返回 `startIso`、`endIso`、`posixSeconds`、`leapSeconds`、`taiSeconds`、`startOffset`、`endOffset` 和 `crossed`。`crossed` 是跨过的条目数组副本，每项额外带有形如 `2016-12-31 23:59:60 UTC` 的 `leapLabel`。

```js
compareScales(entries, '2016-12-31T23:59:58Z', '2017-01-01T00:00:01Z')
// { posixSeconds: 3, leapSeconds: 1, taiSeconds: 4,
//   startOffset: 36, endOffset: 37,
//   crossed: [{ leapLabel: '2016-12-31 23:59:60 UTC', offset: 37, ... }] }
```

无效边界或非递增区间抛出 `RangeError`；错误输入数组或非有限毫秒值抛出 `TypeError`。

#### `formatLeapRows(entries)`

**请求**：解析后的条目数组。

**响应**：跳过初始基准行，返回供表格展示的每次闰秒条目，并增加 `effectiveUtc` 和 `leapLabel`。当前最后一项为：

```js
formatLeapRows(entries).at(-1)
// { offset: 37, effectiveUtc: '2017-01-01T00:00:00.000Z',
//   leapLabel: '2016-12-31 23:59:60 UTC', ... }
```

## 限制

- 这是对固定本地快照的区间比较，不是授时、时钟同步、闰秒预测、法律时间建议或通用时间库。
- JavaScript `Date` 和常见 POSIX 表示不接受 `23:59:60` 作为可寻址时间；作品只能用可解析的边界计算，再生成一个接缝标签。
- 表的有效区间为 `[1972-01-01T00:00:00Z, 2027-06-28T00:00:00Z)`，上界来自原文件 `#@`。越界输入被拒绝，不向 1972 年前或到期后外推。文件有效期不是地球自转或未来政策的预测。
- 当前解析器要求每次偏移严格增加 `1`，只覆盖这份全为正闰秒的表；它没有实现负闰秒、非整数偏移或其他时间尺度。
- `effectiveMs` 由 NTP 字段减去 Unix 纪元差得到，并与严格解析的日期注释逐行核对。时间线用 TAI 已逝 SI 秒定位：默认区间里的闰秒占 `[2,3]` 秒，整轴共 4 秒，不把闰秒画成 POSIX 的前一秒。
- 页面展示的 TAI 是区间内的线性秒数差，不输出绝对 TAI 日期；结果只对明确给出的两个边界和这份表负责。
- 数据完整性校验能发现本地文件被替换或损坏，不能证明远端来源在抓取之后没有变化，也不能替代 IANA、IERS 或 BIPM 的最新公告。

## 复现

### 复现页面

在仓库根目录执行：

```sh
node server.mjs
```

Node 静态服务器默认绑定 `127.0.0.1:4173`，只暴露 `public/`；访问 `http://127.0.0.1:4173/timeseam/index.html`。页面的运行时数据请求是同源的 `./leap-seconds.list`，不会依赖网络上的实时文件。

### 复现数值

下面的 Node 22+ 命令直接调用同一个引擎和同一份本地数据：

```sh
node --input-type=module -e "import { readFile } from 'node:fs/promises'; import { parseLeapSeconds, compareScales } from './public/timeseam/engine.mjs'; const entries = parseLeapSeconds(await readFile('public/timeseam/leap-seconds.list', 'utf8')); console.log(JSON.stringify(compareScales(entries, '2016-12-31T23:59:58Z', '2017-01-01T00:00:01Z'), null, 2));"
```

关键输出应为：

```json
{
  "posixSeconds": 3,
  "leapSeconds": 1,
  "taiSeconds": 4,
  "startOffset": 36,
  "endOffset": 37
}
```

同时核对本地快照：

```sh
sha256sum public/timeseam/leap-seconds.list
```

应得到 `db5a895f16853b03bfc865e8d68f9fc8710ef1740e3400c701cd46a5bbbc3433`。Windows PowerShell 可用：

```powershell
(Get-FileHash public/timeseam/leap-seconds.list -Algorithm SHA256).Hash.ToLower()
```
