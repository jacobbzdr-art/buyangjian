// Used by both the style picker and the compressor. Only the selected model is fetched.
export const catalogue = [
  { id: 'pmk-long', name: '青果领长睡袍', short: '青果领长款' },
  { id: 'pmk-short', name: '青果领短睡袍', short: '青果领短款' },
  { id: 'hood-long', name: 'AW25 带帽长睡袍', short: 'AW25 带帽长款' },
  { id: 'f1505', name: 'F1505 系带睡袍' },
  { id: 'f1511', name: 'F1511 翻领拉链睡袍' },
  { id: 'f1535', name: 'F1535 兔耳连帽睡袍' },
  { id: 'f1524', name: 'F1524 熊耳连帽套装' },
  { id: 'f1526', name: 'F1526 半开襟套装' },
  { id: 'f1536', name: 'F1536 收口套装' },
  { id: 'f1537', name: 'F1537 圆领套装' },
  { id: 's1583', name: 'S1583 圆领套装' },
  {
    id: 's1615', name: 'S1615 熊耳三件套',
    // Style3D panel IDs for the camisole front, back, cups and shoulder straps.
    innerPanels: [4865, 4703, 5347, 8316, 4592, 30050]
  }
];
