// 讓座俠（第五種違規）與對話泡泡（SPEC §5、§6、§7）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CONFIG, BASE_VTYPES } from '../src/core/config.js';
import { generatePlan, violationIntervals, maxConcurrent } from '../src/core/generator.js';
import { createGame } from '../src/core/game.js';
import { SPOTS } from '../src/core/layout.js';
import { arrivalTime, doorSideOf } from '../src/core/schedule.js';

const SEEDS = 1000;
const plans = [];
for (let s = 0; s < SEEDS; s++) plans.push(generatePlan(s));

// 加入讓座俠之前（commit 60eff3d）1,000 個種子的前四種排程指紋：嘗試次數、每個人的上下車時刻與門、前四種角色的所有欄位、各站人數。
const BEFORE = '7271b22c91dd876a1716e9a36e8a018f2852f61e';
test('既有種子不變：前四種的排程、人流與嘗試次數和加入讓座俠之前逐種子相同', () => {
  const all = createHash('sha1');
  for (const plan of plans) {
    const fp = plan.passengers.map((p) => [p.id, p.boardIndex, p.alightIndex, p.enterTime, p.exitTime, p.enterDoor, p.exitDoor, p.enterLane, p.exitLane,
      BASE_VTYPES.includes(p.vtype) ? [p.kind, p.vtype, p.violationStart, p.behaviorStart, p.door, p.bag, p.spot, JSON.stringify(p.intervals), JSON.stringify(p.stepOuts), p.opener] : null]);
    all.update(createHash('sha1').update(JSON.stringify([plan.attempts, fp, plan.stationOccupancy, plan.occupancy])).digest('hex'));
  }
  assert.equal(all.digest('hex'), BEFORE);
});

test('讓座俠配額與前置條件：1,000 種子每局 2–3 位、干擾者 2–3 位、五種合計同時成立 ≤ 3', () => {
  for (const plan of plans) {
    const ps = plan.passengers;
    const heroes = ps.filter((p) => p.kind === 'violator' && p.vtype === 'yield');
    assert.ok(heroes.length >= 2 && heroes.length <= 3, `seed ${plan.seed} 讓座俠 ${heroes.length}`);
    const decoys = ps.filter((p) => p.kind === 'decoy' && p.vtype === 'yield');
    assert.ok(decoys.length >= 2 && decoys.length <= 3);
    assert.ok(decoys.every((d) => d.elder && d.yieldBy == null));
    const iv = ps.filter((p) => p.kind === 'violator').flatMap((p) => violationIntervals(plan, p));
    assert.ok(maxConcurrent(iv) <= CONFIG.maxConcurrent, `seed ${plan.seed}`);
    for (const h of heroes) {
      const v = ps[h.yieldVictim], seat = SPOTS[h.swap.to];
      assert.equal(v.kind, 'normal', '被逼讓座的人不是違規者');
      assert.equal(v.yieldBy, h.id);
      assert.equal(v.spot, seat.id, '他坐在讓座俠要的那個座位');
      assert.ok(seat.type === 'seat' && Math.abs(seat.z) > CONFIG.priorityZ, '優先席（車廂兩端）');
      assert.equal(SPOTS[h.spot].type, 'aisle');
      assert.ok(Math.abs(SPOTS[h.spot].z - seat.z) <= 0.9 && Math.sign(SPOTS[h.spot].x) === Math.sign(seat.x), '站在那個座位前面');
      assert.ok(h.elder);
      const len = h.swapAt - h.violationStart;
      assert.ok(len >= CONFIG.yieldNag[0] - 1e-6 && len <= CONFIG.yieldNag[1] + 1e-6, `碎念 ${len}`);
      assert.deepEqual(h.intervals, [[h.violationStart, h.swapAt]]);
      assert.ok(Math.abs(v.swap.at - h.swapAt - CONFIG.yieldAsideLead) < 1e-6 && h.swap.at > v.swap.at, '讓座俠先讓開、對方起身，讓座俠才走過去');
      if (h.swap.aside) assert.equal(h.swap.aside.at, h.swapAt, '讓開在讓座那一刻（違規已結束，不會被打對打斷）');
      assert.equal(SPOTS[v.swap.to].type, 'aisle', '讓座的人改站走道');
      assert.equal(SPOTS[v.swap.to].zone, v.zone, '同一區，下車門不變');
      assert.equal(SPOTS[h.spot].zone, h.zone);
      assert.ok(v.alightIndex > h.boardIndex && h.alightIndex > h.boardIndex);
    }
  }
});

