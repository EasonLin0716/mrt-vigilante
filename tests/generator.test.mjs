import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, VTYPES, BASE_VTYPES } from '../src/core/config.js';
import { generatePlan, validatePlan, violationIntervals, maxConcurrent, occupancyAt } from '../src/core/generator.js';
import { arrivalTime, departTime, doorSideOf } from '../src/core/schedule.js';
import { SPOTS } from '../src/core/layout.js';

const SEEDS = 1000;
const plans = [];
for (let s = 0; s < SEEDS; s++) plans.push(generatePlan(s));

test('生成器配額：1,000 種子前四種 12–16 位、每種 3–4 位，讓座俠 2–3 位，干擾者每種 2–3 位、五種合計同時成立 ≤ 3', () => {
  for (const plan of plans) {
    const v = validatePlan(plan);
    assert.ok(v.ok, `seed ${plan.seed}: ${v.errors.join('; ')}`);
    const vio = plan.passengers.filter((p) => p.kind === 'violator');
    const base = vio.filter((p) => BASE_VTYPES.includes(p.vtype)).length;
    assert.ok(base >= 12 && base <= 16);
    assert.ok(vio.length >= 14 && vio.length <= 19);
    for (const t of VTYPES) {
      const n = vio.filter((p) => p.vtype === t).length;
      const [lo, hi] = t === 'yield' ? CONFIG.yieldPerType : CONFIG.violatorsPerType;
      assert.ok(n >= lo && n <= hi, `seed ${plan.seed} ${t}=${n}`);
      const d = plan.passengers.filter((p) => p.kind === 'decoy' && p.vtype === t).length;
      assert.ok(d >= 2 && d <= 3);
    }
    const all = vio.flatMap((p) => violationIntervals(plan, p));
    assert.ok(maxConcurrent(all) <= CONFIG.maxConcurrent);
  }
});

test('違規確實成立：每種成立過的人 3–4 位；背包遇過橘燈、擋門者車上期間他那一側開門至少 2 次', () => {
  for (const plan of plans) {
    const established = Object.fromEntries(VTYPES.map((t) => [t, 0]));
    for (const p of plan.passengers.filter((x) => x.kind === 'violator')) {
      const iv = violationIntervals(plan, p);
      assert.ok(iv.length > 0, `seed ${plan.seed} #${p.id} ${p.vtype}`);
      established[p.vtype]++;
      if (p.vtype === 'backpack') {
        assert.ok(p.boardIndex >= 1 && p.boardIndex <= 7, '背包在 R04–R10 上車');
        // 以實際人數逐點驗證：成立區間內車上人數都 ≥ 24
        for (const [s, e] of iv) {
          assert.ok(occupancyAt(plan, s) >= 24 && occupancyAt(plan, (s + e) / 2) >= 24);
        }
        let seg = false;
        for (let k = Math.max(2, p.boardIndex); k <= Math.min(8, p.alightIndex - 1); k++) if (plan.stationOccupancy[k] >= 24) seg = true;
        assert.ok(seg, '坐過 R05–R11 開出的橘燈區間');
      }
      if (p.vtype === 'door') {
        assert.equal(SPOTS[p.spot].door, p.door, '固定守一扇門');
        assert.equal(SPOTS[p.spot].type, 'doorMid', '站門口中線');
        let opens = 0;
        for (let k = p.boardIndex + 1; k < p.alightIndex; k++) if (doorSideOf(k) === p.door[0]) opens++;
        assert.ok(opens >= 2, `seed ${plan.seed} 他那側開門 ${opens} 次`);
        assert.equal(iv.length, opens, '每次他那側開門都成立');
        for (const [s, e] of iv) assert.ok(Math.abs(e - s - 4.7) < 1e-6, '開門後 0.3 s 到關門');
        const ride = p.alightIndex - p.boardIndex;
        assert.ok(ride >= CONFIG.doorRide[0] && ride <= CONFIG.doorRide[1]);
      }
      if (p.opener) {
        assert.equal(p.vtype, 'drama');
        assert.equal(p.violationStart, 0);
        assert.equal(p.boardIndex, 0);
        assert.ok(p.alightIndex >= 2);
      } else if (p.vtype === 'drama' || p.vtype === 'gum') {
        assert.ok(p.violationStart > p.enterTime, '上車時合法');
        assert.ok(p.violationStart >= departTime(p.boardIndex));
        assert.ok(p.violationStart < arrivalTime(p.boardIndex + 3), '上車後第 1–3 站之間開始');
        assert.ok(p.violationStart < p.exitTime, '開始點早於下車');
      }
    }
    for (const t of BASE_VTYPES) assert.ok(established[t] >= 3 && established[t] <= 4);
    assert.ok(established.yield >= 2 && established.yield <= 3);
    for (const p of plan.passengers) if (p.boardIndex === 24) assert.equal(p.alightIndex, 25, 'R27 上車只坐 1 站');
  }
});

test('同種子必定重現', () => {
  const a = generatePlan(42), b = generatePlan(42);
  assert.deepEqual(JSON.stringify(a), JSON.stringify(b));
  assert.notEqual(JSON.stringify(a), JSON.stringify(generatePlan(43)));
});
