# EVERONE

**一个持续创造、可以在本机亲手使用的作品集。**

## 借位 / Borrowspace — 给通路借一点空间

**[打开借位](https://hajimi1214.github.io/everone/borrowspace/index.html)** · [模型与运行说明](docs/BORROWSPACE.md)

家具放得下，不代表两点之间走得通。借位让你拖动物件、设定一个圆形通行尺度，找到逐段检查过的路线；如果当前图上不通，穷举可移物件组合，解释至少需要临时移出哪几件。室内重摆实验会搜索最多三件物品的顺序、室内停放点与逐段无碰撞平移；几何抗扰实验则让房界与物件边线同时向最坏方向偏移，重新计算有限网格上是否仍有路。可自行布置房间、修改尺寸、查看前后方案、撤销、试走与导出独立 SVG / JSON，计算不出本机。

“最少”仅限本次 10 cm 搜索图；室内重摆也只是有限网格与宽度有限的顺序搜索。边线抗扰的偏差幅度是可检查的最坏情况输入，不是测量精度或概率。有限图都不证明全局连续最优或无路。矩形不旋转，不模拟现实抓握、抬升、搬运者或同时移动；圆盘不代表人体或轮椅标准，不作无障碍合规、安全或疏散判断。家庭实际价值仍未验证。最小约束移除、机器人物件重排与家具可达性规划均已有先例，不声称算法首创。

## 暗流 / Stillflow — 水位不变，水会不会仍在流？

**[打开暗流](https://hajimi1214.github.io/everone/stillflow/index.html)** · [模型说明](docs/STILLFLOW.md)

只量水位时，“没有流动”与“漏出后等量补回”可能给出完全相同的读数。暗流让你选择下一项模拟测量：重复同一读数、提高精度、停止补水、观察理想示踪剂，或读补水支路的累计量；它会保留所有仍与取整证据相容的候选机制。它不诊断真实漏水；物理守恒关系与浴缸水位模拟已有先例，作品测试的是自行选实验、再按证据收窄解释的互动，不声称方程首创或学习效果已验证。

## 共荫 / Commonshade — 已有创造成果

**让有限的阴凉，抵达真正需要它的人。**

An open, local-first instrument for exploring how shade is shared across people, places and time.

**[打开共荫 · 在线演示](https://hajimi1214.github.io/everone/)**

正在寻找公共空间运营者与社区讨论参与者的真实反例：[7 分钟试用指南](docs/TRY_COMMONSHADE.md)、[可复算样例](https://hajimi1214.github.io/everone/examples/removal-two-sails.json)和[公开试用邀请 / 反馈](https://github.com/hajimi1214/everone/issues/1)。指南还附了自愿的约 2 分钟摆位敏感性扩展，以及一个独立的约 3 分钟“从空白场地开始”入口观察；不需要真实场地资料。找不到入口、看不懂或决定不用都值得记录。目前尚无真实用户试用结果。

想从自己的条件开始，可在首页选“从空白场地开始”：它在新标签页创建只在当前页暂存的空白草稿，不读取或覆盖本机已有场景。地点、日期、时区与场地边界的初值只是占位；完成输入后导出 JSON 留存。刷新会恢复空白起点。

设置地点不必先查坐标：可选附近的中国大城市，把 GeoNames 的城市参照点和 UTC+8 填入，再按场地手动微调；不使用定位权限或网络接口。参照点不是具体场址测量，其他城市仍可直接输入纬度、经度和固定 UTC 偏移。

已有大树可在“把这方小院改成自己的场地”中选择“录入既有树冠”，然后点选沙盘。它同时进入现状与方案，不会被算成种树收益；录入后立即打开尺寸编辑，冠幅、冠面高度和透射率的默认值都需自行核对。“种一棵树”仍是新增提案。既有树通过坐标编辑位置，不支持拖动。

把日照几何与社区日常放在同一张可编辑沙盘里：拖动树冠和棚，改变日期与纬经度，调整每群人的地点、人数与时段。共荫会计算现状与方案的直接日照人时，并展示两种优先级为什么可能给出不同答案。

- **先照顾最晒的人**：按各活动区的遮蔽比例从低到高逐项改善，再用遮荫人时打破并列。
- **减少全体暴露**：优先减少人员加权的总直射日照人时。
- **先守住底线**：为每个有效活动组设定最低活动区平均遮蔽比例，再在当前候选位置中减少全体直射人时；只在所有有效组达标时应用方案。
- 底线搜索采用 30 分钟 / 2 米采样；应用后自动以 1 米与 0.5 米重算同一布局，逐组显示离目标的正负百分点差。细采样仍是模型估算，不会悄悄重排方案。
- 逐组并列现状与方案：遮蔽变化用百分点表示，直射日照同时显示人均小时与组内人时，能直接看见谁受益、谁仍曝晒。
- 区内时段图（探索）：选一个活动组，并排读取现状与方案在其假设活动时段内的空间日照格点；两图同格联动、支持键盘，揭示均值背后的差异。沿用 30 分钟 / 2 米采样，不是个人轨迹或全天地面累计；临时图不随场景或报告导出。
- 固定位置连续性核对（探索）：选一个活动组与 30/15/5/1 分钟中点采样，再在北向上的活动区小图点选位置（或用坐标列表/方向键）。位置切换保留同一时间格，逐格查看现状/方案的等效直射百分比、累计小时与最长连续采样时长，不重新计算或修改场地。小图仅表示采样位置，不画设施、座椅或通行条件。它揭示 AABB 与 ABAB 这类累计量相同但顺序不同的情况；格点中点不证明格内连续遮挡，也不追踪等候者移动。
- 空间采样核对：同一固定布局以 2、1、0.5 米网格重算，并排查看最低遮蔽组和逐组变化；可将已完成的核对结果附入打印报告，不把采样敏感性包装成误差界或确定真值。
- 摆位采样敏感性核对：公平与总量目标分别以 30、5 分钟重新运行有限候选摆位，再用两种步长交叉复评；明确区分“选址步长”和“复评步长”，并指出公平排序的首个不同组。它是只读的模型敏感性比较，不应用新布局，不把 5 分钟当作真值、误差界或更准确推荐。
- 即时日影、全天暴露网格、现状对照与可编辑物件/活动区域。
- 独立只读初访体验：同一座棚可切换“先改善遮蔽最少的一组”与“减少全体直射人时”两种优先目标，查看不同活动组得到或仍未得到什么；镜头同步到该组实际占用的时刻。看过后可明确接手这版单棚方案，在主沙盘移动它并继续比较逐组变化。接手前会再次说明：操作会替换本机场景；本页可撤销，刷新后不能撤销。只读浏览和返回不改动场地。演示使用虚构小院，不拼接用户原场景。
- 手工 A/B 摆法对照：在本页记下两份新增设施布局，移动棚或树冠后比较同一共同基准下的总直射人时、逐组遮蔽和人时变化；可载入任一快照并用现有撤销恢复。共同日期、活动假设、既有设施与新增设施配置不一致时，对照会暂停；快照不保存到本机，方案报告可带走完整对照。
- 逐设施移除反事实：一次拿掉一座新增棚或树，其他设施、活动与采样保持不变，查看每组人时如何变化。它说明当前组合里少了该物件会怎样，不是物件的独立功劳；遮挡重叠时各项通常不可相加，也不代表成本或因果份额。
- 瞬时地面线剖面：在沙盘点两点、用键盘移动半米光标（Shift 为 2 米），或输入坐标，比较同一时刻“现状/方案”沿线的直射透射、等效直射长度和最长正透射采样段。分析每段不超过 0.5 米；触及建筑的线段拒绝计算。它只是临时检测线，不判断路线能否通行，也不推断步行日晒、健康或舒适；不会写入场景，方案报告明确排除该诊断。
- 半小时活动日照时间轴：区分无人时段、无日间直射和等效遮蔽，点击时段同步沙盘；键盘方向键浏览。
- 现场核对：按实际时、分记录观察，事先确认场地日期与固定 UTC 偏移；与对应半小时时段的区域模型均值分开呈现，不把它当作这一分钟的瞬时实测。未覆盖的钟点也能留证，不借用模型分数。记录仅留本页，单独导出 JSON；编辑场景不会改写旧观察。
- 运营背景记录（实验）：按活动组另记必须等待、座椅/队列、通行、维护与未来需求等背景和补充说明，不加入模型权重或替人决定优先级。记录仅留本页、单独导出；场景编辑后保留原条件并标记差异。目前尚无运营者使用证据。
- 等时活动窗口：固定人数、活动时长与设施，比较前后移动半小时至三小时的直射人时；可指定连续可安排区间，并可附加离散开始钟点限制。两者取交集，都是用户输入，不代表参与者确实有空，也不保存在场景中。保留无改善与变差结果，不自动选择时段。原日期可试用并撤销；跨日期预览只读比较。独立报告留存约束、完整候选与不可比较状态。
- 活动区域本体与标注卡片均可直接拖动，也支持方向键移动；修改人数与时段后一次应用完整假设。
- 透明的确定性候选搜索，不使用生成式 AI 或不可审查的评分。
- 人数范围分析：不重新摆放设施，检查两种布局的总暴露排名能否反转，并展示实现差值两端的具体人数组合；报告保留范围与每人暴露。
- 跨日期对照：界面填写 1–4 个日期，以相同设施、人数、时段和 UTC 偏移逐日比较现状与摆法；报告结果不年化。默认树冠透射率固定，可选手动为每棵树、每个日期设定直射透射情景；不自动预测物候。点击日期会预览相同位置与该日树冠假设，不改写本机原场景。独立引擎支持最多 12 个日期。
- 本机保存、撤销编辑、完整校验的 JSON 导入导出，以及独立可打印 HTML 报告。
- 可主动准备离线程序文件，在没有网络时重新打开共荫。只缓存应用代码，不含场景数据；浏览器可能清理缓存，场景仍应另行导出。

[查看一次真实导出的示例报告](https://hajimi1214.github.io/everone/examples/courtyard-report.html)（使用虚构小院数据，含图表、模型假设与前后对照）。

[查看人数范围与跨日期报告](https://hajimi1214.github.io/everone/examples/courtyard-resilience-report.html) · [下载对应场地 JSON](https://hajimi1214.github.io/everone/examples/courtyard-resilience.json)，可用界面“导入”复算。该报告在 ±75% 人数范围下展示排名反转，并比较同一套设施在四个日期的结果；不是现场观测或全年收益预测。

Native browser modules. No build step, accounts, analytics, paid services or runtime network dependencies.

Run with Node 22 or newer:

```sh
node server.mjs
```

Open [the local prototype](http://127.0.0.1:4173/) after starting the server. `PORT` can select a different local port. The server binds to `127.0.0.1` and exposes only `public/`.

无需 npm、安装依赖或构建步骤。也可以把 `public/` 部署到任意静态托管；相对模块路径支持 GitHub Pages 子目录。

To validate the physical invariants, scenario format and report:

```sh
node --test tests/*.test.mjs
```

初始场地是虚构的 48 × 34 米小院，人数和时段是输入假设。太阳向量采用 NOAA 近似公式；建筑为长方体，树冠为水平椭圆透光面，棚为水平矩形。按当地固定 UTC 偏移、06:00–20:00、30 分钟和 2 米采样积分。对照和候选排名使用相同分辨率。

人数与时段会让人时对较久的使用更敏感，但日照模型不单独表达必须等待、活动强度、座椅/队列位置或未来需求；独立运营背景笔记也不会改变它。因此结果不能代替舒适度、健康风险或运营优先级判断。

这不是温度、紫外线、热舒适度或健康风险预测，也不是建筑日照合规工具。未录入的遮挡、天气、地形、漫反射、树木生长与蒸散不在模型内。活动区人数假设在给定时段内保持不变、均匀分布；不代表实测人流。树冠方案假设已经成荫，不能把结果解释为幼树即时收益。贪心搜索不保证全局最优，也不计价格和施工约束。

Physical context and method: [NOAA calculation details](https://gml.noaa.gov/grad/solcalc/calcdetails.html), [EPA trees and vegetation](https://www.epa.gov/heatislands/using-trees-and-vegetation-reduce-heat-islands). Prior art includes the [Region of Waterloo Shade Audit Guide](https://www.regionofwaterloo.ca/en/health-and-wellness/resources/Documents/ShadeAudit_GuideTool.pdf#page=23), which already links activity zones, users and use periods to shade priorities, and [CanopyCast Pro](https://www.health.qld.gov.au/public-health/industry-environment/environment-land-water/healthy-places-healthy-people/canopycast-pro), which analyzes shade by date and time range. Commonshade does not claim those connections are new. Its narrower, unvalidated hypothesis is that an offline local-site tool can expose schedule-weighted, per-group direct-sun person-hours and priority tradeoffs without inferring thermal comfort or UV.

See [the experiment contract](docs/CONTRACT.md) and [creation journal](docs/JOURNAL.md) to resume development. License: MIT.