test('讓座俠前置條件：絕大多數種子（≥ 95%）碎念期間是黃燈以上，起點在上車後第 1–3 段', () => {
  let strict = 0;
  for (const plan of plans) if (plan.yieldTry < CONFIG.yieldTries / 2) strict++;
  assert.ok(strict >= 950, `只有 ${strict} 個種子不用放寬`);
});

function seedWith(pred) {
  for (let s = 1; s < 400; s++) {
    const g = createGame({ seed: s, config: { complyChance: 1 } });
    const h = g.plan.passengers.find((p) => p.kind === 'violator' && p.vtype === 'yield' && pred(p, g));
    if (h) return { g, h, seed: s };
  }
  throw new Error('找不到種子');
}
const onboard = (g, id) => g.passengers.find((p) => p.id === id);
// 唸他對應的那一句（這些測試用 complyChance 1：唸對一定乖乖配合）；直接打用 g.slap(id, 1)
const callRight = (g, id) => g.callOut(id, g.plan.passengers[id].vtype, 1);

test('碎念期間：讓座俠違規、被碎念的人不是違規者；唸讓座俠「請別逼人讓座」配合 +100（2 秒內 +150），對方不必讓座、留在座位', () => {
  const { g, h } = seedWith((p) => p.violationStart < 300);
  const v = g.plan.passengers[h.yieldVictim];
  g.step(h.violationStart - 0.5);
  assert.equal(onboard(g, h.id).look.nagging, false);
  g.step(1.0); // 碎念 0.5 s
  const hp = onboard(g, h.id), vp = onboard(g, v.id);
  assert.equal(hp.look.nagging, true);
  assert.equal(hp.look.say.set, 'yield');
  assert.equal(hp.look.say.text, CONFIG.sayLines.yield[hp.look.say.line]);
  assert.equal(vp.look.nagged, true);
  assert.equal(vp.seated, true);
  g.step(0.4); // 碎念 0.9 s
  const r = callRight(g, h.id);
  assert.equal(r.result, 'comply');
  assert.equal(r.points, 150, '開始碎念後 2 秒內唸對 +150');
  assert.equal(g.state.caught.yield, 1);
  g.step(0.1);
  assert.equal(onboard(g, h.id).look.say, null, '打對後不再碎念');
  assert.equal(onboard(g, v.id).look.nagged, false);
  g.step(h.swapAt - g.state.time + 5);
  const vp2 = onboard(g, v.id), hp2 = onboard(g, h.id);
  assert.equal(vp2.seated, true, '坐著的人留在座位');
  assert.equal(vp2.spot, h.swap.to);
  assert.equal(hp2.seated, false, '讓座俠繼續站著');
  assert.ok(Math.abs(hp2.pos.x - SPOTS[h.spot].x) < 1e-6 && Math.abs(hp2.pos.z - SPOTS[h.spot].z) < 1e-6);
  assert.ok(!g.drainEvents().some((e) => e.type === 'seatSwap' && e.id === h.id), '沒有讓座事件');
});

