// 《捷運搗蛋鬼》模擬玩家：估計「撞到人數 ÷ 上過車的乘客數」的可達上限，用來定稱號門檻（docs/PRANKSTER-SPEC.md §2.5）。
// 用法：node tools/prank-sim.mjs [種子數=300] [起始種子=1] [只跑哪幾種，逗號分隔]
// 撞人是「轉身甩包」：模擬玩家挑最近的、還沒撞過、站過去不會進保全 7 m 的乘客，走到離他約 0.55 m 的地方（走道帶裡），
// 花 turn 秒把背對準他（瞄準誤差 aim），再往一個方向甩 90°；揮空就重新對準再甩（冷卻 1.2 s）。
// multi：會轉一圈找「一甩能撞最多人」的朝向（用 game.swingPreview，和畫面的雷達、按鈕同一個判定）。
// 保全範圍內絕不出手（失誤應為 0）；冷卻好了而且安全就吃。走路用真實速度：config.playerSpeed × game.moveSpeedFactor()，只能在走道帶裡移動。
// 亂數（瞄準誤差、甩的方向）用 createRng(seed, 'prank-sim')，同一顆種子結果固定。
// 加 --block：每次開門時，開門那一側有車門口在 doorReach 公尺內（而且離保全夠遠），就走過去站在門口卡門到關門（這段時間不甩包）。
//   不加時模擬玩家完全不卡門（定稱號門檻用的是這個）；兩種都印卡門人數與分數。
import { createGame } from '../src/core/game.js';
import { CONFIG } from '../src/core/config.js';
import { createRng } from '../src/core/rng.js';
import { doorsOpenAt } from '../src/core/prank.js';
import { DOOR_Z, sideSign } from '../src/core/layout.js';

const argv = process.argv.filter((a) => a !== '--block'), BLOCK = argv.length !== process.argv.length;
const N = Number(argv[2]) || 300, FIRST = Number(argv[3]) || 1;
const DT = 0.1, AISLE = 0.76, END_Z = 10.78; // 玩家碰撞半徑 0.22：|x| ≤ 0.76、|z| ≤ 10.78（view/controls.js）
const K = CONFIG.prank;
const STAND = 0.55; // 站在離目標多遠甩（扇形 0.3–0.8 m 的中間）

const PROFILES = {
  // speed：實際走速占理論值的比例；press：兩次按鍵最短間隔；margin：離 7 m 邊界多留幾公尺才敢動手；sight：看得到多遠的目標；
  // idle：每撞到人後發呆幾秒；turn：走到定點後把背對準目標要幾秒；aim：瞄準誤差（標準差，弧度）；multi：會不會找一甩多撞的角度
  // doorReach（只在 --block 時用）：開門時離門口多近才會跑去卡門
  perfect: { speed: 1, press: 0.15, margin: 0.05, sight: 30, idle: 0, turn: 0.1, aim: 0, multi: true, doorReach: 6 },
  skilled: { speed: 0.7, press: 0.4, margin: 0.6, sight: 30, idle: 0.3, turn: 0.4, aim: 0.25, multi: true, doorReach: 4 },
  casual: { speed: 0.45, press: 0.8, margin: 1.5, sight: 8, idle: 1.2, turn: 0.8, aim: 0.45, multi: false, doorReach: 3 },
  novice: { speed: 0.3, press: 1, margin: 2.5, sight: 5, idle: 3, turn: 1.2, aim: 0.6, multi: false, doorReach: 2 },   // 手機搖桿、邊走邊找人
  slow: { speed: 0.25, press: 1.2, margin: 3, sight: 4, idle: 5, turn: 1.6, aim: 0.7, multi: false, doorReach: 1.5 },    // 幾乎是散步
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function play(seed, prof) {
  const g = createGame({ seed, mode: 'prank' });
  const rng = createRng(seed, 'prank-sim');
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());
  const me = { x: 0, z: -9.6, yaw: 0 };
  let nextPress = 0, idleUntil = 0, walked = 0, lineUp = 0, lineFor = null;
  g.setPlayer(me);
  while (!g.state.ending) {
    g.step(DT);
    const st = g.state, t = st.time, gd = g.guard && g.guard.onBoard ? g.guard.pos : null;
    const range = K.guardRange + prof.margin;
    const safeAt = (x, z) => !gd || Math.hypot(x - gd.x, z - gd.z) > range;
    // 站在哪裡甩 p：走道帶裡離他約 STAND 的一點；保全在車上時沿 z 往遠離保全的方向站
    const standFor = (p) => {
      const x = clamp(p.pos.x, -AISLE, AISLE), dx = Math.abs(p.pos.x - x);
      const along = Math.sqrt(Math.max(0, STAND ** 2 - dx * dx));
      const away = gd ? Math.sign(p.pos.z - gd.z) || 1 : (Math.sign(me.z - p.pos.z) || 1);
      return { x, z: clamp(p.pos.z + away * along, -END_Z, END_Z), p };
    };
    // 卡門（--block）：門開著、開門那側最近的門口在 doorReach 內而且安全 → 走過去站到關門
    let door = null;
    const open = BLOCK ? doorsOpenAt(t, g.config) : null;
    if (open) {
      const sx = sideSign(open) * 1.05, z = DOOR_Z.reduce((a, b) => (Math.abs(b - me.z) < Math.abs(a - me.z) ? b : a));
      if (Math.hypot(sx - me.x, z - me.z) <= prof.doorReach && safeAt(sx, z)) door = { x: sx, z };
    }
    let best = null, bestD = Infinity;
    if (t >= idleUntil && !door) for (const p of g.passengers) {
      if (!g.bumpable(p)) continue;
      const s = standFor(p);
      if (!safeAt(s.x, s.z)) continue;
      const d = Math.hypot(s.x - me.x, s.z - me.z);
      if (d > prof.sight) continue;
      if (d < bestD) { best = s; bestD = d; }
    }
    // 沒有安全的目標：保全在車上就退到離他最遠的那一端等
    let goal = door || best;
    if (!goal && gd) goal = { x: 0, z: gd.z > 0 ? -END_Z : END_Z };
    let arrived = false;
    if (goal) {
      const v = g.config.playerSpeed * g.moveSpeedFactor() * prof.speed * DT;
      const dx = goal.x - me.x, dz = goal.z - me.z, d = Math.hypot(dx, dz);
      const k = d > v ? v / d : 1;
      me.x += dx * k; me.z += dz * k; walked += d * k;
      arrived = !door && !!best && d <= v + 1e-9;
      g.setPlayer(me);
    }
    // 到定點後花 turn 秒對準（換目標就重來）
    if (!arrived || lineFor !== best.p.id) { lineFor = arrived ? best.p.id : null; lineUp = 0; }
    else lineUp += DT;
    const ready = arrived && lineUp >= prof.turn - 1e-9 && st.swingCooldown === 0 && t >= nextPress && t >= idleUntil && safeAt(me.x, me.z);
    if (ready) {
      const p = best.p, a = Math.atan2(p.pos.x - me.x, p.pos.z - me.z); // 目標的方位
      let dir = rng.chance(0.5) ? 1 : -1, yaw = a - Math.PI - dir * (K.swingAngle / 2); // 目標放在掃過的正中間（最不怕歪）
      if (prof.multi) { // 轉一圈找一甩能撞最多人的朝向（同分選目標在中間的那個）
        let bestN = g.swingPreview(dir, { ...me, yaw }).length;
        for (let i = 0; i < 48; i++) for (const d2 of [1, -1]) {
          const y2 = a - Math.PI + (i / 48) * 2 * Math.PI, n = g.swingPreview(d2, { ...me, yaw: y2 });
          if (n.length > bestN && n.some((h) => h.id === p.id)) { bestN = n.length; yaw = y2; dir = d2; }
        }
      }
      yaw += gauss() * prof.aim;
      me.yaw = yaw;
      const r = g.swing({ ...me, dir });
      nextPress = t + prof.press; lineUp = 0;
      if (r.hits.length) idleUntil = t + prof.idle;
    } else if (t >= nextPress && safeAt(me.x, me.z) && st.eatCooldown === 0 && st.bites < K.maxEats) { g.eat(); nextPress = t + prof.press; }
    g.drainEvents();
  }
  return { ...g.results(), walked };
}

