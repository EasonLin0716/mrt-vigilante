// 門神（死守門口）回嗆「乾你屁事」與「被抱怨過就一直可打」（SPEC §5、§6）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CONFIG } from '../src/core/config.js';
import { generatePlan } from '../src/core/generator.js';
import { createGame } from '../src/core/game.js';
import { arrivalTime, departTime, doorSideOf } from '../src/core/schedule.js';

const stepTo = (g, t) => { if (t > g.state.time) g.step(t - g.state.time); assert.ok(Math.abs(g.state.time - t) < 1e-6); };
// 唸他「請別擋在門口」（這些測試用 complyChance 1：唸對一定乖乖配合）
const G = (seed) => createGame({ seed, config: { complyChance: 1 } });
const callRight = (g, id) => g.callOut(id, 'door', 1);
const blockersOf = (plan) => plan.passengers.filter((p) => p.kind === 'violator' && p.vtype === 'door');
/** 他在車上期間「他那一側開門」的站 */
const dwellsOf = (p) => { const out = []; for (let k = p.boardIndex + 1; k < p.alightIndex; k++) if (doorSideOf(k) === p.door[0]) out.push(k); return out; };

test('回嗆時刻：每句抱怨之後 0.6–0.9 s 回一句「乾你屁事」、顯示 2 s，確定性（200 種子）', () => {
  for (let seed = 0; seed < 200; seed++) {
    const plan = generatePlan(seed), again = generatePlan(seed);
    for (const p of blockersOf(plan)) {
      const by = plan.passengers.filter((o) => o.doorSay?.blocker === p.id).sort((a, b) => a.doorSay.t0 - b.doorSay.t0 || a.id - b.id);
      assert.equal(p.retorts.length, by.length, `seed ${seed} #${p.id} 每句抱怨都要回嗆`);
      assert.deepEqual(p.complaints, by.map((o) => o.doorSay.t0));
      p.retorts.forEach((r, i) => {
        const d = r.t0 - by[i].doorSay.t0;
        assert.ok(d >= CONFIG.retortDelay[0] - 1e-6 && d <= CONFIG.retortDelay[1] + 1e-6, `seed ${seed} 回嗆延遲 ${d}`);
        assert.ok(Math.abs(r.t1 - r.t0 - CONFIG.retortDuration) < 1e-6);
        assert.equal(r.to, by[i].id);
      });
      assert.deepEqual(p.retorts, again.passengers[p.id].retorts, '同種子重現');
    }
  }
  // 遊戲裡：回嗆期間門神頭上是「乾你屁事」，抱怨開口之前沒有
  const g0 = createGame({ seed: 5 });
  const p = blockersOf(g0.plan).find((x) => x.retorts.length);
  const g = createGame({ seed: 5 });
  stepTo(g, p.complaints[0] - 0.05);
  assert.equal(g.passengers.find((x) => x.id === p.id).look.say, null, '抱怨之前不回嗆');
  stepTo(g, p.retorts[0].t0 + 0.1);
  const say = g.passengers.find((x) => x.id === p.id).look.say;
  assert.equal(say?.set, 'retort');
  assert.equal(say.text, '乾你屁事');
  assert.equal(g.passengers.find((x) => x.id === p.id).look.talking, true);
  assert.ok(say.to && Number.isFinite(say.to.x), '回嗆對象的位置（view 轉頭瞪他）');
  stepTo(g, p.retorts[p.retorts.length - 1].t1 + 0.01);
  assert.equal(g.passengers.find((x) => x.id === p.id).look.say, null, '說完就收');
});

