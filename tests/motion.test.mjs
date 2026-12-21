// 乘客走位不穿過座椅、擋風玻璃、立柱與車壁（使用者回報：找位子坐時直接穿過椅子）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/core/game.js';
import { phaseAt } from '../src/core/schedule.js';
import { SPOTS, HALF_WIDTH, DOOR_Z, DOOR_WIDTH, BENCH_RUNS, BENCH_DEPTH, POLE_IN } from '../src/core/layout.js';
import { CONFIG } from '../src/core/config.js';

// 每段長椅一個加大的禁區：座椅（|x| ≥ 1.0）、擋風玻璃與立柱（|x| ≥ 0.96，柱面到 0.92）都在裡面；
// z 兩端各加 3 cm，擋風玻璃（3 cm 厚、凸出椅端 4 mm）也被包住，取樣步長再大也跳不過去。
const INNER = HALF_WIDTH - Math.max(BENCH_DEPTH, POLE_IN) - 0.04;
const boxes = [];
for (const s of [-1, 1]) for (const [z0, z1] of BENCH_RUNS) boxes.push({ s, z0: z0 - 0.03, z1: z1 + 0.03 });
const inBox = (x, z, b) => Math.sign(x) === b.s && Math.abs(x) >= INNER && Math.abs(x) <= HALF_WIDTH && z > b.z0 && z < b.z1;
/** 自己座位正前方的入座小走道（同側、同 z）不算穿椅；讓座換位的兩人，換位後的座位（讓座俠坐進去）也算自己的 */
const ownSeatStrip = (p, x, z) => [p.spot, p.swap?.to].some((id) => {
  const sp = SPOTS[id];
  return sp?.type === 'seat' && Math.sign(x) === Math.sign(sp.x) && Math.abs(z - sp.z) < 1e-6;
});

const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);
const DT = 1 / 20;

test('20 個種子整局逐步取樣：沒人站在長椅／擋風玻璃／立柱禁區裡、沒人穿牆、不瞬移', () => {
  const v = CONFIG.walkSpeed;
  for (const seed of SEEDS) {
    const g = createGame({ seed });
    const last = new Map();
    const bad = [];
    while (!g.state.ending) {
      g.step(DT);
      const t = g.state.time, ph = phaseAt(t);
      for (const p of g.passengers) {
        const { x, z } = p.pos;
        if (!p.seated && !ownSeatStrip(p, x, z)) for (const b of boxes) if (inBox(x, z, b)) bad.push(`seed ${seed} t=${t.toFixed(2)} #${p.id} 在長椅禁區 (${x.toFixed(2)}, ${z.toFixed(2)})`);
        assert.ok(Math.abs(z) <= 11, `#${p.id} 出了車廂兩端`);
        // 穿過車壁平面（|x| 在 1.45 外 10 cm 內）時必須在開著的門口
        if (Math.abs(x) > HALF_WIDTH + 1e-6 && Math.abs(x) < HALF_WIDTH + 0.1) {
          const side = x < 0 ? 'L' : 'R';
          const inGap = DOOR_Z.some((dz) => Math.abs(z - dz) < DOOR_WIDTH / 2);
          if (!(inGap && ph.phase === 'dwell' && ph.doorSide === side)) bad.push(`seed ${seed} t=${t.toFixed(2)} #${p.id} 穿牆 (${x.toFixed(2)}, ${z.toFixed(2)}) phase=${ph.phase}`);
        }
        const prev = last.get(p.id);
        if (prev && prev.t === t - DT || (prev && Math.abs(prev.t - (t - DT)) < 1e-6)) {
          const d = Math.hypot(x - prev.x, z - prev.z);
          if (d > v * DT + 1e-6) bad.push(`seed ${seed} t=${t.toFixed(2)} #${p.id} 瞬移 ${d.toFixed(3)} m`);
        }
        last.set(p.id, { x, z, t });
      }
      if (bad.length > 5) break;
    }
    assert.deepEqual(bad.slice(0, 5), [], bad.slice(0, 5).join('\n'));
  }
});

/** 線段與禁區（軸對齊矩形）是否相交：Liang–Barsky 裁切 */
function segHitsBox(a, b, bx) {
  const xLo = bx.s > 0 ? INNER : -HALF_WIDTH, xHi = bx.s > 0 ? HALF_WIDTH : -INNER;
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x, dz = b.z - a.z;
  for (const [p, q] of [[-dx, a.x - xLo], [dx, xHi - a.x], [-dz, a.z - bx.z0], [dz, bx.z1 - a.z]]) {
    if (Math.abs(p) < 1e-12) { if (q < 0) return false; continue; }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return t1 - t0 > 1e-9;
}

test('每位乘客的上下車折線逐段解析檢查：不切過長椅禁區（自己座位正前方的入座小走道除外）', async () => {
  const { boardPath, alightPath, swapPath, asidePath } = await import('../src/core/motion.js');
  const bad = [];
  let n = 0, swaps = 0;
  for (let seed = 1; seed <= 100; seed++) {
    const g = createGame({ seed });
    for (const p of g.plan.passengers) {
      const paths = [];
      if (p.enterDoor) paths.push(boardPath(p));
      if (p.exitDoor) paths.push(alightPath(p));
      if (p.swap) { paths.push(swapPath(p)); swaps++; if (p.swap.aside) paths.push(asidePath(p)); }
      for (const pts of paths) for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1];
        n++;
        if (ownSeatStrip(p, a.x, a.z) && ownSeatStrip(p, b.x, b.z)) continue;
        for (const bx of boxes) if (segHitsBox(a, b, bx)) bad.push(`seed ${seed} #${p.id} (${a.x.toFixed(2)},${a.z.toFixed(2)})→(${b.x.toFixed(2)},${b.z.toFixed(2)})`);
      }
    }
  }
  assert.ok(n > 1000);
  assert.ok(swaps >= 400, `讓座換位路線 ${swaps} 條`);
  assert.deepEqual(bad.slice(0, 5), []);
});

