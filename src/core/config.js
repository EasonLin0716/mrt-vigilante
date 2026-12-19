// 所有可調參數集中於此（SPEC §2、§4、§5、§6、§7、§9）。
export const CONFIG = Object.freeze({
  // 時間表（SPEC §2）
  segmentDuration: 19.2,
  dwellDuration: 5,
  dwellPhases: Object.freeze({ openEnd: 0.3, alightEnd: 2.5, boardEnd: 4.5 }),

  // 擁擠（SPEC §4）：各站開出時的基準人數，索引 0 = R03 … 24 = R27
  baseOccupancy: Object.freeze([20, 26, 32, 34, 38, 40, 40, 30, 34, 30, 25, 20, 18, 22, 18, 16, 18, 14, 12, 9, 8, 6, 7, 6, 4]),
  perturb: 0.15,
  turnover: Object.freeze({ normal: 0.2, transfer: 0.35, hub: 0.6 }),
  rideMin: 2,
  rideMax: 10,
  capacity: 48,
  lightThresholds: Object.freeze([12, 24, 36]), // 黃、橘、紅的下限
  seatChance: 0.55,
  phoneChance: 0.35,

  // 違規者與干擾者（SPEC §5）
  violatorsPerType: Object.freeze([3, 4]),
  violatorsTotal: Object.freeze([12, 16]),
  decoysPerType: Object.freeze([2, 3]),
  maxConcurrent: 3,
  backpackBoardRange: Object.freeze([1, 7]),   // R04–R10 上車（站索引）
  backpackSegmentRange: Object.freeze([2, 8]), // 坐過 R05–R11 開出的區間
  startAfterStations: Object.freeze([1, 3]),   // 口香糖／短劇：上車後第 1–3 段之內開始
  startOffsetInSegment: Object.freeze([3, 15]),
  doorRide: Object.freeze([3, 4]),             // 他那側開門至少 2 次，至少得坐 3 站（SPEC §5、§9）
  doorMinBlocks: 2,                            // 他在車上期間「他那一側開門」的最少次數
  openerAlightRange: Object.freeze([2, 5]),    // 開局違規者（外放短劇）在 R05–R08 下車（SPEC §5）
  maxAttempts: 500,

  // 移動（SPEC §3）
  walkSpeed: 1.2,
  redSpeedFactor: 0.35,

  // 拍肩與巴掌（SPEC §6）
  tapDistance: 1.2,
  turnDelay: 0.5,
  slapWindow: 2,
  pointsCorrect: 100,
  pointsWrong: -150,
  pointsBonus: 50,
  bonusWindow: 2,
  maxWrongSlaps: 3,
  maxWhiteTaps: 7,

  // 結算（SPEC §7）
  titles: Object.freeze([
    Object.freeze({ min: 0.9, title: '紅線判官' }),
    Object.freeze({ min: 0.7, title: '捷運糾察隊長' }),
    Object.freeze({ min: 0.4, title: '熱心乘客' }),
    Object.freeze({ min: 0, title: '冷漠路人' }),
  ]),
});

export const VTYPES = Object.freeze(['backpack', 'drama', 'door', 'gum']);
