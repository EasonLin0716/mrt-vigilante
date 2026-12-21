// 門神被打對後離開門口，走到附近空位（優先座位）待到下車（SPEC §6）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/core/game.js';
import { arrivalTime, departTime, doorSideOf } from '../src/core/schedule.js';
import { SPOTS, HALF_WIDTH, BENCH_RUNS, BENCH_DEPTH, POLE_IN } from '../src/core/layout.js';
import { CONFIG } from '../src/core/config.js';
import { alightPath, pathLength } from '../src/core/motion.js';

// 與 motion.test 相同的長椅禁區
const INNER = HALF_WIDTH - Math.max(BENCH_DEPTH, POLE_IN) - 0.04;
const boxes = [];
for (const s of [-1, 1]) for (const [z0, z1] of BENCH_RUNS) boxes.push({ s, z0: z0 - 0.03, z1: z1 + 0.03 });
const inBox = (x, z, b) => Math.sign(x) === b.s && Math.abs(x) >= INNER && Math.abs(x) <= HALF_WIDTH && z > b.z0 && z < b.z1;
const ownSeatStrip = (p, x, z) => [p.spot, p.swap?.to, p.relocate?.to].some((id) => {
  const sp = SPOTS[id];
  return sp?.type === 'seat' && Math.sign(x) === Math.sign(sp.x) && Math.abs(z - sp.z) < 1e-6;
});
const dwellsOf = (p) => { const out = []; for (let k = p.boardIndex + 1; k < p.alightIndex; k++) if (doorSideOf(k) === p.door[0]) out.push(k); return out; };

/** 每位門神的打法：open = 第一次守門開門後 1.0 s；closed = 第一句抱怨那次開門後的行駛中；late = 最後一次守門開門後 3.5 s（上車進行中） */
function slapPlan(g, mode) {
  const out = [];
  for (const p of g.plan.passengers.filter((x) => x.kind === 'violator' && x.vtype === 'door')) {
    const ds = dwellsOf(p);
    let t = null;
    if (mode === 'open') t = arrivalTime(ds[0]) + 1.0;
    else if (mode === 'late') t = arrivalTime(ds[ds.length - 1]) + 3.5;
    else if (p.grudgeFrom != null) {
      const k = g.plan.passengers.find((o) => o.doorSay?.blocker === p.id && o.doorSay.t0 === p.grudgeFrom).doorSay.station;
      t = departTime(k) + 4;
    }
    if (t != null && t + 1 < p.exitTime) out.push({ p, t });
  }
  return out.sort((a, b) => a.t - b.t);
}