test('繞路後的時間：上車者在關門後 3.5 s 內就位、下車者最早在進站前 3.5 s 起身、違規者先就位才開始違規', async () => {
  const { boardPath, alightPath } = await import('../src/core/motion.js');
  const { arrivalTime } = await import('../src/core/schedule.js');
  const len = (pts) => pts.slice(1).reduce((s, b, i) => s + Math.hypot(b.x - pts[i].x, b.z - pts[i].z), 0);
  let lateIn = -Infinity, earlyOut = Infinity;
  for (let seed = 1; seed <= 100; seed++) {
    const g = createGame({ seed });
    for (const p of g.plan.passengers) {
      if (p.enterDoor) {
        const pts = boardPath(p);
        const done = p.enterTime + len(pts.slice(1)) / CONFIG.walkSpeed - arrivalTime(p.boardIndex);
        lateIn = Math.max(lateIn, done);
        if (p.violationStart != null) assert.ok(p.violationStart >= p.enterTime + len(pts.slice(1)) / CONFIG.walkSpeed, `seed ${seed} #${p.id} 還沒走到位就開始違規`);
      }
      if (p.exitDoor) {
        const pts = alightPath(p);
        const start = p.exitTime - len(pts.slice(0, -1)) / CONFIG.walkSpeed - arrivalTime(p.alightIndex);
        earlyOut = Math.min(earlyOut, start);
      }
    }
  }
  if (process.env.MOTION_TIMING) console.log({ lateIn, earlyOut });
  assert.ok(lateIn <= CONFIG.dwellDuration + 3.5, `最晚就位 = 進站後 ${lateIn.toFixed(2)} s`);
  assert.ok(earlyOut >= -3.5, `最早起身 = 進站前 ${(-earlyOut).toFixed(2)} s`);
});

test('站定的乘客不會疊在一起：20 個種子每 0.5 s 取樣，車內沒在走的人兩兩相距 ≥ 0.3 m（讓座換位前後，以及讓座俠被打對、一直站到下車）', () => {
  const bad = [];
  for (const seed of SEEDS) for (const slapHeroes of [false, true]) {
    const g = createGame({ seed, config: { complyChance: 0 } });
    const heroes = slapHeroes ? g.plan.passengers.filter((p) => p.kind === 'violator' && p.vtype === 'yield').sort((a, b) => a.violationStart - b.violationStart) : [];
    while (!g.state.ending) {
      const h = heroes[0];
      if (h && g.state.time >= h.violationStart + 1.6) { // 唸對 → 嗆聲 → 打（走巴掌這條路；配合那條在 yield.test）
        const r = g.callOut(h.id, 'yield', 1);
        assert.equal(r.result, 'defy');
        assert.equal(g.slap(h.id, 1).correct, true);
        heroes.shift();
      }
      g.step(0.5);
      const still = g.passengers.filter((p) => !p.walking && Math.abs(p.pos.x) < HALF_WIDTH);
      for (let i = 0; i < still.length; i++) for (let j = i + 1; j < still.length; j++) {
        const a = still[i].pos, b = still[j].pos;
        if (Math.hypot(a.x - b.x, a.z - b.z) < 0.3) bad.push(`seed ${seed} t=${g.state.time.toFixed(1)} #${still[i].id} #${still[j].id}`);
      }
    }
  }
  assert.deepEqual(bad.slice(0, 5), []);
});

test('讓座換位：被逼讓座的人與讓座俠在整段換位期間（含讓座俠讓開、走進座位）始終相距 ≥ 0.3 m，200 個種子', async () => {
  const { passengerPose } = await import('../src/core/motion.js');
  const none = () => false;
  const bad = [];
  let pairs = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const g = createGame({ seed });
    for (const h of g.plan.passengers.filter((p) => p.kind === 'violator' && p.vtype === 'yield')) {
      const v = g.plan.passengers[h.yieldVictim];
      pairs++;
      let min = Infinity, at = 0;
      for (let t = h.swapAt - 1; t <= h.swap.at + 6; t += 0.02) {
        const a = passengerPose(h, t, none), b = passengerPose(v, t, none);
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        if (d < min) { min = d; at = t; }
      }
      if (min < 0.3) bad.push(`seed ${seed} 讓座俠 #${h.id} 與 #${v.id} 在 t=${at.toFixed(2)} 只距 ${min.toFixed(2)} m`);
    }
  }
  assert.ok(pairs > 400);
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length}/${pairs} 對穿過彼此\n` + bad.slice(0, 5).join('\n'));
});
