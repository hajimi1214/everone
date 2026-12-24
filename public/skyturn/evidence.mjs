import { circularDifference } from './circular.mjs';

export const SOURCES = {
  stars2025: {
    authors: 'Dreyer et al.', year: 2025,
    title: 'Bogong moths use a stellar compass for long-distance navigation at night',
    url: 'https://www.nature.com/articles/s41586-025-09135-3',
    archive: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC12286839/',
    doi: '10.1038/s41586-025-09135-3',
    license: 'https://creativecommons.org/licenses/by/4.0/',
    test: '单侧 Moore 修正 Rayleigh；图注明示的 Bonferroni 校正 P'
  },
  magnet2026: {
    authors: 'Chen et al.', year: 2026,
    title: 'Bogong moths navigate with a light-dependent geomagnetic inclination compass',
    url: 'https://www.nature.com/articles/s41586-026-11322-9',
    doi: '10.1038/s41586-026-11322-9',
    license: 'https://creativecommons.org/licenses/by/4.0/',
    test: '论文报告的 Moore 修正 Rayleigh 检验及组群 P；未由页面重算'
  }
};

export const SKY_LABELS = { natural: '自然朝向星图', rotated: '星图转 180°', scrambled: '打乱星空' };
export const FIELD_LABELS = { nulled: '近零磁场', natural: '自然地磁条件', reversed: '磁北水平转 180°' };
export const SPECTRUM_LABELS = { full: '实验全谱光', filtered: '滤去短波光' };
export const SEASON_LABELS = { spring: '南半球春季', autumn: '南半球秋季' };

export const PROTOCOLS = [{
  id: 'stars2025', label: '2025 · 星罗盘', seasons: ['spring', 'autumn'],
  skies: ['natural', 'rotated', 'scrambled'], fields: ['nulled', 'natural', 'reversed'], spectra: ['full'],
  note: '2018–2019 室内系留飞行，每个条件记录 5 分钟。图 3 汇总两年的春、秋实验；早期打乱像素，后期打乱星点，不能理解成完全相同的一张对照星图。近零磁场不是数学上的绝对零。'
}, {
  id: 'magnet2026', label: '2026 · 地磁与短波光', seasons: ['spring', 'autumn'],
  skies: ['natural', 'rotated', 'scrambled'], fields: ['nulled', 'natural', 'reversed'], spectra: ['full', 'filtered'],
  note: '室内随机星空，线圈重现当地自然场、磁北水平转 180°（倾角不变）或近零场：Fig. 2。UV–蓝光阻断且自然场的组在 Fig. 4a。与 2025 年的星罗盘实验不同，不把别组记录挪来补满矩阵。'
}];

const starRecord = (id, season, sky, figure, count, meanDegrees, statisticValue, pValue, pLabel, orientationSupported) => ({
  id, protocol: 'stars2025', season, sky, field: 'nulled', spectrum: 'full', figure,
  count, meanDegrees, statisticName: 'R*', statisticValue, pValue, pLabel, orientationSupported,
  conditionNote: '同一组条件的论文汇总；α 来自按个体朝向及其定向度加权的群体向量。页面未重算原始记录。'
});

export const OBSERVATIONS = [
  starRecord('stars-spring-natural', 'spring', 'natural', 'Fig. 3c', 70, 168, 2.014, 6.3e-5, '6.3 × 10⁻⁵', true),
  starRecord('stars-spring-rotated', 'spring', 'rotated', 'Fig. 3d', 68, 355, 2.085, 2.7e-5, '2.7 × 10⁻⁵', true),
  starRecord('stars-spring-scrambled', 'spring', 'scrambled', 'Fig. 3e', 58, null, 0.598, 0.35, '0.35', false),
  starRecord('stars-autumn-natural', 'autumn', 'natural', 'Fig. 3c', 54, 341, 2.512, 9.0e-9, '9.0 × 10⁻⁹', true),
  starRecord('stars-autumn-rotated', 'autumn', 'rotated', 'Fig. 3d', 56, 167, 1.716, 1.8e-3, '1.8 × 10⁻³', true),
  starRecord('stars-autumn-scrambled', 'autumn', 'scrambled', 'Fig. 3f', 49, null, 0.016, 0.91, '0.91', false)
];

const magnetRecord = (id, season, field, figure, spectrum, count, meanDegrees, statisticValue, pValue, pLabel, orientationSupported) => ({
  id, protocol: 'magnet2026', season, sky: 'scrambled', field, spectrum, figure,
  count, meanDegrees, statisticName: 'R*', statisticValue, pValue, pLabel, orientationSupported,
  conditionNote: '随机星空下的室内群组汇总。水平转磁北并不等于极性整体反转，也不等于只反转倾角。滤光组按正式论文记为去除 UV–蓝光；源表写 >480 nm，正文及图注写 >500 nm，精确截止标签仍有差异。'
});

