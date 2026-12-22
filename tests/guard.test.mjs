// 《捷運搗蛋鬼》的保全排程與巡邏（docs/PRANKSTER-SPEC.md §2.3、§5 驗收條件 5）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CONFIG } from '../src/core/config.js';
import { generatePlan } from '../src/core/generator.js';
import { planGuard, guardPose, guardVisitAt } from '../src/core/guard.js';
import { createGame } from '../src/core/game.js';
import { phaseAt, arrivalTime, doorSideOf } from '../src/core/schedule.js';
import { HALF_WIDTH, PLATFORM_X, DOOR_Z, DOOR_WIDTH, DOOR_BAY, AISLE_X, BENCH_RUNS, BENCH_DEPTH, POLE_IN } from '../src/core/layout.js';

const K = CONFIG.prank;
const SEEDS = 1000;
const plans = [], guards = [];
for (let s = 0; s < SEEDS; s++) { plans.push(generatePlan(s)); guards.push(planGuard(s, plans[s])); }

// 與 tests/motion.test.mjs 相同的長椅禁區：座椅、擋風玻璃、立柱都在裡面
const INNER = HALF_WIDTH - Math.max(BENCH_DEPTH, POLE_IN) - 0.04;
const boxes = [];
for (const s of [-1, 1]) for (const [z0, z1] of BENCH_RUNS) boxes.push({ s, z0: z0 - 0.03, z1: z1 + 0.03 });
const inBox = (x, z, b) => Math.sign(x) === b.s && Math.abs(x) >= INNER && Math.abs(x) <= HALF_WIDTH && z > b.z0 && z < b.z1;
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

test('1,000 種子：每局 4–5 次、第一位最早 R06、每次待 2–3 站、兩次之間至少隔 2 站、最晚 R27 下車', () => {
  const counts = { 4: 0, 5: 0 }, stays = { 2: 0, 3: 0 };
  let onBoard = 0, minShare = 1, maxShare = 0;
  guards.forEach((visits, seed) => {
    assert.ok(visits.length >= K.guardVisits[0] && visits.length <= K.guardVisits[1], `seed ${seed} 來 ${visits.length} 次`);
    counts[visits.length]++;
    assert.ok(visits[0].board >= K.guardFirstStation, `seed ${seed} 第一位在站 ${visits[0].board} 上車`);
    assert.ok(visits[0].enterTime > 70, '開局 70 s 內沒有保全');
    let share = 0;
    visits.forEach((v, i) => {
      const stay = v.alight - v.board;
      assert.ok(stay >= K.guardStay[0] && stay <= K.guardStay[1], `seed ${seed} 待 ${stay} 站`);
      stays[stay]++;
      assert.ok(v.alight <= K.guardLastStation);
      if (i) assert.ok(v.board - visits[i - 1].alight >= K.guardGap, `seed ${seed} 第 ${i} 位只隔 ${v.board - visits[i - 1].alight} 站`);
      share += v.exitTime - v.enterTime;
    });
    share /= 600; onBoard += share; minShare = Math.min(minShare, share); maxShare = Math.max(maxShare, share);
  });
  assert.ok(counts[4] > 200 && counts[5] > 200, `4 次 ${counts[4]}、5 次 ${counts[5]}`);
  assert.ok(stays[2] > 500 && stays[3] > 500, `待 2 站 ${stays[2]}、3 站 ${stays[3]}`);
  const avg = onBoard / SEEDS;
  assert.ok(avg > 0.35 && avg < 0.55, `保全在車上的時間平均占 ${(avg * 100).toFixed(1)}%`);
  assert.ok(minShare > 0.25 && maxShare < 0.65, `占比範圍 ${(minShare * 100).toFixed(1)}–${(maxShare * 100).toFixed(1)}%`);
  console.log(`# 保全：4 次 ${counts[4]} 局、5 次 ${counts[5]} 局；待 2 站 ${stays[2]} 次、3 站 ${stays[3]} 次；在車時間平均 ${(avg * 100).toFixed(1)}%（${(minShare * 100).toFixed(1)}–${(maxShare * 100).toFixed(1)}%）`);
});

test('1,000 種子：同時最多一位（來訪的在場期間互不重疊）', () => {
  guards.forEach((visits, seed) => {
    for (let i = 0; i < visits.length; i++) {
      const v = visits[i];
      assert.ok(v.listFrom <= v.enterTime && v.enterTime < v.leaveAt && v.leaveAt < v.exitTime && v.exitTime < v.listUntil, `seed ${seed} 時序`);
      if (i) assert.ok(v.listFrom > visits[i - 1].listUntil + 20, `seed ${seed} 重疊`);
    }
    for (let t = 0; t <= 600; t += 7.3) {
      assert.ok(visits.filter((v) => t >= v.listFrom && t < v.listUntil).length <= 1);
      assert.equal(guardVisitAt(visits, t), visits.find((v) => t >= v.listFrom && t < v.listUntil) ?? null);
    }
  });
});