test('可唸期間：還沒被抱怨過、門關著唸他算亂唸；被抱怨過之後門關著唸對 +100（不加分）、之後再開門守門重新起算 +50', () => {
  let before = 0, after = 0, later = 0;
  for (let seed = 0; seed < 40; seed++) {
    const plan = generatePlan(seed);
    for (const p of blockersOf(plan)) {
      // 上車後第一段行駛中：門關著、還沒有人抱怨過他
      const t0 = departTime(p.boardIndex) + 5;
      if (t0 + 0.5 < p.grudgeFrom) {
        const g = G(seed); stepTo(g, t0 + 0.5);
        assert.equal(g.passengers.find((x) => x.id === p.id).look.crossArms, false, '還沒被抱怨、門關著：沒有抱胸');
        const r = callRight(g, p.id);
        assert.equal(g.state.phase, 'run');
        assert.equal(r.result, 'wrong', `seed ${seed} #${p.id} 還沒被抱怨就唸`);
        assert.equal(g.state.wrongCalls, 1);
        before++;
      }
      // 第一句抱怨那次開門之後的行駛中：門關著，仍然可打
      const k = p.grudgeFrom != null && plan.passengers.find((o) => o.doorSay?.blocker === p.id && o.doorSay.t0 === p.grudgeFrom).doorSay.station;
      const t1 = k && departTime(k) + 4;
      if (k && t1 + 0.5 < p.exitTime) {
        const g = G(seed); stepTo(g, t1 + 0.5);
        assert.equal(g.passengers.find((x) => x.id === p.id).look.crossArms, true, '被抱怨過：門關著也抱胸');
        assert.equal(g.passengers.find((x) => x.id === p.id).look.dots, false, '門關著沒有「……」');
        const r = callRight(g, p.id);
        assert.equal(g.state.phase, 'run');
        assert.equal(r.result, 'comply', `seed ${seed} #${p.id} 被抱怨後門關著`);
        assert.equal(r.points, 100, '門關著一定超過 2 s，不加分');
        after++;
        g.step(0.5);
        assert.equal(callRight(g, p.id).result, 'wrong', '改正後再唸算亂唸');
      }
      // 被抱怨之後的下一次守門：開門 0.3 s 起重新起算眼明手快
      const next = k && dwellsOf(p).find((j) => j > k);
      if (next) {
        const g = G(seed); stepTo(g, arrivalTime(next) + 0.3 + 1.0);
        const r = callRight(g, p.id);
        assert.equal(r.result, 'comply');
        assert.equal(r.points, 150, `seed ${seed} #${p.id} 下一次守門重新起算`);
        later++;
      }
    }
  }
  assert.ok(before > 20 && after > 20 && later > 5, `${before}/${after}/${later}`);
});

test('抱怨覆蓋率：1,000 種子每位門神整趟至少被抱怨一次', () => {
  let n = 0, got = 0;
  const bySet = { door: 0, doorBoard: 0, doorNear: 0 };
  for (let seed = 0; seed < 1000; seed++) {
    const plan = generatePlan(seed);
    for (const p of blockersOf(plan)) {
      n++;
      const by = plan.passengers.filter((o) => o.doorSay?.blocker === p.id).sort((a, b) => a.doorSay.t0 - b.doorSay.t0);
      if (by.length) { got++; bySet[by[0].doorSay.set]++; }
      assert.ok(p.grudgeFrom == null || p.grudgeFrom < p.exitTime);
    }
  }
  assert.equal(got, n, `${got}/${n} ${JSON.stringify(bySet)}`);
});

test('既有排程不變：讓座俠、下車乘客的抱怨（誰、哪一句、何時）與加入回嗆之前逐種子相同', () => {
  // 指紋在加入回嗆之前（commit 02830f5）用同一段程式算出
  const all = createHash('sha1');
  for (let s = 0; s < 1000; s++) {
    const plan = generatePlan(s);
    const fp = plan.passengers.map((p) => [p.id, p.kind, p.vtype, p.spot, p.violationStart, p.swapAt, p.yieldVictim, p.yieldBy, p.elder, JSON.stringify(p.swap), p.lineBase,
      p.doorSay && (p.doorSay.set ?? 'door') === 'door' ? [p.doorSay.blocker, p.doorSay.station, p.doorSay.line, p.doorSay.t0, p.doorSay.t1] : null]);
    all.update(JSON.stringify([plan.attempts, fp]));
  }
  // 優先席減為兩端各左右一個後重算：讓座俠與被讓座的人刻意改變
  assert.equal(all.digest('hex'), '0f0cbd83cb78c1cd5b5cacf0800d259c0ad35c88');
});
