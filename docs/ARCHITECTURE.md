# 架構與介面約定

規格見 [SPEC.md](../SPEC.md)。本檔約定模組邊界，讓核心邏輯與畫面可以分開實作。

## 目錄

```
index.html            遊戲入口（經 http server 開啟，file:// 不行）
style.css
vendor/               babylon-8.0.0.js 與授權檔（自 bay-city-roads 複製），全域 BABYLON，以參數 B 傳入各 view 模組
package.json          { "type": "module", "private": true }，只為了讓 node --test 以 ESM 載入 .js
src/core/             純邏輯，不 import Babylon、不碰 DOM、不讀牆上時間；全部可用種子重現
src/view/             Babylon 場景、人偶、操作、HUD、DOM 疊層、音訊
src/main.js           組裝：建立 game、建立 view、每幀 game.step(dt)；封面與兩個模式的切換
tests/*.test.mjs      node --test tests/*.test.mjs
tools/prank-sim.mjs   《捷運搗蛋鬼》的模擬玩家（定稱號門檻用）
audio/drama/          say 產生的短劇台詞（mp3 或 m4a 以外瀏覽器可播格式，建議 wav→mp3 若無 ffmpeg 則用 wav）
audio/announce/       四語廣播（之後才有），命名見 SPEC §8
```

## 座標（車廂本地座標，公尺，Babylon 左手系、y 向上）

- 行進方向（往淡水）= **+z**。車廂 z ∈ [-11, 11]，前端連通道在 z = +11（觀察板在其上方），後端 z = -11。
- 寬 x ∈ [-1.45, 1.45]。行進方向左側 = **x = -1.45**，右側 = +1.45。
- 地板 y = 0，天花板 y = 2.2。玩家視線 1.6 m（沒有蹲低）。
- 每側 4 門，門中心 z = -7.5、-2.5、2.5、7.5，門寬 1.3 m。門編號 `L0..L3`、`R0..R3`（由後往前）。
- 長條座椅沿兩側牆、位於門與門之間；走道中央。
- 障礙尺寸集中在 `src/core/layout.js`（`BENCH_RUNS`、`BENCH_DEPTH`、`POLE_IN`），`src/view/car.js` 也從那裡取：長椅深 0.45 m（前緣 |x| = 1.0），靠門椅端的擋風玻璃與黃色立柱、中段長椅的不鏽鋼立柱都在 |x| = 0.96。
- **乘客走位**（`layout.route()`）：車內只在三種凸區域裡直線走——走道帶 |x| ≤ 0.7、門區 |z − 門中心| ≤ 0.6（兩片擋風玻璃之間，牆到牆）、自己座位正前方的入座小走道（同 z）。路線 = 起點 →（在走道帶外時）同 z 退到走道帶邊 →（z 相距 > 1.6 m 時）往中線 |x| = 0.3 靠 → 終點那側走道帶邊 → 終點；同一門區內直接走。上車 = 月台 → 門檻 → route → 站位，下車反過來；最後一段橫移進座位時面向走道（背對座位退進去）。`tests/motion.test.mjs` 逐步取樣與逐段解析檢查都不穿過長椅禁區。
- **一人兩個站位（讓座換位）**：有 `p.swap = { at, to, hero }` 的乘客在 `at` 之後改用 `to` 站位：被逼讓座的人從優先席走到走道站位，讓座俠從優先席前的走道站位（`spot`）走進那個座位（`swap.to`）。`motion.swapPath(p)` = `route(SPOTS[p.spot], SPOTS[p.swap.to])`，下車路線 `alightPath(p, spotId)` 從換位後的站位出發。讓座俠走進座位那一段是在別人（被他逼起來的人）的入座小走道裡，測試的「自己座位的入座小走道」因此同時接受 `spot` 與 `swap.to`；另有測試檢查站定的人兩兩相距 ≥ 0.3 m。

## 核心 API（src/core/game.js）