test('唸被碎念的人算亂唸、打他算打錯；碎念一段時間後對方被逼讓座、讓座俠坐下，之後唸他算亂唸，結算算漏網', () => {
  const { g, h } = seedWith((p) => p.violationStart < 300);
  const v = g.plan.passengers[h.yieldVictim];
  g.step(h.violationStart + 3);
  assert.equal(g.callOut(v.id, 'yield', 1).result, 'wrong', '唸被碎念的人＝亂唸');
  const wrong = g.slap(v.id, 1);
  assert.equal(wrong.correct, false);
  assert.equal(wrong.points, -150);
  assert.equal(g.results().yield.denominator >= 1, true, '開始碎念後就算進分母');
  g.step(h.swapAt - g.state.time - 0.2);
  assert.equal(onboard(g, v.id).seated, true);
  g.step(0.4);
  assert.ok(g.drainEvents().some((e) => e.type === 'seatSwap' && e.id === h.id && e.victim === v.id));
  assert.equal(onboard(g, h.id).look.nagging, false, '讓座那一刻違規結束');
  g.step(8);
  const vp = onboard(g, v.id), hp = onboard(g, h.id);
  assert.equal(vp.seated, false, '讓座的人站起來了');
  assert.ok(Math.abs(vp.pos.x - SPOTS[v.swap.to].x) < 1e-6 && Math.abs(vp.pos.z - SPOTS[v.swap.to].z) < 1e-6, '走到新的站位');
  assert.equal(hp.seated, true, '讓座俠坐下');
  assert.ok(Math.abs(hp.pos.z - SPOTS[h.swap.to].z) < 1e-6);
  const late = callRight(g, h.id);
  assert.equal(late.result, 'wrong', '讓座之後才唸算亂唸');
  const r = g.results();
  assert.ok(r.yield.missed >= 1 && r.yield.caught === 0);
});

test('結算分母：還沒開始碎念的讓座俠不算進分母', () => {
  const { g, h } = seedWith((p, gg) => gg.plan.passengers.filter((x) => x.vtype === 'yield' && x.kind === 'violator').every((x) => x.violationStart > 60));
  g.step(30);
  assert.equal(g.results().yield.denominator, 0);
  g.step(h.violationStart - g.state.time + 0.1);
  assert.ok(g.results().yield.denominator >= 1);
});

