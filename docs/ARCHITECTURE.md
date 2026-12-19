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
src/main.js           組裝：建立 game、建立 view、每幀 game.step(dt)
tests/*.test.mjs      node --test tests/*.test.mjs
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

## 核心 API（src/core/game.js）

```js
const game = createGame({ seed, config })   // config 可省略，預設取 src/core/config.js
game.step(dt)            // 推進模擬秒數；暫停時 view 不呼叫
game.state               // 唯讀快照，見下
game.passengers          // 陣列，見下；只含目前在車上或正在上下車者
game.setPlayer({ x, z })
game.moveSpeedFactor()   // 0..1，依車上人數（紅燈約 0.35）
game.tap(id, distance)   // → { ok, reason }；distance > 1.2 或已有拍肩中 → ok:false
game.slap()              // 只在巴掌窗口內有效 → { ok, correct, points, bonus }
game.drainEvents()       // → 事件陣列，取出後清空
game.results()           // 結算資料：四類 caught/missed/denominator、wrongSlaps、whiteTaps、score、ratio、title、ending
```

`game.state`：`time, phase ('run'|'dwell'|'ended'), segmentIndex, stationIndex, nextStation, doorSide ('L'|'R'|null), dwellT, occupancy, light ('g'|'y'|'o'|'r'), score, wrongSlaps, whiteTaps, caught{backpack,drama,door,gum}, tapTarget, tapPhase ('none'|'turning'|'window'), windowLeft, ending (null|'normal'|'A'|'B')`

乘客物件：`id, kind ('normal'|'violator'|'decoy'), vtype ('backpack'|'drama'|'door'|'gum'|null), pos{x,z}, heading, seated, look{bag:'back'|'front'|'hand'|null, phone:'loud'|'buds'|'quiet'|null, chewing, talking, gesturing, blockingDoor, steppedOut, dots}, turned, slapped, corrected, boardIndex, alightIndex, door`

事件 `type`：`depart, arrive, doorOpen, doorClose, alightEnd, violationStart, tap, turn, windowOpen, whiteTap, slapOk, slapWrong, corrected, ending`，皆附 `time` 與相關 `id`。

### 核心實作補充（擴充欄位與行為細節）

- **game 另外提供**：`game.plan`（整局乘客計畫，含尚未上車與已下車者，除錯與測試用）、`game.config`、`game.contextAt(t)`（時間 t 的判定情境）。
- **state 另加**：`station`（目前站的站表物件）、`nextDoorSide`（下一站開門側，給跑馬燈箭頭）、`segT`（本段行駛已過秒數）。`doorSide` 只在停靠中有值，行駛中為 null。
- **tap** 失敗的 `reason`：`'ended' | 'busy' | 'far' | 'none'`（none = 該 id 不在 `game.passengers`）。被拍的人在窗口內下車離開，拍肩照常計時：窗口內打下去依當下判定（已不在車上 → 打錯），沒打就算白拍。`game.passengers` 也包含月台上正要上車、剛穿過車門要下車的人，可以拍；在車外被打一律算打錯。
- **slap** 不在窗口內時回傳 `{ ok:false, correct:false, points:0, bonus:0 }`，不計分也不算白拍。打對時同一時刻發出 `slapOk` 與 `corrected`，改正動畫的延遲由 view 自行處理。
- **乘客另加**：`walking`、`spot`（站位編號，見 `layout.js` 的 `SPOTS`）、`zone`（最近的門 0–3）、`enterTime/exitTime`（穿過車門的時刻；開局乘客 enterTime=0，坐到淡水者 exitTime=600）、`enterDoor/exitDoor`（如 `'L1'`）、`violationStart`（短劇／口香糖違規者）、`behaviorStart`（短劇／口香糖干擾者開始戴耳機看片或講電話）、`intervals`（無人被抓時間線下的違規成立區間）、`stepOuts`（擋門角色每次退出車門的時刻）、`correctedAt`。`door` 是擋門違規者或擋門干擾者守的門 id，其他人為 null。一般乘客有些會 `look.phone = 'quiet'`。
- **人流假設**：開局在車上的人視為在 R03 之前上車，R04 就能下車；乘客坐 2–10 站，坐到淡水者亦不超過 10 站；R27 上車者只坐 1 站。下車的人從開門側、自己 zone 那扇門出去，穿門時刻均勻排在開門後 0.4–2.4 s；上車穿門時刻排在 2.9–4.4 s。下車者會提前起身，抵達車門時剛好在穿門時刻（走得遠的人會在進站減速時就起身）。走位經 `route()` 繞開座椅後路線較長：穿門時刻不變，下車者最早在進站前約 3.1 s 起身（原約 2.7 s），上車者最晚在進站後約 8.1 s 就位（原約 7.6 s，即關門後 3.1 s）；違規者一律先就位才開始違規。
- **擋門違規者坐 3–4 站**：坐 2 站中途只停 1 次，無法滿足「他那一側至少開門 2 次」（`config.doorMinBlocks`），因此取 3–4（`config.doorRide`，SPEC 已同步）。
- **擋門違規成立**：他在車上期間（不含上車站與下車站）他那一側開門，開門後 0.3 s 到關門（`dwellDuration` 5 s）都成立，不看有沒有人上下車；成立區間 `[D+0.3, D+5)`。他站在 `layout.js` 的 `doorMid` 站位（門口中線 x=±1.1、z=門中心），干擾者站一般的 `door` 站位（門中心 ±0.55）。他守門期間經過那扇門的上下車乘客帶 `exitLane`/`enterLane`（z 偏移 ±0.4，交替），從他兩側擠過。
- **開局違規者**（`p.opener`）：生成器先從開局在車上、站著、在 R05–R08（`config.openerAlightRange`）下車的人中挑一位，搬到 `opener` 站位（x=0、z=-7.6，面向 -z；玩家起點 `PLAYER_START` z=-9.6 前方 2 m），指派為短劇違規者、`violationStart = 0`。他算進短劇配額與同時違規上限，不套用「上車後第 1–3 段開始」。
- **口香糖／短劇的起點**：在上車後第 1、2 或 3 段行駛中（且早於下車），該段起步後 3–15 s 隨機一刻。
- **擋門干擾者**每次自己那側開門都在 0.3–0.8 s 後退到門外，等上下車結束才走回，剛好在上車結束（4.5 s）回到原位、關門前進車；擋門違規者被打對後，之後的開門也改成這樣（他從門中線退出後再往旁邊讓 0.9 m，不擋上車的人）。

## 測試用開關（URL 參數，由 view 解析）

`?seed=123`（固定種子）、`?speed=8`（模擬時鐘倍速）、`?nolock=1`（不要求 Pointer Lock、失焦不暫停）、`?debug=1`（顯示 FPS、state 與違規者標記）、`?touch=1`（強制手機操作）。debug 或 nolock 時 `window.__mrt` 提供 `game`（getter，再搭一次後換新）、`state`、`freeze(b)`（停住模擬但照常繪製、仍接受輸入）、`start()`、`restart(seed)`、`pause()`、`controls` 等。

快取：`index.html`／`sandbox.html` 以 import map 替所有 `src/**/*.js` 加同一個 `?v=` 版號（改程式後改兩檔的 `V`）。到站廣播依 `audio/announce/manifest.json` 列出的檔案決定是否播放，避免逐站探測產生 404。
