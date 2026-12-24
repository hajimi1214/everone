export const recallNotice = {
  sourceCheckedAt: '2026-12-24',
  id: 'CPSC 25-052',
  recallNumber: '25052',
  recallDate: '2024-11-21',
  brand: 'Segway Ninebot',
  officialModel: 'P100S',
  manufactureYear: 2023,
  dateCodeThreshold: '2308',
  dateCodeDigits: { first: 6, last: 9 },
  serialLocation: '滑板车左侧',
  hazard: '前叉存在断裂风险，可能造成骑行者跌倒与受伤。',
  reportCount: 31,
  injuryCount: 6,
  remedy: 'CPSC 公告称应立即停止使用符合召回条件的滑板车，并联系 Segway 取得免费维修。',
  manufacturerWording: {
    model: 'P100 SU',
    dateRange: { start: '2023-02-19', end: '2023-03-19' },
    dateCode: '2308 or later'
  },
  sources: [
    { label: 'CPSC 官方召回记录（Recall 25052 JSON）', url: 'https://www.saferproducts.gov/RestWebServices/Recall?RecallNumber=25052&format=json' },
    { label: 'CPSC 召回 API 说明', url: 'https://www.cpsc.gov/Recalls/CPSC-Recalls-Application-Program-Interface-API-Information' },
    { label: 'Segway 厂商召回说明', url: 'https://www.segway.com/regulation/p100-recall-news.html' },
    { label: 'Segway 官方召回服务入口', url: 'https://service.segway.com/recall' }
  ]
};
