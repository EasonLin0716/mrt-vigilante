// 讓座俠的「喂」計分（SPEC §6、§10 讓座俠判定）：補 yield.test.mjs 沒涵蓋到的分支。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/core/config.js';
import { createGame } from '../src/core/game.js';

// complyChance 1：喂對一定配合；0：喂對一定嗆聲（不碰既有種子的排程，只影響 callOutRoll）
function seedWith(complyChance, pred = () => true) {
  for (let s = 1; s < 400; s++) {
    const g = createGame({ seed: s, config: { complyChance } });
    const h = g.plan.passengers.find((p) => p.kind === 'violator' && p.vtype === 'yield' && p.violationStart < 300 && pred(p, g));
    if (h) return { g, h };
  }
  throw new Error('找不到種子');
}
const onboard = (g, id) => g.passengers.find((p) => p.id === id);
const nagFor = (g, h, sec) => g.step(h.violationStart + sec - g.state.time);

test('碎念超過 2 秒才喂對「請別逼人讓座」：配合 +100、沒有眼明手快加分', () => {
  const { g, h } = seedWith(1);
  nagFor(g, h, 3);
  const before = g.state.score;
  const r = g.callOut(h.id, 'yield', 1);
  assert.equal(r.result, 'comply');
  assert.equal(r.points, CONFIG.pointsComply);
  assert.equal(r.bonus, 0);
  assert.equal(g.state.score - before, 100);
  assert.equal(g.state.caught.yield, 1);
  assert.equal(g.results().yield.caught, 1);
});

test('剛好在 2 秒加分窗口的邊界上：2.0 秒內 +150、超過就 +100', () => {
  const a = seedWith(1); nagFor(a.g, a.h, 2.0);
  assert.equal(a.g.callOut(a.h.id, 'yield', 1).points, 150);
  const b = seedWith(1); nagFor(b.g, b.h, 2.1);
  assert.equal(b.g.callOut(b.h.id, 'yield', 1).points, 100);
});

test('碎念期間喂讓座俠「別的句子」算喂錯：0 分、喂錯次數 +1、不算抓到、他繼續碎念', () => {
  const { g, h } = seedWith(1);
  nagFor(g, h, 1);
  const before = g.state.score;
  for (const option of ['backpack', 'drama', 'door', 'gum']) {
    const r = g.callOut(h.id, option, 1);
    assert.equal(r.result, 'wrong', option);
    assert.equal(r.points, 0, option);
  }
  assert.equal(g.state.score, before);
  assert.equal(g.state.wrongCalls, 4);
  assert.equal(g.state.caught.yield, 0);
  g.step(0.1);
  assert.equal(onboard(g, h.id).look.nagging, true);
});

test('還沒開始碎念時喂「請別逼人讓座」算喂錯', () => {
  const { g, h } = seedWith(1, (p) => p.violationStart > 40);
  g.step(h.violationStart - 2);
  assert.ok(onboard(g, h.id), '他已經在車上');
  const r = g.callOut(h.id, 'yield', 1);
  assert.equal(r.result, 'wrong');
  assert.equal(g.state.caught.yield, 0);
});

test('喂對但他嗆聲：0 分；嗆聲窗口內打他 +150、算抓到、對方不必讓座', () => {
  const { g, h } = seedWith(0);
  const v = h.yieldVictim;
  nagFor(g, h, 1);
  const before = g.state.score;
  const r = g.callOut(h.id, 'yield', 1);
  assert.equal(r.result, 'defy');
  assert.equal(r.points, 0);
  assert.equal(g.state.score, before);
  assert.equal(g.callOut(h.id, 'yield', 1).reason, 'taunting', '嗆聲中不能再喂');
  g.step(1);
  const s = g.slap(h.id, 1);
  assert.equal(s.correct, true);
  assert.equal(s.points, CONFIG.pointsTauntSlap);
  assert.equal(g.state.score - before, 150);
  assert.equal(g.state.caught.yield, 1);
  g.step(h.swapAt - g.state.time + 5);
  assert.equal(onboard(g, v).seated, true, '坐著的人留在座位');
  assert.equal(onboard(g, h.id).seated, false, '讓座俠沒坐下');
});

test('嗆聲窗口過了才打：打錯 −150、不算抓到，他之後還在碎念可以再喂', () => {
  const { g, h } = seedWith(0, (p) => p.swapAt - p.violationStart > CONFIG.tauntWindow + 3);
  nagFor(g, h, 1);
  g.callOut(h.id, 'yield', 1);
  g.step(CONFIG.tauntWindow + 0.2);
  const before = g.state.score;
  const s = g.slap(h.id, 1);
  assert.equal(s.correct, false);
  assert.equal(s.points, CONFIG.pointsWrong);
  assert.equal(g.state.score - before, -150);
  assert.equal(g.state.caught.yield, 0);
});

test('長輩干擾者（安靜的阿伯）不是讓座俠：喂「請別逼人讓座」算喂錯', () => {
  const { g } = seedWith(1);
  const decoy = g.plan.passengers.find((p) => p.kind === 'decoy' && p.elder);
  assert.ok(decoy, '這局有長輩干擾者');
  g.step(Math.max(0.1, decoy.enterTime + 4) - g.state.time);
  const on = onboard(g, decoy.id);
  if (!on) return; // 這位已下車就不測（seedWith 找的是第一個有讓座俠的種子）
  assert.equal(g.callOut(decoy.id, 'yield', 1).result, 'wrong');
});

test('結算：配合與嗆聲後打對都算抓到，分數總和與事件一致', () => {
  const a = seedWith(1); nagFor(a.g, a.h, 0.5);
  a.g.callOut(a.h.id, 'yield', 1);
  const b = seedWith(0); nagFor(b.g, b.h, 0.5);
  b.g.callOut(b.h.id, 'yield', 1); b.g.step(0.5); b.g.slap(b.h.id, 1);
  for (const g of [a.g, b.g]) {
    const ev = g.drainEvents().filter((e) => ['comply', 'slapOk', 'slapWrong'].includes(e.type));
    assert.equal(ev.reduce((t, e) => t + e.points, 0), g.state.score);
    assert.equal(g.results().yield.caught, 1);
  }
});
