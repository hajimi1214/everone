# 异照 / Two Lights

这是一个离线、纯数学的异谱同色实验：在 CIE 1931 2° 标准观察者下，从 380–780 nm 每 5 nm 的 81 个原始格点构造两条反射率谱。解析器完整读取三份 CSV，检查每个数据字段为有限数、波长严格递增且无重复，并只抽取已有格点，不插值。积分采用端点 2.5、内部点 5 的梯形权重；D65、A 和数学等能 E（每个格点的光源值为 1）分别归一，使理想漫反射白的 Y=1。E 是模型构造，不是测得的第三种光。

`parseSpectralSources(texts)` 返回 `{ wavelengths, weights, matrices: { d65, a, e } }`。`solveSpectra(model, options)` 将两条谱写成 `rA=0.5+0.5d`、`rB=0.5-0.5d`，用 `maximizeContrast` 最大化 A 光源下的 Y 差；D65 的三个 XYZ 等式始终加入，`matchEqualEnergy:true` 时再加入 E 的三个等式。反射率限制在 0.05–0.95，相邻 5 nm 点的反射率变化由 UI 选项限制为 0.025、0.05、0.1 或 0.2。`evaluatePair` 在 D65 与 A 的线性混合光源下重新积分 XYZ，再按 CSS Color 4 的 XYZ-D65→sRGB 矩阵显示；线性通道先单独记录并判断越界，再裁剪和 gamma 编码。

这个有限格点问题是带线性等式、上下界和相邻差分界的离散有限凸优化。返回的数值对偶差距只描述当前 81 点、双精度模型；A 光源下亮度 Y 差最大，不等于 ΔE 最大，也不等于视觉差异最大。D65 下同 XYZ 匹配不保证真实油墨、显示器、相机或人的复现；两条谱是计算反射谱，不是实测材料反射率。页面不做色适应，sRGB 超色域会 clipping；有限格点积分也不是连续光谱积分。

三份原始数据和逐项元数据保存在 [`public/twolights/data`](../public/twolights/data)，均来自 CIE 官方发布，并按 CC BY-SA 4.0 署名 CIE：

- CIE 1931 2° 色匹配函数，DOI [`10.25039/CIE.DS.xvudnb9b`](https://doi.org/10.25039/CIE.DS.xvudnb9b)。
- CIE 标准光源 D65，DOI [`10.25039/CIE.DS.hjfjmt59`](https://doi.org/10.25039/CIE.DS.hjfjmt59)。
- CIE 标准光源 A（1 nm），DOI [`10.25039/CIE.DS.8jsxjrsn`](https://doi.org/10.25039/CIE.DS.8jsxjrsn)。

程序代码使用本项目 MIT 许可；抽取后的矩阵和计算反射谱属于数据派生物，沿用 CC BY-SA 4.0。W3C [CSS Color 4 sRGB color space](https://www.w3.org/TR/css-color-4/#the-srgb-color-space) 是显示变换的规范参照。Colour 等近邻工具代表成熟的色度学实现；本页不把这一有限实验声明为新算法。

页面把 16×16 网格导出为 schema v2 `public/twolights/passport.mjs` 生成的自足 JSON：包括三组 3×81 归一化矩阵、波长、积分权重、谱解、图案、边界以及 CIE 来源、DOI 和许可声明。接收者不必再取原 CSV 才能复算两端数值。独立 SVG 分别重算 D65 与 A 两端的 256 格图案，在 1200×1160 画布上给出两条反射谱曲线、结果和许可来源；裁切后的 sRGB 图仍只是屏幕预览。

网格以单一 Tab 停靠点支持方向键/Home/End 导航、Enter/空格切换及按下拖动时连续跨格补笔；一次笔画固定为填充或擦除，避免路径中混合状态。下载只对应当前已求解谱对；修改约束后会禁用导出，直到重新求解完成。匹配残差直接以科学计数法显示，避免把浮点误差伪装成零。
