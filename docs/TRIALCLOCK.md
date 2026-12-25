# 时签 / Trial Clock

时签是一件本地日期证据阅读作品，入口为 [public/trialclock/index.html](../public/trialclock/index.html)。它把同一条 ClinicalTrials.gov 记录的首次提交、首次满足质控的提交、首次公开张贴与实际研究开始分别放在时间线上；不把任何一个字段自动当作患者同意日期，也不据此裁决研究者、论文或试验。

## 一条记录，四种日期

固定样例是 [NCT04280705 / Adaptive COVID-19 Treatment Trial (ACTT)](https://clinicaltrials.gov/study/NCT04280705)。[官方 API](https://clinicaltrials.gov/api/v2/studies/NCT04280705) 的具名字段选摘如下：

| 本页日期 | 值 | 原始 API 字段 |
|---|---|---|
| 首次提交 | 2020-02-20 | protocolSection.statusModule.studyFirstSubmitDate |
| 首次提交满足 QC 标准的记录 | 2020-02-20 | protocolSection.statusModule.studyFirstSubmitQcDate |
| 首次公开张贴 | 2020-02-21，ACTUAL | protocolSection.statusModule.studyFirstPostDateStruct |
| 研究开始 | 2020-02-21，ACTUAL | protocolSection.statusModule.startDateStruct |

因此提交至公开相隔一个日历日；公开日期与 ACTUAL start 同日。同日没有时分顺序证据；QC 字段也不应被改写成质控人员完成审核的具体时刻。[ClinicalTrials.gov 术语表](https://clinicaltrials.gov/glossary) 区分 first submitted、first submitted that met QC criteria、first posted 和 study start。ACTUAL start 指登记所报首位受试者入组日期，不是本选摘中独立记录的首次知情同意日期。

## 来源与完整性

[record.json](../public/trialclock/record.json) 是有字段路径标注的人工选摘，**不是完整 API 响应，也不是首次提交内容或版本历史档案**。其 retrievedOn、apiVersion、apiDataTimestamp 是该选摘携带的来源元数据；不表示离线页面访问时的实时状态。本页没有当年完整登记字段、first consent 或全部修订证据，不能反推首次提交时所有字段的完整性。

用户也可以通过本机文件选择器导入自己事先保存的 ClinicalTrials.gov Public API v2 **完整 JSON 响应**。导入是显式本地文件读取，不会在下载前自动联网拉取 API 数据，不把完整响应重新下载到云端。引擎从所选完整响应映射本作品需要的具名字段，先验证完整导入及日期顺序，再一次性替换当前记录；读取、解析或校验失败时保留原记录和已显示结果。完整响应支持并不改变随包的 `record.json` 是字段选摘这一事实。

[manifest.json](../public/trialclock/manifest.json) 指定 record.json 的 UTF-8 字节数与 SHA-256。页面读取同源 manifest/record，以 WebCrypto 对原始文件字节核验，通过后才展示分析。专项测试用 Node 标准库独立重算字节数与摘要；不把 JSON 重新序列化后再计算。本地摘要能发现记录与清单不一致，不能认证 registry 签名、数据真实性或版本来源，也不能防止记录与清单同时被替换。

## 两套条件，不作混同

- [ICMJE 临床试验登记政策](https://www.icmje.org/recommendations/browse/publishing-and-editorial-issues/clinical-trial-registration.html) 是期刊考虑发表的政策：登记不晚于首位患者同意入组，并使用首次提交登记材料的日期作为登记日期。日期比较不能替代其对登记字段和公开可获得性的其他要求。缺少有出处的首次 consent 日期时，本页保留未知；同日只报告顺序未知。
- [42 CFR §11.24(a)](https://www.ecfr.gov/current/title-42/chapter-I/subchapter-A/part-11/subpart-B/section-11.24) 明定 applicable clinical trial 首位受试者实际入组后的 **21 个日历日内**提交指定登记信息，第 21 个日历日包含在日期边界内。与 ICMJE 的 consent 约束不同，这里不把该明确的 calendar-day 规则误当作 21×24 小时时长；日期晚于实际入组第 21 天才记作越界。本页仍不凭 phase、研究类型或 ACTT 名称自行判断 ACT 适用性，也不核验必交字段是否完整；结果不是法律合规认定。
- [ClinicalTrials.gov 术语表](https://www.clinicaltrials.gov/glossary) 将 first submitted that met QC criteria 定义为首次提交满足质控标准的那份记录。它不是工作人员审核完成时刻；公开字段只给出日期。

首次 consent 日期须同时填写出处；FDAAA 的适用或不适用判断须填写依据。所有补充都是明确归属审阅者的材料，工具不自动认证其真实性，不把它们写回冻结记录，更不凭当前政策摘述追溯裁定 2020 年的完整合规状态。

## 本地运行与边界

原生 ES modules，无构建步骤或第三方运行依赖。正常启动只读取同源程序、manifest.json 和 record.json，不在启动时访问 registry/API、政策网站或其他远程服务；来源链接由用户主动打开。完整 API v2 响应仅在用户选择本地 JSON 文件后读取。审阅者输入不自动上传、不自动持久化；JSON 证词由导出按钮触发，只下载到本机，保留原记录来源及审阅者依据的区别。

“数据在本地”不等于任意首次访问都能断网打开：需要已可用的本地静态服务器或另行验证完整的站点离线缓存；同源仍可能是网络托管。WebCrypto 可用性及字节完整性验证是加载前提，失败不得悄悄改用远程记录或展示未验证结果。外部来源页面不在本作品的离线保证内。本站的离线准备由主站独立管理，本专项测试不代替 service-worker 完整性和生命周期测试。

本作品不评价疗效、伦理、研究诚信、论文偏倚、招募资格或期刊最终接收决定，也没有真实审阅者效果研究。专项验证命令：

    node --test tests/trialclock-data.test.mjs