```js
const game = createGame({ seed, config })   // config 可省略，預設取 src/core/config.js
game.step(dt)            // 推進模擬秒數；暫停時 view 不呼叫；子彈時間由 view 把 dt 乘上倍率（core 不知道慢動作）
game.state               // 唯讀快照，見下
game.passengers          // 陣列，見下；只含目前在車上或正在上下車者
game.setPlayer({ x, z })
game.moveSpeedFactor()   // 0..1，依車上人數（紅燈約 0.35）
game.callOut(id, option, distance) // 喂（SPEC §6）→ { ok, reason, result:'comply'|'defy'|'wrong', correct, points, bonus }
game.slap(id, distance)  // 巴掌：1.2 m 內誰都能打 → { ok, reason, correct, points, bonus }
game.drainEvents()       // → 事件陣列，取出後清空
game.results()           // 結算資料：五類 caught/missed/denominator、callOuts、complied、tauntSlaps、bonuses、wrongCalls、wrongSlaps、score、ratio、title、ending
```

`game.state`：`time, phase ('run'|'dwell'|'ended'), segmentIndex, stationIndex, nextStation, doorSide ('L'|'R'|null), dwellT, occupancy, light ('g'|'y'|'o'|'r'), score, wrongSlaps, wrongCalls, callOuts, complied, tauntSlaps, bonuses, caught{backpack,drama,door,gum,yield}, taunting (id[]), taunt ({ id, left } 最近開的嗆聲窗口 | null), ending (null|'normal'|'A'|'B')`

乘客物件：`id, kind ('normal'|'violator'|'decoy'), vtype ('backpack'|'drama'|'door'|'gum'|'yield'|null), pos{x,z}, heading, seated, look{bag:'back'|'front'|'hand'|null, phone:'loud'|'buds'|'quiet'|null, snack:'eat'|'carry'|null, talking, gesturing, blockingDoor, crossArms, steppedOut, dots, elder, nagging, nagged, say, taunt, huh}, turned, slapped, corrected, boardIndex, alightIndex, door`

- `turned`：正在嗆聲或正在「蛤？」（轉過來面向玩家）。`look.taunt` = 嗆聲窗口內（view 擺挑釁姿勢），`look.huh` = 被喂錯人後的「蛤？」＋瞪人（`config.huhDuration` 1.6 s）。`look.say` 另有 `set: 'taunt'`（「不爽打我啊」，窗口內一直顯示，蓋過其他台詞）與 `'huh'`（「蛤？」）。
- `slapped`：挨過巴掌（不論打對打錯；view 用它的變化放挨打動畫，main 也會對每次 slap 事件呼叫 `people.hit(id)`）。乖乖配合的人 `corrected` 但不 `slapped`。

`vtype 'gum'` 是**吃鹹酥雞**（2026-12-20 取代嚼口香糖；內部 id 沿用 `gum`，因為 `p.vtype` 在既有種子指紋裡，改名會讓指紋測試失去意義）。所有給玩家看的文字都是「吃鹹酥雞／鹹酥雞」。

`config.js` 的 `VTYPES` 是五種（結算、觀察板、UI 都用它）；`BASE_VTYPES` 是前四種，只給生成器的主亂數流用（見下）。

事件 `type`：`depart, arrive, doorOpen, doorClose, alightEnd, violationStart, seatSwap, callOut（附 option、result）, comply（附 points、bonus）, taunt（附 until）, tauntEnd（reason 'expired'|'stopped'）, wrongCall（附 count）, slapOk, slapWrong, corrected, ending`，皆附 `time` 與相關 `id`。`seatSwap` 是被碎念的人讓座的那一刻（`id` = 讓座俠、`victim` = 讓座的人），讓座俠在那之前被抓到就不發出。

### 核心實作補充（擴充欄位與行為細節）

