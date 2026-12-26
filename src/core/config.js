// 所有可調參數集中於此（SPEC §2、§4、§5、§6、§7、§9）。
export const CONFIG = Object.freeze({
  // 時間表（SPEC §2）
  segmentDuration: 19.2,
  dwellDuration: 5,
  dwellPhases: Object.freeze({ openEnd: 0.3, alightEnd: 2.5, boardEnd: 4.5 }),
  // 這一局在哪一站結束（站索引）：預設 25 = R28 淡水（全程）；短程版 4 = R07 東門（SPEC §2）。
  // 只決定何時結算，排程仍照全程產生，所以同一種子兩種路線在東門之前完全一樣。
  endStation: 25,
  shortEndStation: 4,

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
  yieldSitMin: 8,                              // 讓座俠坐下後至少坐這麼久才下車（秒）
  yieldClearance: 0.4,                         // 讓座走位時兩人之間至少留這麼寬
  yieldTries: 80,                              // 讓座俠子亂數流最多試幾次（後半段放寬黃燈條件與起點）
  priorityZ: 9.7,                              // |z| > 9.7：兩端各左右一個（最靠車廂端）是優先席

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
  playerSpeed: 6,           // 玩家空車時的走速（m/s）；實際速度 = playerSpeed × game.moveSpeedFactor()（紅燈約 2.1 m/s）。view 的 controls 與模擬玩家共用
  redSpeedFactor: 0.35,

  // 喂與巴掌（SPEC §6，2026-12-20 取代拍肩）
  callOutDistance: 2.0,     // 喂（叫出選單）距離
  slapDistance: 1.2,        // 巴掌距離
  complyChance: 0.7,        // 喂對時乖乖配合的機率；其餘嗆「不爽打我啊」（由 rules.callOutRoll 依種子決定）
  tauntWindow: 3,           // 嗆聲窗口（遊戲時間）
  huhDuration: 1.6,         // 喂錯人時對方「蛤？」＋瞪人的時間（遊戲時間）
  pointsComply: 100,
  pointsTauntSlap: 150,
  pointsWrong: -150,
  pointsBonus: 50,          // 眼明手快：只加在乖乖配合
  bonusWindow: 2,
  maxWrongSlaps: 3,
  maxWrongCalls: 7,
  // 選單選項（固定順序＝數字鍵 1–5）；id 對應違規 vtype
  callOutOptions: Object.freeze([
    Object.freeze({ id: 'backpack', text: '請手提背包' }),
    Object.freeze({ id: 'drama', text: '請戴耳機' }),
    Object.freeze({ id: 'door', text: '請別擋在門口' }),
    Object.freeze({ id: 'gum', text: '請勿飲食' }),
    Object.freeze({ id: 'yield', text: '請別逼人讓座' }),
  ]),
  tauntLine: '不爽打我啊',
  huhLine: '蛤？',
  // 畫面（main.js）：選單開著時的子彈時間倍率與真實時間上限
  slowMo: 0.2,
  menuMaxReal: 4,
  relocateDelay: 1.3,       // 門神被抓到後（配合或挨完巴掌，約 1–1.5 s）才離開門口
  relocateSeatRange: 5,     // 路線 5 m 內有空的一般座位就去坐，否則找最近的走道站位

  // 結算（SPEC §7）
  titles: Object.freeze([
    Object.freeze({ min: 0.9, title: '紅線判官' }),
    Object.freeze({ min: 0.7, title: '捷運糾察隊長' }),
    Object.freeze({ min: 0.4, title: '熱心乘客' }),
    Object.freeze({ min: 0, title: '冷漠路人' }),
  ]),

  // 《捷運搗蛋鬼》模式（docs/PRANKSTER-SPEC.md）：createGame({ seed, mode: 'prank' })。糾察隊模式完全不讀這一段。
  prank: Object.freeze({
    // 轉身甩包（撞人）：玩家轉身 swingAngle，背後的背包掃過一段扇形；掃到的、還沒被撞過的乘客全部算撞到
    swingAngle: Math.PI / 2,  // 一次轉 90°（從按下時的朝向轉到 ±90°）
    swingDuration: 0.25,      // 轉身花多久（畫面 ease-out；核心用它算包掃到每個人的時刻）
    swingInner: 0.3,          // 扇形半徑：離玩家中心 0.3–0.8 m（背包貼在背上、甩出去的範圍）
    swingOuter: 0.8,
    swingHalfWidth: 0.18,     // 背包半寬：扇形起訖兩條邊各往外多算這麼寬（正後方偏一點點也撞得到）
    swingCooldown: 1.2,       // 兩次甩包最短間隔（從甩下去那一刻算；揮空也算）
    pointsBump: 100,
    chainWindow: 2,           // 上一次撞到人（得分的那種）後幾秒內再撞到另一位算連撞
    pointsChain: 50,
    bumpSayDuration: 2.2,     // 被撞的人泡泡顯示多久
    staggerDuration: 0.6,     // 踉蹌多久（look.stagger）
    bumpLines: Object.freeze(['欸！你背包啦！', '背包拿下來好不好！', '撞到人不會說對不起喔？']),
    // 卡門：開門上下車時站在門口（門檻區）擋路，每擋到一位穿過那扇門的乘客 +25（每站每人最多一次；不算連撞、不算進稱號）
    blockHalfZ: 0.65,         // 門口區：|z − 門中心| ≤ 0.65（門扇內側）
    blockMinX: 0.95,          // 而且 |x| ≥ 0.95、在開門那一側（門檻、兩片擋風玻璃之間，不是走道上）；車廂內牆 |x| = 1.45
    pointsBlock: 25,
    blockSayMax: 2,           // 每扇門每次開門最多 2 位被擋的人開口（與糾察隊的 doorSayMax 一樣）
    blockSayDuration: 2.4,
    blockSidestep: 0.35,      // 被擋的人在門檻附近往旁邊閃開（離玩家）的最大距離（只是姿勢，不動上下車時刻）
    // 吃鹹酥雞
    eatCooldown: 30,          // 從按下開始算；開局即可吃
    eatDuration: 1.5,         // 吃的動作（state.eating）
    pointsEat: 100,
    maxEats: 20,              // 整局最多 20 口（含被保全抓到的那幾口）
    // 保全
    guardRange: 7,            // 玩家與保全的地面直線距離 ≤ 7 m 內撞人或吃＝失誤（只看距離，不看方向）
    pointsFail: -150,
    maxFails: 3,              // 第 3 次失誤 → 結局 C「被請下車」
    whistleDuration: 1.8,     // 失誤後保全吹哨、指著玩家多久（look.whistle）
    guardVisits: Object.freeze([4, 5]),
    guardStay: Object.freeze([2, 3]),        // 每次待幾站
    guardGap: 2,                             // 下車後至少隔 2 站才有下一位（a 站下車 → 最早 a+2 站上車）
    guardFirstStation: 3,                    // 第一位最早在 R06（站索引 3）上車：開局約 70 s 沒有保全
    guardLastStation: 24,                    // 最晚在 R27 下車（R28 是終點，不開門）
    guardSpeed: 0.9,
    guardEndPause: 6,                        // 巡邏到車廂端點停幾秒
    guardPatrolZ: 10,                        // 巡邏端點 z = ±10（走道中線 x = 0）
    guardBoardAt: 2.75,                      // 到站後幾秒穿過車門（下車人流 0.4–2.4 s 之後、上車人流 2.9 s 之前）
    guardAlightAt: 0.5,                      // 到站後幾秒穿出車門（門 0.3 s 開完，他第一個下車）
    guardDoorWait: 4,                        // 到站前幾秒就站在要下車的那扇門邊等
    guardWaitX: 0.75,                        // 等下車時站的位置 |x|（門區內、走道帶邊）
    guardPlatformAside: 0.85,                // 上車前在月台上站在門旁邊（沿 z 偏移），不擋下車的人
    guardLines: Object.freeze({
      bump: Object.freeze(['嗶——！不要推擠！', '嗶——！背包撞到人了！']),
      eat: Object.freeze(['嗶——！車廂內禁止飲食！', '嗶——！鹹酥雞收起來！']),
      block: Object.freeze(['嗶——！不要擋在車門口！', '嗶——！門口讓開！']),
      out: Object.freeze(['嗶——！這位乘客，請下車！']),
    }),
    // 稱號：撞到人數 ÷ 上過車的乘客數（門檻由 tools/prank-sim.mjs 的模擬玩家定，見 docs/PRANKSTER-SPEC.md §2.5）
    titles: Object.freeze([
      Object.freeze({ min: 0.85, title: '紅線大魔王' }),
      Object.freeze({ min: 0.55, title: '背包戰神' }),
      Object.freeze({ min: 0.3, title: '白目乘客' }),
      Object.freeze({ min: 0, title: '乖寶寶' }),
    ]),
  }),
});

// 前四種由主亂數流安排（生成器的配額與干擾者迴圈只走這四種，讓既有種子不變）；讓座俠 yield 另外安排。
export const BASE_VTYPES = Object.freeze(['backpack', 'drama', 'door', 'gum']);
export const VTYPES = Object.freeze([...BASE_VTYPES, 'yield']);