OBSERVATIONS.push(
  magnetRecord('magnet-spring-natural', 'spring', 'natural', 'Fig. 2a', 'full', 122, 223, 2.234, 9.1e-6, '9.1 × 10⁻⁶', true),
  magnetRecord('magnet-autumn-natural', 'autumn', 'natural', 'Fig. 2a', 'full', 126, 17, 2.068, 7.4e-5, '7.4 × 10⁻⁵', true),
  magnetRecord('magnet-spring-reversed', 'spring', 'reversed', 'Fig. 2b', 'full', 128, 32, 2.949, 1.5e-10, '1.5 × 10⁻¹⁰', true),
  magnetRecord('magnet-autumn-reversed', 'autumn', 'reversed', 'Fig. 2b', 'full', 132, 222, 2.684, 1.3e-8, '1.3 × 10⁻⁸', true),
  magnetRecord('magnet-spring-nulled', 'spring', 'nulled', 'Fig. 2c', 'full', 122, null, 0.593, 0.353, '0.353', false),
  magnetRecord('magnet-autumn-nulled', 'autumn', 'nulled', 'Fig. 2c', 'full', 124, null, 0.023, 0.998, '0.998', false),
  magnetRecord('magnet-spring-filtered', 'spring', 'natural', 'Fig. 4a', 'filtered', 106, null, 0.258, 0.822, '0.822', false),
  magnetRecord('magnet-autumn-filtered', 'autumn', 'natural', 'Fig. 4a', 'filtered', 115, null, 0.206, 0.882, '0.882', false)
);

export const STAR_REPETITION = {
  source: 'magnet2026', figure: 'Fig. 4b–d', count: 56, season: 'spring', field: 'nulled', sky: 'natural',
  records: [
    { phase: 'A1', spectrum: 'full', meanDegrees: 188, statisticValue: 1.753, pValue: 5.2e-4, pLabel: '5.2 × 10⁻⁴' },
    { phase: 'B', spectrum: 'filtered', meanDegrees: 158, statisticValue: 1.862, pValue: 1.6e-4, pLabel: '1.6 × 10⁻⁴' },
    { phase: 'A2', spectrum: 'full', meanDegrees: 182, statisticValue: 1.733, pValue: 6.4e-4, pLabel: '6.4 × 10⁻⁴' }
  ],
  boundary: '同一批 56 只蛾按 A1→B→A2 重复测试；不是三份互不相干的全谱/滤光记录。三阶段方向分布的 Mardia–Watson–Wheeler 检验 W = 2.561, df = 4, P = 0.634；未检出差异不是等效性证明。滤光标签在正文与源表之间有 >500 nm / >480 nm 差异。'
};

export const FIELD_REVERSAL_SWEEP = {
  protocol: 'magnet2026', season: 'spring', sky: 'scrambled', spectrum: 'full', figure: 'Fig. 3',
  axis: '该图按各组实测飞行航向原样比较；箭头不再手动旋转 180°。磁场处理条件分别标出，不将参考向量移动误说成飞蛾转向。',
  records: [
    { field: 'natural', label: '当地自然磁场', meanDegrees: 208, statisticValue: 2.416, count: 77, pLabel: '1.1 × 10⁻⁷' },
    { field: 'polarity-reversed', label: '整体磁极反转', note: '水平与垂直分量一并翻转', meanDegrees: 213, statisticValue: 1.925, count: 78, pLabel: '5.4 × 10⁻⁵' },
    { field: 'inclination-reversed', label: '仅磁倾角反转', note: '只翻转垂直分量', meanDegrees: 27, statisticValue: 1.712, count: 76, pLabel: '5.4 × 10⁻⁴' }
  ]
};

export const OUTDOOR_EXPERIMENTS = [
  {
    id: 'outdoor-uv', label: 'Experiment 1 · UV-filter pair',
    design: '秋季户外自然地磁场与景观。每夜约 40 只分成两组，在两台相距 8 m 的透明场地并行测试；第二阶段交换场地，控制地景标志。图注的组统计不是两批互不相关动物的配对差检验。',
    conditions: [
      { id: 'outdoor-clear-uv', label: '透明场地 · λ > 310 nm', panel: 'Fig. 5a', n: 105, meanDegrees: 23, statisticValue: 1.841, pLabel: '7.7 × 10⁻⁴', orientationSupported: true },
      { id: 'outdoor-uv380', label: 'UV 阻断 · λ > 380 nm', panel: 'Fig. 5b', n: 91, meanDegrees: 24, statisticValue: 1.868, pLabel: '5.8 × 10⁻⁴', orientationSupported: true }
    ]
  },
  {
    id: 'outdoor-violet-blue', label: 'Experiment 2 · UV–blue-filter pair',
    design: '和 Experiment 1 是不同队列的过滤实验，地磁场与遮星盘不变。每夜约 40 只分两组并行测试两台场地，再于第二阶段交换场地。Experiment 1 与 Experiment 2 的透明场地组保持分开。',
    conditions: [
      { id: 'outdoor-clear-blue', label: '透明场地 · λ > 310 nm', panel: 'Fig. 5c', n: 122, meanDegrees: 19, statisticValue: 2.197, pLabel: '1.0 × 10⁻⁵', orientationSupported: true },
      { id: 'outdoor-blue500', label: 'UV–blue 阻断 · 论文写 λ > 500 nm', panel: 'Fig. 5d', n: 112, meanDegrees: null, figureAngleDegrees: 296, statisticValue: 0.119, pLabel: '0.959', orientationSupported: false }
    ]
  },
  {
    id: 'outdoor-intensity', label: 'Experiment 3 · neutral-density control',
    design: '独立的强度控制。整片中性密度材料约降低 8 倍照明，保留透明场地光谱；不是同一场地换 UV/蓝光滤镜所得的一对组统计。',
    conditions: [
      { id: 'outdoor-neutral-density', label: '透明场地 · λ > 310 nm · 约暗 8 倍', panel: 'Fig. 5e', n: 75, meanDegrees: 11, statisticValue: 1.559, pLabel: '0.013', orientationSupported: true }
    ]
  }
];

