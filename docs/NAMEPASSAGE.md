# 留名 / Name Passage

## 问题

把两个不同的字符串送过同一条合成交接规则，哪一站第一次让它们不可再按字段区分？扩大最后一站的接收范围，能不能把之前丢掉的字符找回来？这是关于字符串映射与信息传递边界的实验，不是现实服务案例、人口统计研究、错误率预测或身份解析。

使用者输入两个字符串；页面显示 Unicode 码位和逐站文本。三条有损或保持变换：`mark-strip` 做 NFD 分解后删除 `\p{M}` Unicode 组合标记、保留其他字符；`punctuation-fold` 再删 `\p{P}` 标点并执行 Unicode 大写；`nfc-control` 仅做 NFC 规范组合。最后分别比较只拓宽下游可接受范围（widen）与重新从源携带原文并单独带上搜索键（carry-original）。

表单中输入、样例和规则变更都是草稿；只有点击“应用交接”且整体校验成功后，才更新当前的三站展示。每段输入最多 120 个 Unicode 码位。导出只包括**当前已应用**结果；一旦改了输入即禁用，错误不会替换上个有效交接。

## 可复算见证

| 原字符串 | NFD 结果 | 删除的 Unicode 组合标记 | 字段值 |
| --- | --- | --- | --- |
| `gödel`（`U+00F6`） | `go\u0308del` | `U+0308` | `godel` |
| `godél`（`U+00E9`） | `gode\u0301l` | `U+0301` | `godel` |

这是两个**非规范等价**字符串在明确有损变换下相撞的构造例子，不是两条真实记录或个人被系统误合并的证据。若 A 和 B 在输入源文本时已经完全相同，页面标明相同自源文本开始，不归因于后续变换。页面没有真实性判定、匹配分数或错误率。

精确对照 `José`（`U+00E9`）与 `Jose\u0301`（`U+0065 U+0301`）：两种码位序列是 Unicode 规范等价表达，NFC 后应为同一规范编码形式；该操作不删除信息，不应误标为损失。nfc-control 的全部 removed codepoints 数组保持为空。

widen 只改变下游是否可接收字符串，并不能从上游相同的 `godel` 唯一反推出 `gödel` 或 `godél`。carry-original 则明确模拟源端把已经保留的两个源值再次传递，同时携带下游 search key。`recovered: true` 只表示从已输入源值复制，绝不是猜测、识别、匹配或核实真实姓名。

## 把真实字段交给独立接收端

发送页现在分清两种导出：**完整审查证书**包含源文本、原码位和全程变换，供自己审查；**交接包**则只含声明要传走的字段，不包含隐含审查历史。接收页只读取使用者选取的一份 JSON，没有发送页窗口、源原文、自动载入样例或本机存储可供补齐缺口。

- key-only：包中仅有 A、B 两个 ID 和各自搜索键，以及固定的协议版本、变换标识与模式。两条记录仍分别存在；不带原文、源码位、阶段日志或证书。此模式下接收端无法检查搜索键是否真的从发送者声称的原文计算得来，因为并未收到原文。
- carry-original：额外携带两份原文。接收端按声明的规则重算，核对每份原文与搜索键相符；这只是功能一致性核对，不证明发件者、数据真实性或原文的现实姓名归属。
- 完整审查证书不符合交接包协议，接收页会拒绝；不悄悄从证书中抽取原文再扮演未知。

可执行反例：固定相同规则时，源对 gödel / godél 和源对 godel / godel 都可以生成**逐字节完全相同**的 key-only JSON。前者原来有区别，后者原来无区别；任何仅依据这同一份包的接收端，都不可能正确确定是哪一种来源。因此接收页显示“未收到原文，无法比较”，而不是把显示键当作恢复的姓名，也不声称原文一定不同。发送页上携带原文的路线则真的改变了交接文件内容，不是从丢失的键猜回原文。

交接包最大 128 KiB，恰有两条按 A、B 排列的记录；未知字段、额外源文本、畸形 JSON、版本不符、随行原文与键不一致均在更新现有接收结果之前拒绝。导入失败保留上一份完整结果；快速连续选文件时以最新选择为准。空字符串明示为空，不被静默丢弃。原文属于输入者，携带与导出须使用者主动选择；这里不提供去标识、隐私认证或身份匹配服务。

## 已有先例及实际范围

[Unicode UAX #15](https://www.unicode.org/reports/tr15/) 规范定义组合、分解及规范等价；不应该把规范等价与主动删标记混为一谈。[OpenRefine clustering reference](https://openrefine.org/docs/technical-reference/clustering-in-depth) 直接说明 `gödel` 和 `godél` 的 fingerprint collision 可能产生 false positives；[CyberChef](https://github.com/gchq/CyberChef) 具备本地转换及逐步操作。变换方法和碰撞机制已存在，不主张算法原创。此作品的窄切口，是固定保留源文本，以真实操作显示首个相等阶段，并比较改变接收范围与源值再传递的差异；没有真实办事记录或使用者证据证明它降低实际误认。

英国 [names design guidance](https://design-system.service.gov.uk/patterns/names/) 与 [Passport Office 的特定业务规则](https://www.gov.uk/government/publications/names-that-cannot-be-used-in-passports-caseworker-guidance/names-names-that-cannot-be-used-in-passports-accessible)各适用于其自身制度；本作品不拼接虚构转站为实际政府系统，也不推断实际系统怎样储存或处理姓名。

## 隐私与限制

默认字符串是合成测试输入，不是人的资料。输入只保留在当前标签页内存。页面不联网、不写 storage、没有账号、广告、遥测、姓名清洗 API 或第三方运行时资产。JSON 只在用户主动点击导出时生成，明确标记为 synthetic passage。

引擎输入严格限于 `a`、`b`、`profile`、`repairMode` 四个字段，每个字符串最多 120 个 Unicode code points；拒绝额外字段、不支持模式与未配对代理项。组合标记使用通用 JavaScript Unicode property escapes，不限于一个拉丁扩展区段。不同 browser JavaScript Unicode 数据版本可不同；canonical NFC 控制、点码保留和 collision fixture 必须一起审查，不把某个固定码位范围当全部字母书写系统。