- **game 另外提供**：`game.plan`（整局乘客計畫，含尚未上車與已下車者，除錯與測試用）、`game.config`、`game.contextAt(t)`（時間 t 的判定情境）。
- **state 另加**：`station`（目前站的站表物件）、`nextDoorSide`（下一站開門側，給跑馬燈箭頭）、`segT`（本段行駛已過秒數）。`doorSide` 只在停靠中有值，行駛中為 null。
- **喂與巴掌**（2026-12-20 取代拍肩，SPEC §6）：
  - `callOut(id, option, distance)`：`option` 是 `config.callOutOptions` 的 id（＝vtype：`backpack|drama|door|gum|yield`，固定順序＝數字鍵 1–5）。失敗 `reason`：`'ended' | 'far'`（> `callOutDistance` 2.0）`| 'none'`（不在 `game.passengers`）`| 'taunting'`（他正在嗆聲）`| 'option'`，都不計任何次數。判定用 `rules.judgeCallOut`：`p.vtype === option && isViolating(p, ctx)` 才算喂對，否則喂錯人（`wrongCalls++`、`p.huh`，第 `maxWrongCalls` 7 次 → 結局 B）。喂對時 `rules.callOutRoll(seed, p.id, p.attempts++)` 決定：配合（+100、成立 2 s 內 +50，`corrected`）或嗆聲（`p.taunt = { from, until: from + tauntWindow 3 s, attempt }`）。`callOutRoll` 用自己的亂數流 `createRng(seed, 'callout-<id>-<attempt>')`，不碰生成器，所以整份排程指紋不變（`tests/callout.test.mjs`）。測試可用 `config.complyChance` 0／1 強制嗆聲／配合。
  - 嗆聲窗口可以同時開好幾個（`state.taunting`）。窗口在 `step()` 的事件迴圈裡和排程事件一起依時間處理：到期發 `tauntEnd {reason:'expired'}`；每個排程事件之後與每次 step 結尾檢查，違規已經結束（門關上而沒被抱怨過、人數掉回黃燈、讓座、下車）就提早結束 `reason:'stopped'`。所以抓到一定發生在違規成立期間，`swapActive`／門神移位的前提不變。
  - `slap(id, distance)`：`id` 為 null／不在車上 → `ok:false, reason:'none'`；distance > `slapDistance` 1.2 → `'far'`；兩者都不計分。其他一律有效：嗆聲窗口內而且 `isViolating` 仍成立 → 打對 +150（`tauntSlaps++`、`corrected`）；否則打錯 −150（第 3 次 → 結局 A）。打錯一個正在嗆聲但違規已結束的人，也順便關掉他的窗口。
  - 抓到（配合或打對）共用 `catchP(p)`：`corrected`、`correctedAt`、`caught[vtype]++`、門神 `planRelocation`、發 `corrected` 事件。`game.passengers` 也包含月台上正要上車、剛穿過車門要下車的人；他們不在車上，喂了算喂錯人、打了算打錯。
