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
  violatorsTotal: Object.freeze([12, 16]),      // 前四種（BASE_VTYPES）合計；加上讓座俠後整局 14–19 位
  decoysPerType: Object.freeze([2, 3]),
  maxConcurrent: 3,
  backpackBoardRange: Object.freeze([1, 7]),   // R04–R10 上車（站索引）
  backpackSegmentRange: Object.freeze([2, 8]), // 坐過 R05–R11 開出的區間
  startAfterStations: Object.freeze([1, 3]),   // 吃鹹酥雞（內部 id 仍是 gum）／短劇：上車後第 1–3 段之內開始
  startOffsetInSegment: Object.freeze([3, 15]),
  doorRide: Object.freeze([3, 4]),             // 他那側開門至少 2 次，至少得坐 3 站（SPEC §5、§9）
  doorMinBlocks: 2,                            // 他在車上期間「他那一側開門」的最少次數
  openerAlightRange: Object.freeze([2, 5]),    // 開局違規者（外放短劇）在 R05–R08 下車（SPEC §5）
  maxAttempts: 500,

  // 讓座俠（SPEC §5）：主亂數流抽完、計畫定案後，用獨立的子亂數流另外安排，不影響前四種的排程
  yieldPerType: Object.freeze([2, 3]),
  yieldDecoys: Object.freeze([2, 3]),          // 干擾者：安靜站著或坐在優先席的長輩（合法）
  yieldStartAfter: Object.freeze([1, 3]),      // 上車後第 1–3 段之內開始碎念
  yieldStartOffset: Object.freeze([3, 12]),    // 該段起步後幾秒開始
  yieldNag: Object.freeze([18, 24]),           // 碎念多久後坐著的人被逼讓座（違規在讓座那一刻結束）
  yieldMinOccupancy: 12,                       // 碎念期間車上至少黃燈（12 人）
  yieldAsideLead: 0.6,                         // 讓座那一刻（swapAt）讓座俠先往旁邊挪一步，0.6 s 後坐著的人才起身
  yieldSitDelay: 1.2,                          // 坐著的人起身後，讓座俠隔多久才往座位走（先讓人出來）
  yieldClearance: 0.4,                         // 讓座走位時兩人之間至少留這麼寬
  yieldTries: 80,                              // 讓座俠子亂數流最多試幾次（後半段放寬黃燈條件與起點）
  priorityZ: 8,                                // |z| > 8 的兩端座位是優先席

  // 對話泡泡（SPEC §5）：核心決定誰、哪一句、何時；view 只負責畫
  sayEvery: 2.8,                               // 讓座俠每 2.8 s 換一句
  doorSayMax: 2,                               // 每次擋門最多 2 位卡住的下車乘客開口
  doorSayDuration: 2.6,
  // 門神回嗆（SPEC §5）：每句抱怨開口後 0.6–0.9 s（依 id／站／順位確定性地取）回一句「乾你屁事」，顯示 2 s
  retortDelay: Object.freeze([0.6, 0.9]),
  retortDuration: 2,
  sayLines: Object.freeze({
    door: Object.freeze([
      '不好意思，麻煩借我過一下，我出不去啦！',
      '欸！擋門是怎樣？我要下車啦！',
      '讓開好不好！門都要關了，你很閒喔？',
    ]),
    // 那扇門沒人下車時，月台上等著上車的人抱怨；再沒有就由車上離那扇門最近的乘客開口（SPEC §5）
    doorBoard: Object.freeze([
      '先生，你站門口我們是要怎麼上去？',
      '門口讓一下啦！後面的人都上不去了！',
    ]),
    doorNear: Object.freeze([
      '欸，站門口很擋路欸，往裡面走好不好？',
      '你就不能往裡面站一點嗎？大家都在等耶。',
    ]),
    retort: Object.freeze(['乾你屁事']),
    yield: Object.freeze([
      '少年欸！博愛座看不懂喔？給我站起來！',
      '我們那個年代喔，看到長輩早就站起來了！',
      '現在的年輕人喔，一點教養都沒有！',
      '好手好腳的坐什麼博愛座？不會見笑喔？',
      '我膝蓋開過刀你知不知道！讓我坐一下是會死喔？',
    ]),
  }),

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
  relocateDelay: 1.3,       // 門神被打對後，挨完巴掌（約 1–1.5 s）才離開門口
  relocateSeatRange: 5,     // 路線 5 m 內有空的一般座位就去坐，否則找最近的走道站位

  // 結算（SPEC §7）
  titles: Object.freeze([
    Object.freeze({ min: 0.9, title: '紅線判官' }),
    Object.freeze({ min: 0.7, title: '捷運糾察隊長' }),
    Object.freeze({ min: 0.4, title: '熱心乘客' }),
    Object.freeze({ min: 0, title: '冷漠路人' }),
  ]),
});

// 前四種由主亂數流安排（生成器的配額與干擾者迴圈只走這四種，讓既有種子不變）；讓座俠 yield 另外安排。
export const BASE_VTYPES = Object.freeze(['backpack', 'drama', 'door', 'gum']);
export const VTYPES = Object.freeze([...BASE_VTYPES, 'yield']);