const pct = (a, q) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
console.log(`模擬 ${N} 個種子（${FIRST}–${FIRST + N - 1}）${BLOCK ? '，會卡門' : '，不卡門'}，保全範圍 ${K.guardRange} m，甩包 ${(K.swingAngle * 180 / Math.PI).toFixed(0)}°／${K.swingInner}–${K.swingOuter} m／冷卻 ${K.swingCooldown} s`);
const ONLY = argv[4] ? argv[4].split(',') : null;
for (const [name, prof] of Object.entries(PROFILES)) {
  if (ONLY && !ONLY.includes(name)) continue;
  const rs = [];
  for (let s = FIRST; s < FIRST + N; s++) rs.push(play(s, prof));
  const ratio = rs.map((r) => r.ratio), f = (x) => (x * 100).toFixed(1) + '%';
  console.log(`${name.padEnd(8)} 撞到比例 平均 ${f(mean(ratio))}  p10 ${f(pct(ratio, 0.1))}  p50 ${f(pct(ratio, 0.5))}  p90 ${f(pct(ratio, 0.9))}  最低 ${f(Math.min(...ratio))}  最高 ${f(Math.max(...ratio))}`
    + ` ｜ 撞到 ${mean(rs.map((r) => r.bumps)).toFixed(1)} / 上過車 ${mean(rs.map((r) => r.boarded)).toFixed(1)} ｜ 甩 ${mean(rs.map((r) => r.swings)).toFixed(1)} 次（揮空 ${mean(rs.map((r) => r.whiffs)).toFixed(1)}）`
    + ` ｜ 連撞 ${mean(rs.map((r) => r.chains)).toFixed(1)} ｜ 卡門 ${mean(rs.map((r) => r.blocks)).toFixed(1)} 人 ${Math.round(mean(rs.map((r) => r.blockPoints)))} 分（p10 ${pct(rs.map((r) => r.blockPoints), 0.1)}、p90 ${pct(rs.map((r) => r.blockPoints), 0.9)}） ｜ 吃 ${mean(rs.map((r) => r.eats)).toFixed(1)} 口`
    + ` ｜ 失誤 ${rs.reduce((n, r) => n + r.fails, 0)} ｜ 平均 ${Math.round(mean(rs.map((r) => r.score)))} 分 ｜ 走了 ${Math.round(mean(rs.map((r) => r.walked)))} m`);
}