- **子彈時間（view）**：`main.js` 在選單開著時把模擬 dt 乘上 `config.slowMo`（0.2，進出各約 0.12 s 緩動），`game.step`、`car.update`、`people.sync` 都吃縮放後的 dt，所以嗆聲窗口、改正動畫、列車都一起變慢；選單的 4 s 上限（`config.menuMaxReal`）、打錯時的罵人泡泡與浮字用真實時間。
- **乘客另加**：`walking`、`spot`（站位編號，見 `layout.js` 的 `SPOTS`）、`zone`（最近的門 0–3）、`enterTime/exitTime`（穿過車門的時刻；開局乘客 enterTime=0，坐到淡水者 exitTime=600）、`enterDoor/exitDoor`（如 `'L1'`）、`violationStart`（短劇／吃鹹酥雞違規者）、`behaviorStart`（短劇／吃鹹酥雞干擾者開始戴耳機看片或講電話）、`intervals`（無人被抓時間線下的違規成立區間）、`stepOuts`（擋門角色每次退出車門的時刻）、`correctedAt`。`door` 是擋門違規者或擋門干擾者守的門 id，其他人為 null。一般乘客有些會 `look.phone = 'quiet'`。
- **人流假設**：開局在車上的人視為在 R03 之前上車，R04 就能下車；乘客坐 2–10 站，坐到淡水者亦不超過 10 站；R27 上車者只坐 1 站。下車的人從開門側、自己 zone 那扇門出去，穿門時刻均勻排在開門後 0.4–2.4 s；上車穿門時刻排在 2.9–4.4 s。下車者會提前起身，抵達車門時剛好在穿門時刻（走得遠的人會在進站減速時就起身）。走位經 `route()` 繞開座椅後路線較長：穿門時刻不變，下車者最早在進站前約 3.1 s 起身（原約 2.7 s），上車者最晚在進站後約 8.1 s 就位（原約 7.6 s，即關門後 3.1 s）；違規者一律先就位才開始違規。
- **擋門違規者坐 3–4 站**：坐 2 站中途只停 1 次，無法滿足「他那一側至少開門 2 次」（`config.doorMinBlocks`），因此取 3–4（`config.doorRide`，SPEC 已同步）。
- **擋門違規成立**：他在車上期間（不含上車站與下車站）他那一側開門，開門後 0.3 s 到關門（`dwellDuration` 5 s）都成立，不看有沒有人上下車；成立區間 `[D+0.3, D+5)`。他站在 `layout.js` 的 `doorMid` 站位（門口中線 x=±1.1、z=門中心），干擾者站一般的 `door` 站位（門中心 ±0.55）。他守門期間經過那扇門的上下車乘客帶 `exitLane`/`enterLane`（z 偏移 ±0.4，交替），從他兩側擠過。
- **門神被抱怨後一直可打**（2026-12-20）：`rules.isViolating` 的 door 分支＝`isDoorBlocking`（上面那段守門區間）或 `isDoorGrudge`（`t >= p.grudgeFrom`，第一句抱怨開口那一刻，到下車為止；corrected／在車上照常判斷）。`p.intervals` 與 `violationIntervals` **不變**（仍只有守門區間）：它在拒絕取樣迴圈的 `fits()`／`validatePlan(base)` 與既有種子指紋裡，加進去會讓舊種子改排。所以「同時違規 ≤ 3」只算守門區間，被抱怨後門關著的可打期間不算。`violationSince`：正在守門時是該次開門 +0.3 s（每次守門重新起算）；門關著只因被抱怨而可打時取 `p.grudgeSince`（第一句抱怨那次開門 +0.3 s），門關著一定超過 2 s、不加分。`look.blockingDoor`／`look.dots` 只在守門時為真（view 的站姿與「……」），`look.crossArms` 在整個可打期間為真（view 抱胸，所以門關著也看得出他還能打）。
- **門神被抓到後離開門口**：`catchP()`（配合或嗆聲後打對）抓到門神時呼叫 `generator.planRelocation(plan, p, at = 打對 + relocateDelay 1.3 s, cfg, taken)` → `p.relocate = { at, to, arrive }` 或 null。純函數、不用亂數：依 `route()` 路線長挑最近的，優先 `relocateSeatRange`（5 m）內的一般座位（不坐優先席），否則最近的走道站位。「空著」＝從 `at` 到他 `exitTime` 沒有任何人占用：保守地把每位乘客的 `spot` 與 `swap.to` 視為從 `listFrom`（上車者出現在月台上）占到 `exitTime`，再加上這局已經移走的門神（`taken`）。走到位後至少要留 1 s 才起身下車（從新位置出發的下車路線較長，`leavesAt`）；來不及（例如在他下車那站被打）回傳 null，留在原地、照舊每次開門退到門外。`passengerPose`：`t >= relocate.at` 沿 `route(doorMid, to)` 走過去（進座位的最後一段背對座位退進去），之後待在 `to`（座位就 `seated`）；下車路線從 `relocate.to` 出發。有 `relocate` 的人 `stepOutActive` 為 false。
- **開局違規者**（`p.opener`）：生成器先從開局在車上、站著、在 R05–R08（`config.openerAlightRange`）下車的人中挑一位，搬到 `opener` 站位（x=0、z=-7.6，面向 -z；玩家起點 `PLAYER_START` z=-9.6 前方 2 m），指派為短劇違規者、`violationStart = 0`。他算進短劇配額與同時違規上限，不套用「上車後第 1–3 段開始」。
- **吃鹹酥雞／短劇的起點**：在上車後第 1、2 或 3 段行駛中（且早於下車），該段起步後 3–15 s 隨機一刻。
- **讓座俠**（`vtype 'yield'`，SPEC §5）：生成器的拒絕取樣迴圈只排前四種（`assignRoles` 的配額與干擾者迴圈走 `BASE_VTYPES`，迴圈裡只用 `validatePlan(plan, cfg, { base: true })`）。計畫定案後 `assignYield` 用子亂數流 `createRng(seed, 'yield-<n>')`（n = 0…`yieldTries`−1，後半放寬條件）把幾位一般乘客改成讓座俠：只改他們的站位與角色，不動任何人的上下車時刻、區（zone）與門，所以人流、擁擠曲線、前四種違規者與干擾者都和加入前一樣；`tests/yield.test.mjs` 以 1,000 個種子的指紋逐種子比對。這一步正常不會拒絕整份計畫（50,000 個種子實測都排得出來；萬一排不出來才退回下一次嘗試，只有那種種子的前四種會換），`plan.yieldTry` 記錄用了第幾條子亂數流。
  - 讓座俠欄位：`violationStart`（開始碎念）、`swapAt`（對方讓座、違規結束）、`yieldVictim`（被碎念的人 id）、`swap`（他走進座位：`at = swapAt + yieldSitDelay`、`to` = 那個優先席）、`lineBase`、`elder: true`、`intervals = [[violationStart, swapAt]]`。被碎念的人：`kind 'normal'`、`yieldBy`、`swap`（`at = swapAt`、`to` = 走道站位）。長輩干擾者：`kind 'decoy'`、`vtype 'yield'`、`elder: true`。
  - `passengerPose(p, t, stepOutActive, cfg, swapActive)`：`swapActive(p)` 由 game 給（`!讓座俠.corrected`），讓座俠被抓到就不換位；測試與生成器用預設的「無人被抓」時間線（一律換）。
