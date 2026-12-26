// 唸人（配合／嗆聲／亂唸）與巴掌（SPEC §6，2026-12-20 取代拍肩）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CONFIG } from '../src/core/config.js';
import { createGame } from '../src/core/game.js';
import { generatePlan } from '../src/core/generator.js';
import { callOutRoll } from '../src/core/rules.js';

const stepTo = (g, t) => { if (t > g.state.time) g.step(t - g.state.time); assert.ok(Math.abs(g.state.time - t) < 1e-6); };
/** 開局違規者（外放短劇，0 s 起違規） */
const openerOf = (g) => g.plan.passengers.find((p) => p.opener);
/** 找一個種子：開局違規者第 attempt 次唸對的結果是 want（true＝配合） */
function seedWhere(...wants) {
  for (let seed = 1; seed < 500; seed++) {
    const id = openerOf(createGame({ seed })).id;
    if (wants.every((w, i) => callOutRoll(seed, id, i) === w)) return seed;
  }
  throw new Error('找不到種子');
}

test('唸人結果：同種子同人同次數固定；10,000 次擲骰配合約 70%', () => {
  let comply = 0, n = 0;
  for (let seed = 0; seed < 200; seed++) for (let id = 0; id < 10; id++) for (let a = 0; a < 5; a++) {
    const r = callOutRoll(seed, id, a);
    assert.equal(r, callOutRoll(seed, id, a));
    comply += r; n++;
  }
  assert.equal(n, 10000);
  const ratio = comply / n;
  if (process.env.CALLOUT_STATS) console.log({ comply, n, ratio });
  assert.ok(ratio >= 0.68 && ratio <= 0.72, `配合比例 ${ratio}`);
  // 遊戲裡的結果也一樣：同種子兩局唸同一人，結果相同
  const seed = 11, run = () => { const g = createGame({ seed }); g.step(0.5); return g.callOut(openerOf(g).id, 'drama', 1).result; };
  assert.equal(run(), run());
  assert.equal(run(), callOutRoll(seed, openerOf(createGame({ seed })).id, 0) ? 'comply' : 'defy');
});

test('唸人不動生成器：加入唸人前後 1,000 個種子的整份排程指紋相同', () => {
  // 指紋用 commit 960b86f（加入唸人之前）的 generatePlan 算出；優先席減為兩端各左右一個後重算（讓座俠排程刻意改變）。涵蓋每位乘客的角色、站位、上下車與違規時刻、抱怨與回嗆
  const all = createHash('sha1');
  for (let s = 0; s < 1000; s++) {
    const plan = generatePlan(s);
    all.update(JSON.stringify([plan.attempts, plan.yieldTry, plan.passengers.map((p) => [p.id, p.kind, p.vtype, p.spot, p.enterTime, p.exitTime,
      p.violationStart, p.swapAt, JSON.stringify(p.intervals), JSON.stringify(p.doorSay ?? null), JSON.stringify(p.retorts ?? null)])]));
  }
  assert.equal(all.digest('hex'), 'e96a0261470fdfdc4a41a59f38271adbd7f097bd');
});

test('距離與目標：唸人 2.0 m、巴掌 1.2 m；沒有目標或太遠不計任何次數', () => {
  const g = createGame({ seed: 3 });
  g.step(1);
  const id = openerOf(g).id;
  assert.equal(g.callOut(id, 'drama', 2.01).reason, 'far');
  assert.equal(g.callOut(9999, 'drama', 1).reason, 'none');
  assert.equal(g.callOut(id, 'nope', 1).reason, 'option');
  assert.equal(g.slap(id, 1.21).reason, 'far');
  assert.equal(g.slap(null, 0).reason, 'none');
  assert.equal(g.state.callOuts + g.state.wrongCalls + g.state.wrongSlaps + g.state.score, 0);
  assert.deepEqual(CONFIG.callOutOptions.map((o) => o.text), ['請手提背包', '請戴耳機', '請別擋在門口', '請勿飲食', '請別逼人讓座']);
});

test('乖乖配合：+100，違規成立 2 秒內再 +50；做改正動作、記為抓到', () => {
  const seed = seedWhere(true);
  const g = createGame({ seed });
  g.step(1.5); // 開局違規者 0 s 起違規
  const p = openerOf(g);
  const r = g.callOut(p.id, 'drama', 1.9);
  assert.deepEqual([r.result, r.points, r.bonus], ['comply', 150, 50]);
  assert.equal(g.state.score, 150);
  assert.equal(g.state.complied, 1);
  assert.equal(g.state.caught.drama, 1);
  g.step(0.1);
  assert.equal(g.passengers.find((x) => x.id === p.id).look.phone, 'buds', '改正：插上耳機');
  assert.equal(p.slapped, false, '配合的人沒挨巴掌');
  const ev = g.drainEvents().map((e) => e.type);
  assert.ok(ev.includes('callOut') && ev.includes('comply') && ev.includes('corrected'));
  // 超過 2 s：只有 +100
  const g2 = createGame({ seed });
  g2.step(2.5);
  assert.equal(g2.callOut(p.id, 'drama', 1).points, 100);
});

