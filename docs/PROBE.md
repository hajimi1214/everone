# 测路 / Probe

测路把一个小型无向线路里的端到端简单路径当作二值探测：路径包含至少一条故障边时回答 1，否则回答 0。它不是在收集真实观测，而是在有限假设集合中先问一个设计问题：哪些故障会给出同一串回答？最少选择哪些路径，才让本模型内的假设拥有不同签名？

## 模型与算法

- 图有 3–7 个点、1–12 条无向边；入口和出口不同。引擎枚举不重复节点的入口—出口简单路径，超过 64 条时拒绝，不静默抽样。
- 故障假设包括“无故障”和恰好 1 或最多 2 条边故障。每个假设都用所选路径是否包含故障边生成 0/1 签名。
- 签名相同的假设形成一个观测等价组。等价组不含推断概率；它只说明当前测量集合无法把这些假设分开。
- 最小设计逐层穷举路径子集，最多 5 条、最多 250,000 个候选组合，找到第一层能让所有假设签名互异后停止，并返回全部并列方案（界面最多显示前 100 个方案，最小层计数仍保留）。

默认交叉菱形有边 0—1、0—2、1—3、2—3、1—2，入口 0、出口 3。单故障假设共 6 个；直接两条交叉探路 0→1→2→3 与 0→2→1→3 就能把无故障和五条单边故障分开。选一条路径时，页面显示剩余的签名等价组；采用最小方案只改变当前选择，不改变线路。

## 先例与边界

端到端路径观测下的故障可识别性属于成熟的 Boolean network tomography / graph-constrained group testing 问题，不是本作发明。[Duffield 的 Binary Network Performance Tomography](https://nickduffield.net/download/papers/D06-binary.pdf) 讨论从相关端到端测量推断网络内部特性；[Ma et al. 的 monitor placement 论文](https://www.sciencedirect.com/science/article/pii/S0166531615000516) 明确指出始终共同出现在测试路径中的元素无法仅凭这些路径区分，并研究可控简单路径探测；[Graph-Constrained Group Testing](https://drops.dagstuhl.de/storage/00lipics/lipics-vol145/approx-random2019/LIPIcs.APPROX-RANDOM.2019.46/LIPIcs.APPROX-RANDOM.2019.46.pdf) 讨论图约束下的测试设计；[NetDiagnoser](https://users.caida.org/~amogh/papers/NetDiagnoser-CONEXT07.pdf) 代表面向真实网络不可达问题的诊断系统。

本作只做可完整回放的合成小图、无噪声二值回答和有限的 0/1/2 边假设。它不预测故障概率，不处理容量、重试、路由变化、观测噪声或实际维修；“完全区分”只对当前明确列出的有限假设成立，不是网络安全、可靠性或真实故障诊断结论。
