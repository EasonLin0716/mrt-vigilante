// 紅線 R03 → R28 站表（SPEC §2）。索引 0 = R03，25 = R28。
// transfer：轉乘路線；hub：大量換手站（台北車站）。doorSide 為北上開門側。
const S = (code, name, en, structure, doorSide, transfer = null, hub = false) =>
  Object.freeze({ code, name, en, structure, doorSide, transfer, hub });

export const STATIONS = Object.freeze([
  S('R03', '台北101/世貿', 'Taipei 101/World Trade Center', 'underground', null),
  S('R04', '信義安和', 'Xinyi Anhe', 'underground', 'L'),
  S('R05', '大安', 'Daan', 'underground', 'L', '文湖線'),
  S('R06', '大安森林公園', 'Daan Park', 'underground', 'L'),
  S('R07', '東門', 'Dongmen', 'underground', 'R', '中和新蘆線'),
  S('R08', '中正紀念堂', 'Chiang Kai-shek Memorial Hall', 'underground', 'L', '松山新店線'),
  S('R09', '台大醫院', 'NTU Hospital', 'underground', 'L'),
  S('R10', '台北車站', 'Taipei Main Station', 'underground', 'L', '板南線', true),
  S('R11', '中山', 'Zhongshan', 'underground', 'L', '松山新店線'),
  S('R12', '雙連', 'Shuanglian', 'underground', 'L'),
  S('R13', '民權西路', 'Minquan W. Rd.', 'underground', 'L', '中和新蘆線'),
  S('R14', '圓山', 'Yuanshan', 'elevated', 'L'),
  S('R15', '劍潭', 'Jiantan', 'elevated', 'L'),
  S('R16', '士林', 'Shilin', 'elevated', 'L'),
  S('R17', '芝山', 'Zhishan', 'elevated', 'L'),
  S('R18', '明德', 'Mingde', 'elevated', 'L'),
  S('R19', '石牌', 'Shipai', 'elevated', 'L'),
  S('R20', '唭哩岸', 'Qilian', 'elevated', 'L'),
  S('R21', '奇岩', 'Qiyan', 'elevated', 'L'),
  S('R22', '北投', 'Beitou', 'elevated', 'L', '新北投支線'),
  S('R23', '復興崗', 'Fuxinggang', 'ground', 'R'),
  S('R24', '忠義', 'Zhongyi', 'ground', 'R'),
  S('R25', '關渡', 'Guandu', 'ground', 'R'),
  S('R26', '竹圍', 'Zhuwei', 'ground', 'R'),
  S('R27', '紅樹林', 'Hongshulin', 'ground', 'R', '淡海輕軌'),
  S('R28', '淡水', 'Tamsui', 'elevated', null),
]);

export const LAST_STATION = STATIONS.length - 1; // 25

export function turnoverRate(index, cfg) {
  const st = STATIONS[index];
  if (st.hub) return cfg.turnover.hub;
  if (st.transfer) return cfg.turnover.transfer;
  return cfg.turnover.normal;
}