test('擋門抱怨：只在他守門時；下車的人優先，那扇門沒人下車改由上車的人，都沒有才由車上最近的人；擋門違規者被打對後就不說', () => {
  let checked = 0, quiet = 0;
  const sets = { door: 0, doorBoard: 0, doorNear: 0 };
  for (let seed = 1; seed <= 60; seed++) {
    const g = createGame({ seed });
    const ps = g.plan.passengers;
    for (const o of ps) {
      if (!o.doorSay) continue;
      const b = ps[o.doorSay.blocker], k = o.doorSay.station, set = o.doorSay.set;
      sets[set]++;
      assert.equal(b.kind, 'violator');
      assert.equal(b.vtype, 'door');
      assert.ok(k > b.boardIndex && k < b.alightIndex && doorSideOf(k) === b.door[0], '那一站他在擋門');
      const alighters = ps.filter((x) => x.alightIndex === k && x.exitDoor === b.door);
      if (set === 'door') { assert.equal(o.exitDoor, b.door, '從他守的那扇門下車'); assert.equal(o.alightIndex, k); }
      else if (set === 'doorBoard') { assert.equal(alighters.length, 0, '有人下車就由下車的人說'); assert.equal(o.enterDoor, b.door); assert.equal(o.boardIndex, k); assert.ok(o.doorSay.t0 >= o.listFrom, '出現在月台上才開口'); }
      else {
        assert.equal(set, 'doorNear');
        assert.equal(ps.filter((x) => x.doorSay?.blocker === b.id).length, 1, '車上的人只在整趟沒別人抱怨時開口');
        assert.ok(o.enterTime < arrivalTime(k) && o.alightIndex > k && (o.kind === 'normal' || o.kind === 'decoy'), '車上已就位的乘客');
      }
      const D = arrivalTime(k);
      assert.ok(o.doorSay.t0 >= D + CONFIG.dwellPhases.openEnd && o.doorSay.t0 < D + CONFIG.dwellDuration, '開門期間開口');
      assert.ok(o.doorSay.t1 - o.doorSay.t0 >= CONFIG.doorSayDuration - 1e-6);
      assert.ok(o.doorSay.t1 <= D + CONFIG.dwellDuration + 1, '關門後 1 s 內說完');
    }
    // 實際看得到的時間：說話的人一直留在 passengers（下車後在月台上把話說完）
    for (const o of ps) if (o.doorSay) assert.ok(o.listUntil >= o.doorSay.t1, `seed ${seed} #${o.id} 話還沒說完就消失`);
    const seen = new Map();
    // 逐步取樣：任何人有抱怨台詞時，一定是擋門違規者在他那一側開門時（上車的人最晚可以把話說到關門後 1 s）
    while (!g.state.ending) {
      g.step(0.25);
      for (const p of g.passengers) {
        const set = p.look.say?.set;
        if (set !== 'door' && set !== 'doorBoard' && set !== 'doorNear') continue;
        const b = ps[p.doorSay.blocker];
        const D = arrivalTime(p.doorSay.station), t = g.state.time;
        assert.ok(t >= D + CONFIG.dwellPhases.openEnd && t < D + CONFIG.dwellDuration + 1, `seed ${seed} t=${t} 不在開門期間`);
        if (set === 'door') assert.equal(g.state.phase, 'dwell');
        assert.equal(doorSideOf(p.doorSay.station), b.door[0]);
        assert.equal(b.corrected, false);
        assert.equal(p.look.say.text, CONFIG.sayLines[set][p.look.say.line]);
        assert.equal(p.look.talking, true);
        const r = seen.get(p.id) || { a: g.state.time, b: g.state.time }; r.b = g.state.time; seen.set(p.id, r);
        checked++;
      }
      if (g.passengers.some((p) => p.look.say?.set === 'yield' && !(p.kind === 'violator' && p.vtype === 'yield'))) assert.fail('只有讓座俠說 yield 台詞');
      if (g.passengers.some((p) => p.look.say?.set === 'retort' && !(p.kind === 'violator' && p.vtype === 'door'))) assert.fail('只有門神回嗆');
    }
    for (const [id, r] of seen) assert.ok(r.b - r.a >= CONFIG.doorSayDuration - 0.5, `seed ${seed} #${id} 泡泡只出現 ${(r.b - r.a).toFixed(2)} s`);
    // 打對擋門違規者之後，他之後的守門都沒有人開口、他也不再回嗆
    const g2 = createGame({ seed, config: { complyChance: 1 } });
    const blocker = g2.plan.passengers.find((p) => p.kind === 'violator' && p.vtype === 'door' && g2.plan.passengers.some((o) => o.doorSay?.blocker === p.id));
    if (!blocker) continue;
    const first = Math.min(...g2.plan.passengers.filter((o) => o.doorSay?.blocker === blocker.id).map((o) => o.doorSay.station));
    g2.step(arrivalTime(first) + 0.35 - g2.state.time);
    assert.equal(callRight(g2, blocker.id).result, 'comply');
    while (!g2.state.ending) {
      g2.step(0.25);
      for (const p of g2.passengers) {
        if (p.doorSay?.blocker === blocker.id && p.look.say && p.look.say.set !== 'yield') assert.fail(`seed ${seed} 擋門的人改正後還有人抱怨`);
        if (p.id === blocker.id && p.look.say) assert.fail(`seed ${seed} 改正後還在回嗆`);
      }
    }
    quiet++;
  }
  assert.ok(checked > 100, `取樣到 ${checked} 次抱怨`);
  assert.ok(quiet > 10);
  assert.ok(sets.door > 0 && sets.doorBoard > 0, JSON.stringify(sets));
});

test('對話泡泡可重現：同一種子兩次跑出同一串（誰、哪一句、何時）', () => {
  const run = () => {
    const g = createGame({ seed: 7 }), out = [];
    while (!g.state.ending) {
      g.step(0.5);
      for (const p of g.passengers) if (p.look.say) out.push(`${g.state.time}:${p.id}:${p.look.say.set}${p.look.say.line}@${p.look.say.t0}`);
    }
    return out;
  };
  const a = run();
  assert.ok(a.length > 50);
  assert.deepEqual(a, run());
});
