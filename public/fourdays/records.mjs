export const EVENT = {
  id: 'armistice-effective',
  localDate: '1918-11-11',
  parisTime: '11:00',
  easternTime: '06:00',
  title: '停战生效',
  sourceUrl: 'https://guides.loc.gov/chronicling-america-wwi-armistice/introduction'
};

export const EDITIONS = [
  {
    id: 'war-over',
    date: '1918-11-07',
    paper: 'THE EVENING WORLD',
    chinesePaper: '《晚间世界报》',
    place: 'New York, New York',
    edition: 'Final Edition',
    headline: 'War Over',
    chineseHeadline: '战争结束',
    locator: 'Image 1 · columns 1–6',
    url: 'https://www.loc.gov/resource/sn83030193/1918-11-07/ed-1/?sp=1',
    note: '美国国会图书馆将它列为这次提前报道的精选版头之一。馆方历史导言明确说明：11 月 7 日的联合社消息有误。',
    kind: 'premature'
  },
  {
    id: 'report-confused',
    date: '1918-11-07',
    paper: 'THE HAYTI HERALD',
    chinesePaper: '《海地先驱报》',
    place: 'Hayti, Missouri',
    edition: 'Edition not stated in guide',
    headline: 'Report Confused',
    chineseHeadline: '消息混乱',
    locator: 'Image 1 · column 1',
    url: 'https://www.loc.gov/resource/sn89066651/1918-11-07/ed-1/?sp=1',
    note: '它与纽约版头同为 11 月 7 日，题名却不同。只比较题名，不把它推断成编辑部说明、社论立场或整座城的意见。',
    kind: 'same-day'
  },
  {
    id: 'on-to-berlin',
    date: '1918-11-08',
    paper: 'THE DEMOCRATIC BANNER',
    chinesePaper: '《民主旗帜报》',
    place: 'Mount Vernon, Ohio',
    edition: 'Edition not stated in guide',
    headline: 'On to Berlin!',
    chineseHeadline: '向柏林进发！',
    locator: 'Page 1 · Image 1 · columns 6–7',
    url: 'https://www.loc.gov/resource/sn88078751/1918-11-08/ed-1/?sp=1',
    note: '一张 11 月 8 日的版头。题名按原文保留；它不代表当日每一家报纸，更不能替代整页报道。',
    kind: 'next-day'
  },
  {
    id: 'peace',
    date: '1918-11-11',
    paper: 'THE OGDEN STANDARD',
    chinesePaper: '《奥格登标准报》',
    place: 'Ogden City, Utah',
    edition: 'Last Edition · 3:30 P.M.',
    headline: 'Peace!',
    chineseHeadline: '和平！',
    locator: 'Image 1 · columns 1–7',
    url: 'https://www.loc.gov/resource/sn85058396/1918-11-11/ed-1/?sp=1',
    note: '馆藏指南把它标为“最后版 · 下午 3:30”。原条目没有为这一钟点标明时区；展件不把它换算成与停战时刻的精确间隔。',
    kind: 'after-event'
  }
];

export const DAYS = [
  { date: '1918-11-07', label: '07', long: '十一月七日' },
  { date: '1918-11-08', label: '08', long: '十一月八日' },
  { date: '1918-11-09', label: '09', long: '十一月九日' },
  { date: '1918-11-10', label: '10', long: '十一月十日' },
  { date: '1918-11-11', label: '11', long: '十一月十一日' }
];

export const CURATOR_GUIDE = 'https://guides.loc.gov/chronicling-america-wwi-armistice/selected-articles';
export const RIGHTS_GUIDE = 'https://www.loc.gov/collections/chronicling-america/about-this-collection/rights-and-access/';
export const PAGE_API_GUIDE = 'https://www.loc.gov/apis/additional-apis/chronicling-america-api/';