test('1,000 種子：只在停站開門時、從開門那一側的車門上下車', () => {
  const { openEnd, boardEnd } = CONFIG.dwellPhases;
  const doors = new Set();
  guards.forEach((visits, seed) => {
    for (const v of visits) {
      for (const [t, door, k] of [[v.enterTime, v.enterDoor, v.board], [v.exitTime, v.exitDoor, v.alight]]) {
        const ph = phaseAt(t);
        assert.equal(ph.phase, 'dwell', `seed ${seed}`);
        assert.equal(ph.stationIndex, k);
        assert.equal(ph.doorSide, door[0], '開門那一側');
        assert.equal(doorSideOf(k), door[0]);
        assert.ok(ph.dwellT >= openEnd && ph.dwellT <= boardEnd, `seed ${seed} 穿門時門沒全開（dwellT ${ph.dwellT}）`);
        const p = guardPose(v, t);
        assert.ok(Math.abs(Math.abs(p.x) - HALF_WIDTH) < 1e-6 && Math.abs(p.z - DOOR_Z[Number(door[1])]) < 1e-6, `seed ${seed} 穿門位置 (${p.x}, ${p.z})`);
        doors.add(door);
      }
      // 上車與下車的門各自隨機，不一定同一扇
      assert.ok(guardPose(v, v.enterTime - 0.01).outside && !guardPose(v, v.enterTime).outside);
      assert.ok(!guardPose(v, v.exitTime - 0.01).outside && guardPose(v, v.exitTime).outside);
    }
  });
  assert.equal(doors.size, 8, '八扇門都會用到');
  const same = guards.flat().filter((v) => v.enterDoor === v.exitDoor).length, n = guards.flat().length;
  assert.ok(same > 0 && same < n * 0.6, `同一扇門上下車 ${same}/${n}`);
});

test('1,000 種子逐步取樣：保全不站進長椅／擋風玻璃／立柱禁區，穿過車壁只在開著的門口，不瞬移，速度 0.9 m/s', () => {
  const DT = 0.2, bad = [];
  guards.forEach((visits, seed) => {
    for (const v of visits) {
      let prev = null;
      for (let t = v.listFrom; t < v.listUntil; t += DT) {
        const p = guardPose(v, t), ph = phaseAt(t);
        for (const b of boxes) if (inBox(p.x, p.z, b)) bad.push(`seed ${seed} t=${t.toFixed(1)} 在長椅禁區 (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`);
        assert.ok(Math.abs(p.z) <= 11 && Math.abs(p.x) <= PLATFORM_X + 1e-9);
        if (Math.abs(p.x) > HALF_WIDTH + 1e-6) {
          const side = p.x < 0 ? 'L' : 'R';
          assert.ok(ph.phase === 'dwell' && ph.doorSide === side, `seed ${seed} t=${t.toFixed(1)} 在車外但不是停站開門側`);
          assert.equal(p.outside, true);
        }
        // 車內只在走道帶或門區
        if (Math.abs(p.x) <= HALF_WIDTH) assert.ok(Math.abs(p.x) <= AISLE_X + 1e-9 || DOOR_Z.some((dz) => Math.abs(p.z - dz) <= DOOR_BAY + 1e-9), `seed ${seed} t=${t.toFixed(1)} (${p.x.toFixed(2)}, ${p.z.toFixed(2)}) 不在走道帶也不在門區`);
        if (prev) {
          const d = Math.hypot(p.x - prev.x, p.z - prev.z);
          if (d > K.guardSpeed * DT + 1e-6) bad.push(`seed ${seed} t=${t.toFixed(1)} 瞬移 ${d.toFixed(3)} m`);
        }
        prev = p;
      }
      if (bad.length > 5) break;
    }
  });
  assert.deepEqual(bad.slice(0, 5), []);
});