test('嗆聲 → 3 秒內打：+150、抓到、改正；嗆聲時轉過來、頭上「不爽打我啊」', () => {
  const seed = seedWhere(false);
  const g = createGame({ seed });
  g.step(1);
  const p = openerOf(g);
  const r = g.callOut(p.id, 'drama', 1);
  assert.deepEqual([r.result, r.points], ['defy', 0]);
  assert.equal(g.state.score, 0);
  assert.deepEqual(g.state.taunting, [p.id]);
  assert.equal(g.state.taunt.left, 3);
  const me = g.passengers.find((x) => x.id === p.id);
  assert.equal(me.look.taunt, true);
  assert.equal(me.turned, true);
  assert.deepEqual([me.look.say.set, me.look.say.text], ['taunt', '不爽打我啊']);
  assert.equal(g.callOut(p.id, 'drama', 1).reason, 'taunting', '嗆聲中不能再唸');
  g.step(2.9);
  assert.equal(g.passengers.find((x) => x.id === p.id).look.say.text, '不爽打我啊', '窗口內一直顯示');
  const s = g.slap(p.id, 1.1);
  assert.deepEqual([s.correct, s.points], [true, 150]);
  assert.equal(g.state.score, 150);
  assert.equal(g.state.tauntSlaps, 1);
  assert.equal(g.state.caught.drama, 1);
  assert.equal(g.state.taunt, null);
  g.step(0.1);
  const after = g.passengers.find((x) => x.id === p.id);
  assert.equal(after.look.phone, 'buds');
  assert.equal(after.look.say, null);
  const ev = g.drainEvents().map((e) => e.type);
  assert.ok(ev.includes('taunt') && ev.includes('slapOk') && ev.includes('corrected'));
  const res = g.results();
  assert.deepEqual([res.callOuts, res.complied, res.tauntSlaps, res.caught], [1, 0, 1, 1]);
});

test('嗆聲窗口結束沒打：繼續違規、打他算打錯；可以再唸一次（第 2 次擲骰）', () => {
  const seed = seedWhere(false, true);
  const g = createGame({ seed });
  g.step(1);
  const p = openerOf(g);
  assert.equal(g.callOut(p.id, 'drama', 1).result, 'defy');
  g.step(3);
  assert.equal(g.state.taunt, null);
  assert.ok(g.drainEvents().some((e) => e.type === 'tauntEnd' && e.id === p.id && e.reason === 'expired'));
  const me = g.passengers.find((x) => x.id === p.id);
  assert.equal(me.look.phone, 'loud', '繼續外放');
  assert.equal(me.look.taunt, false);
  // 窗口結束後才打：打錯
  const g2 = createGame({ seed });
  g2.step(1); g2.callOut(p.id, 'drama', 1); g2.step(3.01);
  assert.equal(g2.slap(p.id, 1).points, -150);
  // 再唸一次：attempt 1 → 配合（已過 2 s，+100）
  const r = g.callOut(p.id, 'drama', 1);
  assert.deepEqual([r.result, r.points], ['comply', 100]);
  assert.equal(g.state.callOuts, 2);
});

test('嗆聲中違規剛好結束：窗口提早結束，之後打算打錯', () => {
  // 讓座俠：嗆聲時離讓座只剩 1 s，讓座那一刻違規結束
  let found = 0;
  for (let seed = 1; seed < 400 && found < 3; seed++) {
    const g = createGame({ seed, config: { complyChance: 0 } });
    const h = g.plan.passengers.find((p) => p.kind === 'violator' && p.vtype === 'yield' && p.swapAt < 500);
    if (!h) continue;
    found++;
    stepTo(g, h.swapAt - 1);
    assert.equal(g.callOut(h.id, 'yield', 1).result, 'defy');
    g.step(1.2);
    assert.equal(g.state.taunt, null, '讓座那一刻窗口結束');
    assert.ok(g.drainEvents().some((e) => e.type === 'tauntEnd' && e.id === h.id && e.reason === 'stopped'));
    assert.equal(g.slap(h.id, 1).correct, false);
  }
  assert.equal(found, 3);
});

test('直接打還沒唸過的違規者：打錯 −150，不算抓到', () => {
  const g = createGame({ seed: 2 });
  g.step(1);
  const p = openerOf(g);
  const r = g.slap(p.id, 1);
  assert.deepEqual([r.ok, r.correct, r.points], [true, false, -150]);
  assert.equal(g.state.wrongSlaps, 1);
  assert.equal(g.state.caught.drama, 0);
  assert.equal(g.passengers.find((x) => x.id === p.id).look.phone, 'loud');
});

test('亂唸：唸錯句子、唸一般乘客、唸干擾者都算；對方「蛤？」轉過來、不扣分；過一下就收', () => {
  const g = createGame({ seed: 6 });
  g.step(1);
  const p = openerOf(g);
  for (const wrong of ['backpack', 'door', 'gum', 'yield']) assert.equal(g.callOut(p.id, wrong, 1).result, 'wrong', wrong);
  const me = g.passengers.find((x) => x.id === p.id);
  assert.deepEqual([me.look.huh, me.turned, me.look.say.text], [true, true, '蛤？']);
  const innocent = g.passengers.find((x) => x.kind === 'normal');
  assert.equal(g.callOut(innocent.id, 'backpack', 1).result, 'wrong');
  g.step(30);
  const decoy = g.passengers.find((x) => x.kind === 'decoy' && g.state.time >= x.enterTime);
  assert.equal(g.callOut(decoy.id, decoy.vtype, 1).result, 'wrong', `干擾者 ${decoy.vtype}`);
  assert.equal(g.state.wrongCalls, 6);
  assert.equal(g.state.score, 0);
  assert.ok(g.drainEvents().filter((e) => e.type === 'wrongCall').length === 6);
  g.step(CONFIG.huhDuration);
  assert.equal(g.passengers.find((x) => x.id === decoy.id).look.huh, false);
});
