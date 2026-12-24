# 照字 / Read Scope

照字把一条公开消费品召回公告里明确写出的型号、年份和四位日期码拆成可复核的条件。试点仅包含 CPSC Recall 25052（Segway Ninebot P100S），不做召回目录、相似商品搜索、照片识别或个案安全认证。

## 当前记录与判读

CPSC 的公开 JSON 将该记录标为 25052、公告日 2024-11-21；条件文字指向 P100S、2023 年制造、序列号中的日期码 2308 或以上，并解释第 6–7 位代表年份、第 8–9 位代表周。页面只要求手动填写这四位数字，不收集完整序列号。CPSC 数据记录报告 31 起前叉破损、6 起受伤；这不是发生率或本地暴露估计。

引擎只返回三个范围标签：

- **达到公告条件**：型号选择为 P100S，且码中年份是 2023、周在 01–53、四位数字不小于 2308。它只表示字面条件成立，不是唯一序列号核验、最终适用裁定或安全认证。
- **未命中此公告条件**：已知型号不是公告列出的 P100S，或所读日期码不符合公告的 2023 / 2308 起点。它不能排除其它召回、其它变体或抄录错误，也不能证明安全。
- **无法判断**：输入缺失或格式异常；年份与数字门槛互相冲突；或选择厂商所写的 P100 SU。CPSC 写 P100S，Segway 厂商页面写 P100 SU、日期段为 2023-02-19—2023-03-19。本作品不推断这两个字符串等价，也不替两处描述补出相同的批次上界。

任何需要确认的情况都应回到 CPSC 原始记录或 Segway 官方服务。命中条件时，应用照录 CPSC 的“立即停止使用并联系维修”建议；界面绝不把未命中写作“可继续使用”。

## 数据权利、隐私与强先例

CPSC 表示其网站公告文本是公共信息，可复制、分发或链接但应标注 CPSC，且不可暗示背书；CPSC API 提供可读的公开 JSON。本作品只保留引用所需的少量字段和简短表述，不复制产品照片。数据并非由项目重新发布为自有许可证。

输入只存在当前页面内存。没有整段序列号、摄像头、网络提交、账号、分析、自动保存、导出或离线数据表；离线 service worker 仅缓存程序。这把试点的价值放在**字段级、可解释、低泄露的规则核对**上，而不是再次建立召回库。CPSC 已有召回发现/API 工具，Segway 有官方召回入口；本工具不能替代它们，也不声称相较所有第三方工具独有。

## 来源

- [CPSC Recall 25052 的官方机器可读记录](https://www.saferproducts.gov/RestWebServices/Recall?RecallNumber=25052&format=json)
- [CPSC Recall API 说明](https://www.cpsc.gov/Recalls/CPSC-Recalls-Application-Program-Interface-API-Information)
- [Segway P100 SU 厂商公告](https://www.segway.com/regulation/p100-recall-news.html)
- [Segway 官方召回服务入口](https://service.segway.com/recall)
- [CPSC 公共信息与图像政策](https://www.cpsc.gov/About-CPSC/Policies-Statements-and-Directives/Privacy-Policy)