- **對話泡泡（`look.say`）**：`{ set: 'yield'|'door'|'doorBoard'|'doorNear'|'retort'|'taunt'|'huh', line, text, t0, to? }` 或 null，台詞文字在 `config.sayLines[set]`。讓座俠在違規期間泡泡一直顯示、每 `sayEvery` 秒換一句（`(lineBase + k) % 5`，view 換字時輕彈一下）；擋門抱怨在生成器 `assignDoorSpeech` 預先排好（`p.doorSay = { blocker, station, set, line, t0, t1 }`，不用亂數、在計畫定案後才排；說話的人 `listUntil` 延到 `t1`，擠出門後站在月台上把話說完）：`door` 下車的人（原規則不變）；那次開門那扇門沒人下車時 `doorBoard` 月台上排最前面的上車者（D+2.6 s 起）；整趟都沒人抱怨時 `doorNear` 他守門時（從第一次起）車上離門最近、已就位的一般乘客（沒有才找干擾者）。三輪依序排完，後面的不會蓋掉前面的。門神身上記 `complaints`（各句 t0）、`grudgeFrom`、`grudgeSince`、`retorts = [{ t0, t1, to }]`（每句抱怨後 `retortDelay` 0.6–0.9 s、`retortDuration` 2 s；`to` = 抱怨的人）。game 只在擋門違規者沒被抓到時顯示抱怨與回嗆；回嗆的 `say.to` 是抱怨的人當下位置（view 轉頭瞪他、下巴一頂），CSS `.lbl.say.retort` 黑底白字紅框。有台詞時 `look.talking = true`（嘴巴動）。`look.nagging` = 讓座俠正在違規（view 擺彎腰指人的姿勢），`look.nagged` = 正被碎念的人（低頭滑手機），`look.elder` = 長輩外觀。view 的泡泡沿用打錯時罵人對話框的 DOM 標籤層：`main.js` 的 `syncLabels` 先投影、只留畫面內 9 m 內的說話者再取最近 4 個，投影到頭上 0.3 m；互相疊到時先往說話者那側橫移並畫一條引線指回他頭上，放不下才往上推；每句泡泡尺寸只量一次並快取（resize 時清掉），每幀只寫 transform；非遊戲中（暫停、標題、結算、結局）整層標籤隱藏，`screens.bubble(key, html, cls)` 畫（每句台詞斷成兩行的 HTML 只算一次並快取，元素依說話的人重用，不建貼圖）。
- **擋門干擾者**每次自己那側開門都在 0.3–0.8 s 後退到門外，等上下車結束才走回，剛好在上車結束（4.5 s）回到原位、關門前進車；擋門違規者被抓到後通常會離開門口（見上）；來不及離開的（`relocate` 為 null），之後的開門也改成這樣（他從門中線退出後再往旁邊讓 0.9 m，不擋上車的人）。
- **吃鹹酥雞的外觀（`look.snack`）**：違規者開吃前、干擾者整趟、違規者被抓到後都是 `'carry'`（封好的紙袋拎在左手，坐著放腿上）；`violationStart` 起到被抓到是 `'eat'`。吃鹹酥雞的人 game 一律清掉 `look.phone`（雙手都在用）。view：紙袋掛在胸口骨頭上直立在肚子前（左手 IK 托著），右手竹籤在袋口（pick）→ 嘴邊（bite）→ 拿著嚼（rest）之間循環（`EAT_CYCLE` 3.6 s，`solveArm` 內插 `HOLD.eat`），咬之後嘴巴規律咀嚼；香味線是一個共用的貼圖 sprite，每人兩個 instance 交替往上飄到頭頂以上（只動 transform；大小隨鏡頭水平距離縮放 0.5–1.6 倍，近看不擋臉、4–6 m 仍看得到）；被抓到時右手到袋口、0.45 s 換成封口的袋子、再垂到手邊拎著（取代吐口香糖）。