test('門神被抓到後離開門口：走到空的座位或走道站位、不疊人、不穿椅、照原站下車（80 種子 × 3 種時機；守門中那種另外 40 種子走嗆聲→巴掌）', () => {
  const bad = [];
  let moved = 0, seats = 0, stayed = 0, total = 0;
  const runs = [];
  for (let seed = 0; seed < 80; seed++) for (const mode of ['open', 'closed', 'late']) runs.push([seed, mode, 1]);
  for (let seed = 0; seed < 40; seed++) runs.push([seed, 'open', 0]); // complyChance 0：唸對一定嗆聲，接著打
  for (const [seed, mode, comply] of runs) {
    const g = createGame({ seed, config: { complyChance: comply } });
    const todo = slapPlan(g, mode);
    const targets = todo.map((x) => x.p);
    const last = new Map();
    const dt = 0.25;
    while (!g.state.ending) {
      const nx = todo[0];
      if (nx && g.state.time >= nx.t) {
        todo.shift();
        if (g.state.time < nx.p.exitTime - 1) {
          const r = g.callOut(nx.p.id, 'door', 1);
          const ok = comply ? r.result === 'comply' : r.result === 'defy' && g.slap(nx.p.id, 1).correct;
          if (!ok) bad.push(`seed ${seed} ${mode} #${nx.p.id} 沒抓到 ${r.result}`);
          total++;
        }
      }
      g.step(dt);
      const t = g.state.time;
      const still = g.passengers.filter((p) => !p.walking && Math.abs(p.pos.x) < HALF_WIDTH);
      for (const p of targets) {
        if (!p.relocate) continue;
        const me = g.passengers.find((x) => x.id === p.id);
        if (!me) continue;
        const { x, z } = me.pos;
        if (boxes.some((b) => inBox(x, z, b)) && !ownSeatStrip(p, x, z)) bad.push(`seed ${seed} ${mode} #${p.id} t=${t} 穿椅 (${x.toFixed(2)},${z.toFixed(2)})`);
        const prev = last.get(p.id);
        if (prev && Math.hypot(x - prev.x, z - prev.z) > CONFIG.walkSpeed * (t - prev.t) + 1e-6) bad.push(`seed ${seed} ${mode} #${p.id} t=${t} 瞬移`);
        last.set(p.id, { x, z, t });
        if (!me.walking && Math.abs(x) < HALF_WIDTH) for (const o of still) {
          if (o.id !== p.id && Math.hypot(o.pos.x - x, o.pos.z - z) < 0.3) bad.push(`seed ${seed} ${mode} t=${t} #${p.id} 疊到 #${o.id}`);
        }
        // 到位之後、起身下車之前，一直在新位置
        const to = SPOTS[p.relocate.to];
        if (t >= p.relocate.arrive + 0.01 && t < p.exitTime - 8 && Math.hypot(x - to.x, z - to.z) > 1e-6) bad.push(`seed ${seed} ${mode} #${p.id} t=${t} 不在新位置`);
        if (t >= p.relocate.arrive + 0.01 && t < p.exitTime - 8 && me.seated !== (to.type === 'seat')) bad.push(`seed ${seed} ${mode} #${p.id} 坐姿不對`);
      }
    }
    for (const p of targets) {
      if (!p.corrected) continue;
      if (!p.relocate) { stayed++; continue; }
      moved++;
      const to = SPOTS[p.relocate.to];
      if (to.type === 'seat') seats++;
      if (!(to.type === 'aisle' || (to.type === 'seat' && Math.abs(to.z) <= CONFIG.priorityZ))) bad.push(`seed ${seed} #${p.id} 位置類型 ${to.type}`);
      if (p.relocate.at < p.correctedAt + 1 - 1e-6) bad.push(`seed ${seed} #${p.id} 抓到後不到 1 s 就走`);
      // 照原本那站、原本那扇門下車：exitTime 那刻剛好在門檻
      if (p.exitDoor) {
        // 從新位置下車的起身時刻在到位之後
        const v = CONFIG.walkSpeed;
        const pts = alightPath(p, p.relocate.to);
        const leave = p.exitTime - pathLength(pts.slice(0, -1)) / v;
        if (leave < p.relocate.arrive + 1 - 1e-6) bad.push(`seed ${seed} #${p.id} 還沒到位就要下車`);
      }
    }
  }
  assert.deepEqual(bad.slice(0, 8), []);
  assert.ok(moved > 200, `移動 ${moved}、坐下 ${seats}、留在原地 ${stayed}、共打 ${total}`);
  assert.ok(seats / moved > 0.5, `坐下 ${seats}/${moved}`);
  if (process.env.RELOCATE_STATS) console.log({ moved, seats, stayed, total });
});

test('門神被抓到後照原站下車：下車那刻在門外、之後從 passengers 消失', () => {
  let n = 0;
  for (let seed = 0; seed < 40; seed++) {
    const g = createGame({ seed, config: { complyChance: 1 } });
    const p = g.plan.passengers.find((x) => x.kind === 'violator' && x.vtype === 'door' && x.exitDoor);
    if (!p) continue;
    const t = arrivalTime(dwellsOf(p)[0]) + 1.0;
    g.step(t - g.state.time);
    assert.equal(g.callOut(p.id, 'door', 1).result, 'comply');
    if (!p.relocate) continue;
    n++;
    g.step(p.exitTime + 0.05 - g.state.time);
    const me = g.passengers.find((x) => x.id === p.id);
    assert.ok(!me || Math.abs(me.pos.x) >= HALF_WIDTH - 1e-6, `seed ${seed} #${p.id} 下車那刻還在車內`);
    assert.equal(g.state.stationIndex, p.alightIndex, '在他原本那一站下車');
    g.step(p.listUntil + 0.5 - g.state.time);
    if (!g.state.ending) assert.equal(g.passengers.some((x) => x.id === p.id), false);
  }
  assert.ok(n > 20);
});

