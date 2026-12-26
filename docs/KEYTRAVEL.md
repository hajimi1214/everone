# 行程账 / Load Path

[打开作品](https://hajimi1214.github.io/everone/keytravel/index.html)

终点低于一个力阈值，不能说明到达它之前的整条路径都低于该阈值。行程账把这个区别落实到一条有署名、可追溯的键轴测量上，而不是再画一条没有出处的示意曲线。

## 亲手核对

- 同时调整终点 `d`（0–4.085 mm）与阈值 `C`（0–130 gf），对照终点、已记录前缀峰值和首次超阈的相邻原记录。只有严格 `> C` 才算超阈。
- 完整曲线始终保留全部 818 点；终点之后的部分不参与前缀判定。展开点表可逐行看到原十进制文本和 F/G 单元格。
- 非测点终点明确标为线性估计。界面分别报告实测前缀与假设折线前缀；插值终点不会被加进实测点表。
- 功采用相邻测点线性连接下的梯形积分；末段可以是部分区间。`1 gf·mm = 0.00980665 mJ`。
- 显式导出 JSON，包括选择、见证、端点括点、积分方法、署名、许可和限制。输入无效时保留上次有效读数并暂停导出。

默认 `d = 2 mm, C = 50 gf`：终点 F403/G403 是 **33.22 gf**；先前 F124/G124 在 **0.605 mm** 达到 **56.23 gf**。首个超阈记录是 F79/G79 的 **0.38 mm / 50.09 gf**，前一个记录是 F78/G78 的 **0.375 mm / 49.75 gf**。401 个前缀测点的 400 个梯形面积为 **86.984 gf·mm ≈ 0.8530216436 mJ**。括点不是精确的越线位置。

## 数据与许可

测量作者 **bluepylons**，项目 **Open-Switch-Curve-Meter**，固定提交 `279e3dd3a6f428a273b00b3203e36f3ed965cac9` 的 [Zealios-V2-65g-remeasured.ods](https://github.com/bluepylons/Open-Switch-Curve-Meter/blob/279e3dd3a6f428a273b00b3203e36f3ed965cac9/Force%20curve%20measurements/Zealios-V2-65g-remeasured.ods)。只使用 `Sheet1!F3:G820` 的完整 Corrected Downstroke 列。数据依据源 README 的明确声明按 **[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)** 提供，不能混用源硬件/软件的 CERN 许可。完整实际署名同时见页面、数据文件与每次 JSON 导出；EVERONE 的派生分析不暗示源作者认可。

`public/keytravel/data.json` 是研究切片的逐字节副本，SHA-256 为 `755bf1d28fe1b12699fa4d53fa246353520fc09a9a6f7138d481b284346dec69`。浏览器支持 Web Crypto 时先验哈希，再校验全部行；不在运行时连接 GitHub。原 ODS 不随页面分发。来源、单位、负值所在的其他列及数据提取重放见 [research/keytravel/SOURCE.md](../research/keytravel/SOURCE.md)。

## 计算边界

这是一个轴体的一条已发布、位移控制的仪器路径，不是人体按达性、舒适度、疲劳、安全性、触发行为、快速敲击动力学或同型号总体的推断。65g 型号名不是本切片的峰值。没有时戳，不生成采样率、按压速度或动画时间轴。固定版本的提交日期也不是已确认的采集日期。

起点 0 mm / 0.28 gf 原样保留，不归零、不平滑、不裁剪、不混入回弹。末端 4.085 mm 不另称为测得触底位置。分段线性是分析假设，显示精度不等于测量精度；JS 积分结果为普通数值输出，不冒充有理数精确运行时。测点均未超阈不证明未采样位置没有峰值。

原项目已经提供采集硬件、曲线图和面积思想；行程账不主张发明力曲线、前缀最大值或梯形积分。独立贡献是把路径选择、源行见证、插值区别和带来源读数交接组合成无需安装的本地仪器；尚无使用者试验，也不宣称胜过既有专业分析软件。

## 文件与重放

界面与计算分离：`public/keytravel/app.mjs` 使用 `engine.mjs` 的 `validateDataset(raw)`、`analyzePath(raw, {distanceMm, capGf})` 与 `createPathReport(raw, options)`。原生 ES modules，无外部依赖、账号、分析服务、上传或自动持久化。

```powershell
npm start
node --test tests/keytravel.test.mjs
python -B research/keytravel/derive.py
python -B -m unittest discover -s research/keytravel -p 'test_*.py'
```

服务器启动后打开 `/keytravel/index.html`。研究重放只读固定网络源到内存并验哈希；页面自身只读取同源文件。