## 封面與《捷運搗蛋鬼》（2026-12-22，規格見 [PRANKSTER-SPEC.md](PRANKSTER-SPEC.md)）

**模式的入口只有一個**：`createGame({ seed, config, mode })`。`mode` 省略或 `'vigilante'` 走原本的 `game.js`（多回傳一個 `mode: 'vigilante'` 欄位，其他完全沒動）；
`mode: 'prank'` 在函式第一行就轉給 `src/core/prank.js` 的 `createPrankGame`。兩邊共用 `generatePlan`、`schedule`、`motion`、`layout`，所以同一顆種子的人流、站位、上下車時刻相同。

```js
const game = createGame({ seed, mode: 'prank' })
game.mode                // 'prank'
game.step(dt) / game.moveSpeedFactor() / game.drainEvents()   // 與糾察隊相同
game.setPlayer({ x, z, yaw })   // yaw：0 = 面向 +z、往右轉變大（和 view 的相機一致）；甩包、swingReach 用
game.passengers          // 同樣的乘客物件；違規角色一律當一般乘客（見下）
game.guard               // 保全（乘客形狀的物件，id 'guard'、look.guard = true），在月台上等、在車上、剛下車時有值，其餘為 null；guard.onBoard 才算在車上
game.guardVisits         // 整局的保全排程（guard.js 的 planGuard）
game.swing({ x, z, yaw, dir })  // 轉身甩包：從 yaw 往 dir（+1 右轉／−1 左轉）轉 90°，背包掃過的扇形（swingContact）裡能撞的人全部撞到
                         // → { ok, reason:'ended'|'cooldown', dir, yaw0, yaw1, hits:[{ id, frac, delay, points, bonus }], fail, points }；揮空 ok:true、hits:[]
game.swingPreview(dir, pose?)  // 只預覽會撞到誰 [{ id, frac, r }]（雷達、按鈕、模擬玩家共用同一個判定）
game.bumpable(p)         // 在車上、沒退到門外、還沒被撞過
// 卡門不用呼叫：step() 走到每位乘客穿門的時刻（enterTime／exitTime）時，玩家（setPlayer）正站在那扇開著的門口就算擋到（+25，事件 block）
game.eat()               // → { ok, reason:'ended'|'cooldown'|'empty', fail, points }
game.results()           // { mode, bumps, boarded, ratio, chains, swings, whiffs, blocks, blockPoints, failBlocks, eats, bites, maxEats, fails, failBumps, failEats, maxFails, score, ending:'normal'|'C', title }
```

- `game.state`（與糾察隊共用的時間、站、燈號欄位之外）：`mode, score, bumps, chains, eats, bites, fails, failBumps, failEats, boarded, eatCooldown（剩幾秒）, eating, swings, whiffs, swingCooldown（剩幾秒）, swinging, swingReach { right, left }（以目前位置朝向往右／左甩各會撞到幾人）, blocks, failBlocks, blocking（站在哪扇開著的門口 | null）,
  guard: { present, onBoard, distance, inRange, leaving, whistle }, ending (null|'normal'|'C')`。
- 事件：排程事件（`depart, arrive, doorOpen, doorClose, alightEnd`）＋`guardWaiting, guardBoard, guardLeaving, guardAlight, bump（points、bonus、order／of＝同一甩的第幾個；time＝背包掃到他的那一刻，可能比現在晚最多 0.25 s）, bumpFail（ids：這一甩撞到的人）, whiff, block（id、door、kind 'board'|'alight'、points、caught）, blockFail, eat, eatFail（都附 count）, ending`。
- 純函數 `swingContact({ x, z, yaw }, dir, pt, K)`（prank.js export）：扇形半徑 `swingInner–swingOuter`（0.3–0.8 m），從 yaw+π 掃到 yaw+π+dir·90°，起訖各多背包半寬 0.18 m；回傳 null 或掃到的進度 0..1。
- 純函數 `doorZoneOf({ x, z }, side, K)`（開門那側、|x| ≥ 0.95、|z − 門中心| ≤ 0.65 → 門 id）、`doorsOpenAt(t)`（停站而且 dwellT ≤ boardEnd → 'L'|'R'）。
  卡門時穿過那扇門的人在 `refresh()` 裡只改顯示位置（門檻附近往離玩家的方向閃 ≤ 0.35 m），`enterTime`／`exitTime` 不動；同一次開門的卡門失誤最多一次（`blockFailAt` 以站為單位）。