test('1,000 種子逐段解析檢查：每一段折線都不切過長椅禁區；穿過車壁的線段都在門洞裡', () => {
  let n = 0;
  guards.forEach((visits, seed) => {
    for (const v of visits) for (const leg of v.legs) {
      for (let i = 0; i + 1 < leg.pts.length; i++) {
        const a = leg.pts[i], b = leg.pts[i + 1];
        n++;
        for (const bx of boxes) assert.ok(!segHitsBox(a, b, bx), `seed ${seed} ${leg.kind} 第 ${i} 段切過長椅`);
        if (Math.max(Math.abs(a.x), Math.abs(b.x)) > HALF_WIDTH + 1e-9 && Math.min(Math.abs(a.x), Math.abs(b.x)) < HALF_WIDTH + 1e-9) {
          assert.ok(Math.abs(a.z - b.z) < 1e-9 && DOOR_Z.some((dz) => Math.abs(a.z - dz) < DOOR_WIDTH / 2), `seed ${seed} 穿牆`);
        }
      }
    }
  });
  assert.ok(n > 20000);
});

test('巡邏：沿走道在車廂兩端之間來回、端點停 6 s；下車前先走到那扇門邊等（到站前 4 s 已站好）', () => {
  let reachedBoth = 0, total = 0;
  guards.slice(0, 300).forEach((visits, seed) => {
    for (const v of visits) {
      total++;
      const ends = new Set();
      let still = 0, longest = 0, lastZ = null;
      for (let t = v.enterTime; t < v.leaveAt; t += 0.1) {
        const p = guardPose(v, t);
        if (Math.abs(Math.abs(p.z) - K.guardPatrolZ) < 1e-6 && Math.abs(p.x) < 1e-6) { ends.add(Math.sign(p.z)); still = lastZ === p.z ? still + 0.1 : 0; longest = Math.max(longest, still); }
        lastZ = p.z;
      }
      if (ends.size === 2) reachedBoth++;
      assert.ok(ends.size >= 1, `seed ${seed} 沒走到任何一端`);
      assert.ok(longest <= K.guardEndPause + 0.11, `seed ${seed} 端點停了 ${longest.toFixed(1)} s`);
      // 到站前 guardDoorWait 秒已經站在下車那扇門邊，面向車門，不再移動
      const Da = arrivalTime(v.alight), s = v.exitDoor[0] === 'L' ? -1 : 1, z = DOOR_Z[Number(v.exitDoor[1])];
      for (const t of [Da - K.guardDoorWait, Da - 2, Da - 0.6]) {
        const p = guardPose(v, t);
        assert.ok(Math.abs(p.x - s * K.guardWaitX) < 1e-6 && Math.abs(p.z - z) < 1e-6, `seed ${seed} t=${t} 還沒到門邊 (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`);
        assert.equal(p.walking, false);
        assert.ok(Math.abs(p.heading - s * Math.PI / 2) < 1e-9);
      }
      assert.ok(Da - v.leaveAt <= 2 * K.guardPatrolZ / K.guardSpeed + K.guardDoorWait + 3, '最多提早一趟車廂的路程出發');
    }
  });
  // 0.9 m/s 走完一趟車廂要 22 s、端點再停 6 s，待 2 站（約 46 s）的那幾次常常只來得及走到一端
  assert.ok(reachedBoth / total > 0.4, `兩端都走到的來訪 ${reachedBoth}/${total}`);
});

test('保全排程只看種子：同種子兩次結果相同、不同種子不同；不影響乘客計畫', () => {
  const fp = (x) => createHash('sha1').update(JSON.stringify(x)).digest('hex');
  for (const s of [0, 1, 7, 500]) assert.equal(fp(planGuard(s, generatePlan(s))), fp(guards[s]));
  assert.notEqual(fp(guards[1]), fp(guards[2]));
  // 排保全前後，乘客計畫逐欄相同（保全用自己的亂數流，只讀 plan）
  for (const s of [3, 77]) { const a = generatePlan(s), b = generatePlan(s); planGuard(s, b); assert.equal(fp(a.passengers), fp(b.passengers)); }
});

test('game.guard 與事件：在月台上等、上車、走向車門、下車各發一次事件；state.guard 跟著變', () => {
  const g = createGame({ seed: 7, mode: 'prank' });
  const seen = [];
  let wasOn = false, visits = 0;
  while (!g.state.ending) {
    g.step(0.1);
    for (const e of g.drainEvents()) if (e.type.startsWith('guard')) seen.push(e.type);
    const st = g.state.guard;
    assert.equal(st.present, !!g.guard);
    if (st.onBoard && !wasOn) visits++;
    wasOn = st.onBoard;
    if (st.onBoard) assert.ok(Math.abs(g.guard.pos.x) <= HALF_WIDTH + 1e-9 && g.guard.look.guard && g.guard.id === 'guard');
    else assert.equal(st.distance, null);
  }
  assert.equal(visits, g.guardVisits.length);
  assert.deepEqual(seen, g.guardVisits.flatMap(() => ['guardWaiting', 'guardBoard', 'guardLeaving', 'guardAlight']));
});