export const RF_EXPERIMENT = {
  protocol: 'magnet2026', figure: 'Fig. 6', season: 'autumn',
  setting: '秋季迁徙个体；室内全景场地；全谱随机星空；Helmholtz 线圈设 NMF-0° 或将磁北水平转 180°。Methods 设起始磁北为 0°；α 直接沿论文坐标，不由页面另加 180°。',
  stimulus: '信号源 2.5 Vpp（发生器电压，不是飞蛾处 RF 场强）；论文正文说约 150 kHz–60 MHz，Extended Data Table 3 测量频带为 110–60,000 kHz。平均场强约 41 nT；平均频谱密度约 2.9 pT/√Hz。RF OFF 为发生器待机：表中背景平均场强约 0.161 nT、密度约 0.017 pT/√Hz。',
  limit: '四项是各场条件下的群体报告；论文未给出个体配对/交叉实验，也未给 RF ON/OFF 的组间显著性检验，且 Fig. 6 没有磁场归零 + RF 组。RF 致扰符合自由基对机制的一项理论预测，但本实验没有分子/受体测量，不能单独识别 cryptochrome 或证成唯一机制。',
  comparisons: [
    {
      id: 'rf-nmf0-off', field: 'NMF-0° · 磁北 0°', radio: 'RF OFF · 待机背景', panel: 'Fig. 6a',
      count: 64, meanDegrees: 18, resultantStatistic: 1.729, pValue: 6.4e-4, pLabel: '6.4 × 10⁻⁴', orientationSupported: true
    },
    {
      id: 'rf-nmf0-on', field: 'NMF-0° · 磁北 0°', radio: 'RF ON · broadband', panel: 'Fig. 6b',
      count: 58, meanDegrees: null, plottedAngleDegrees: 116, resultantStatistic: 0.319, pValue: 0.743, pLabel: '0.743', orientationSupported: false
    },
    {
      id: 'rf-nmf180-off', field: 'NMF-180° · 磁北转 180°', radio: 'RF OFF · 待机背景', panel: 'Fig. 6c',
      count: 67, meanDegrees: 217, resultantStatistic: 2.249, pValue: 1.4e-6, pLabel: '1.4 × 10⁻⁶', orientationSupported: true
    },
    {
      id: 'rf-nmf180-on', field: 'NMF-180° · 磁北转 180°', radio: 'RF ON · broadband', panel: 'Fig. 6d',
      count: 52, meanDegrees: null, plottedAngleDegrees: 115, resultantStatistic: 0.273, pValue: 0.805, pLabel: '0.805', orientationSupported: false
    }
  ]
};

export function findObservation(selection) {
  return OBSERVATIONS.find(record => ['protocol', 'season', 'sky', 'field', 'spectrum'].every(key => record[key] === selection[key])) ?? null;
}

export function describeCondition(selection) {
  return [SOURCES[selection.protocol].year, SEASON_LABELS[selection.season], SKY_LABELS[selection.sky], FIELD_LABELS[selection.field], SPECTRUM_LABELS[selection.spectrum]].join(' · ');
}

export function compareEvidence(first, second) {
  if (!first || !second) return { kind: 'missing', degrees: null };
  if (!first.orientationSupported || !second.orientationSupported) return { kind: 'not-directed', degrees: null };
  const degrees = circularDifference(second.meanDegrees, first.meanDegrees);
  const sameContext = ['protocol', 'season', 'spectrum'].every(key => first[key] === second[key]);
  return { kind: sameContext ? 'same-context' : 'different-context', degrees };
}

export function evidenceSnapshot(selection, pinnedId = null) {
  return {
    kind: 'everone-skyturn', version: 1, selection: { ...selection },
    current: findObservation(selection), pinned: OBSERVATIONS.find(record => record.id === pinnedId) ?? null,
    sources: SOURCES,
    boundary: 'Paper-reported group summaries, transcribed and translated. No individual bearings, tracks, simulation, interpolation, or recomputed significance. Equal-length arrows show direction only; blanks mean not included in this edition, not globally unmeasured.'
  };
}