- 乘客多的欄位：`blockSay { t0, set:'door'|'doorBoard', line }`（被卡門擋到的抱怨，`look.say.set = 'door'`）、`bumped, bumpedAt（背包掃到他的那一刻）, bumpFrom（被撞時玩家的位置，view 讓他往反方向踉蹌）, bumpLine`；`bumpedAt` 之前 stagger／glare／say 都還是 false；`look.stagger`（0.6 s）、`look.glare`（撞過之後一直為真，view 轉頭瞪玩家）、`look.say { set: 'bump' }`。
  保全：`look.guard`、`look.whistle`（失誤後 1.8 s，吹哨指人、`turned` 面向玩家）、`look.say { set: 'guard' }`、`look.leaving`。
- **違規角色當一般乘客**：`passengerPose(p, t, always, cfg, never)`——有 `stepOuts` 的人每次開門都退到門外、沒有讓座換位；外觀只留背包（照背）、封好的鹹酥雞紙袋、戴耳機看手機；
  `shownUntil` 取代 `listUntil`（沒有擋門抱怨，下車的人不必留在月台上把話說完）。
- **保全排程**（`src/core/guard.js`）：`planGuard(seed, plan, cfg)` 用獨立亂數流 `createRng(seed, 'guard')`，不碰生成器，所以糾察隊的排程指紋不變（`tests/yield.test.mjs` 照樣逐種子比對）。
  構造式排法（不用拒絕取樣）：4–5 次、各待 2–3 站、間隔 ≥ 2 站、R06 之後上車、R27 之前下車，多出來的站數隨機分給各段間隔；上車門避開有乘客守著的門。
  每次造訪是一串 `legs [{ t0, pts, face, kind }]`：月台門旁 → 門檻 → `route()` 到巡邏端點 → 在 (0, ±10) 之間來回、端點停 6 s → 到站前 4 s 站到下車門邊 → 下車。
  `guardPose(visit, t)` → `{ x, z, heading, walking, outside }`；`guardVisitAt(visits, t)`。數值在 `config.prank`。
- **判定**：只看地面直線距離 `≤ guardRange`（7 m，含 7.0）；範圍內甩到人、卡門或吃＝失誤（−150、`fails++`、連撞中斷、乘客仍算撞過／冷卻照算；一甩撞多人、一次開門擋多人都只記一次；揮空不算），第 `maxFails` 次當下 `end('C')`。
  甩包冷卻 `swingCooldown` 1.2 s（揮空也算）。
- **稱號門檻** `config.prank.titles`（0.85／0.55／0.3）由 `tools/prank-sim.mjs` 的模擬玩家定；`node tools/prank-sim.mjs [局數] [起始種子] [profile,…]`。`config.playerSpeed`（6 m/s）是模擬玩家與 `controls` 共用的走速。

**view**

- `main.js`：`gameMode`（'vigilante'|'prank'）與畫面狀態 `mode`（cover|title|play|paused|ended）是兩回事。`showCover()` / `chooseMode(m)` / `showTitle()` 管封面流程；
  封面時把玩家位置擺成慢慢漂的鏡頭（眼睛高度 1.86 m，在乘客頭頂上方），人物照常做待機動畫。搗蛋鬼：`controls.onSlap`（左鍵、「甩！」）與 `controls.onFlick`（快甩／快滑）→ `trySwing(dir, yaw0)` → `game.swing()`，成功就 `controls.spin(yaw1, 0.25)`、`hud.swing(dir)`，揮空 `audio.swish()`；
  `onCall`（來源 'key'／'touch'）→ `game.eat()`。`bump`／`bumpFail` 事件先放進 `view.pending`，等核心時間到了事件的 time（背包掃到他）才演 `hitFx`：
  頓幀 60 ms（`view.hitStop`：核心、`controls.update`、人偶都給 dt 0）、鏡頭位移、`audio.thud(n)`、浮字、雷達上冒圈。後方雷達每幀 `hud.setRadar(radarData())`。
  畫面外 3.5 m 內被撞的人，泡泡貼在那一側的畫面邊緣。卡門：`block` 事件浮「+25 卡門」、`blockFail` 同其他失誤；`hud.setPrank({ blocking })` 顯示「卡門中」。
  保全跟乘客一起交給 `people.sync`、也算進對話泡泡與玩家的障礙物；撞人時鏡頭甩一下、失誤時晃動，都只動 `camera.position`（不碰 `rotation.z`）。
  結局 C 先演 2.6 s 押送（`startEscort`／`escortFrame`：只改鏡頭與交給人物層的那份保全位置，核心已結束）再出罰單。
- `screens.js`：`showCover(onPick, { touch })`、`showPrankTitle`、`showPrankResults`、`showTicket`；`showTitle`／`showResults`／`showEnding` 多一個 `onCover` 參數（有給就多一顆「回封面」）。
- `hud.js`：`createHud(root, { touch, mode, swingInner, swingOuter })`，搗蛋鬼多上方資訊列、提示（`banner`）、閃紅（`flash`）、肩帶（CSS）、桌機按鍵提示、
  後方雷達（`setRadar`，一個 2D canvas）、甩包時畫面邊緣的背包（`swing(dir)`，CSS）；`float(text, kind, i)` 的 i 讓同一甩的浮字往下錯開。
- `controls.js`：`walkSpeed` 選項、`setButtons({ call, slap })`、`setCallCooldown(frac, text)`；`setSwingMode(b)`、`onFlick(cb({ dir, yaw0, source }))`（90 ms 內水平轉超過 1.15 rad 滑鼠／1.0 rad 手機）、
  `spin(toYaw, dur)`（ease-out 轉身，期間不吃水平視角輸入）、`spinning`；手機長按乘客的來源改叫 `'hold'`（糾察隊照樣開選單，搗蛋鬼不理它）。
- `props.js`（新）：第一人稱的手與鹹酥雞紙袋，一個合併 mesh 掛在相機底下（`renderingGroupId 1`），只在搗蛋鬼遊戲中啟用。
- `car.js`：`setMode('prank')` 重畫海報與觀察板的貼圖（不增加 mesh；觀察板四欄：撞人、卡門、吃雞、失誤）。`audio.js`：`whistle(long)`、`munch()`、`thud(n)`、`swish()`。
- 人物（`person-models-gltf.js`、`person-models.js`）：保全的服裝（glTF 的背心塗在軀幹三角形上）、帽子、「保全」字牌、吹哨指人的姿勢；被撞的踉蹌與瞪人都由 `look` 驅動，`people.js` 沒有新增方法。
  `sandbox.html?guard=1` 可以單獨看三位保全（正面、背面、吹哨）。

## 測試用開關（URL 參數，由 view 解析）

`?seed=123`（固定種子）、`?speed=8`（模擬時鐘倍速）、`?nolock=1`（不要求 Pointer Lock、失焦不暫停；游標可見，選單用游標移上去點選）、`?debug=1`（顯示 FPS、state 與違規者標記）、`?touch=1`（強制手機操作）、`?mode=prank|vigilante`（跳過封面直接進該模式的標題）、`?mute=1`（整個遊戲靜音：`audio.js` 的 master 增益歸零，所有聲音都經過它；自動化測試一律加上）。debug 或 nolock 時 `window.__mrt` 提供 `game`（getter，再搭一次後換新）、`state`、`mode`（畫面狀態）、`gameMode`、`freeze(b)`（停住模擬但照常繪製、仍接受輸入）、`start()`、`restart(seed)`、`pause()`、`cover()`、`choose(gameMode)`、`controls`、`props` 等。

快取：`index.html`／`sandbox.html` 以 import map 替所有 `src/**/*.js` 加同一個 `?v=` 版號（改程式後改兩檔的 `V`）。到站廣播依 `audio/announce/manifest.json` 列出的檔案決定是否播放，避免逐站探測產生 404。
