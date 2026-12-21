import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isViolating, judgeCallOut, computeResults, titleFor } from '../src/core/rules.js';

const backpacker = { id: 1, kind: 'violator', vtype: 'backpack', enterTime: 0, exitTime: 100, corrected: false };

test('背包判定：車上 23 人唸「請手提背包」算亂唸、24 人唸對；唸錯句子算亂唸', () => {
  assert.equal(isViolating(backpacker, { time: 10, occupancy: 23 }), false);
  assert.equal(isViolating(backpacker, { time: 10, occupancy: 24 }), true);
  assert.deepEqual(judgeCallOut(backpacker, 'backpack', { time: 10, occupancy: 23 }), { right: false, bonus: 0 });
  assert.deepEqual(judgeCallOut(backpacker, 'backpack', { time: 10, occupancy: 24, orangeSince: 0 }), { right: true, bonus: 0 });
  assert.deepEqual(judgeCallOut(backpacker, 'backpack', { time: 10, occupancy: 24, orangeSince: 9 }), { right: true, bonus: 50 });
  for (const wrong of ['drama', 'door', 'gum', 'yield']) assert.equal(judgeCallOut(backpacker, wrong, { time: 10, occupancy: 40 }).right, false, wrong);
});

test('改正後就是合法乘客', () => {
  assert.equal(isViolating({ ...backpacker, corrected: true }, { time: 10, occupancy: 40 }), false);
});

test('干擾者與一般乘客永遠不算違規', () => {
  assert.equal(isViolating({ ...backpacker, kind: 'decoy' }, { time: 10, occupancy: 40 }), false);
  assert.equal(isViolating({ ...backpacker, kind: 'normal', vtype: null }, { time: 10, occupancy: 40 }), false);
});

test('漏網分母：從未成立過的違規者不算進分母', () => {
  const ps = [
    { kind: 'violator', vtype: 'backpack', intervals: [], corrected: false },
    { kind: 'violator', vtype: 'backpack', intervals: [[50, 80]], corrected: false },
    { kind: 'violator', vtype: 'gum', intervals: [[10, 20]], corrected: true },
    { kind: 'violator', vtype: 'drama', intervals: [[500, 520]], corrected: false },
  ];
  const r = computeResults({ passengers: ps, time: 600, score: 100, wrongSlaps: 0, wrongCalls: 0, ending: 'normal' });
  assert.deepEqual(r.backpack, { caught: 0, missed: 1, denominator: 1 });
  assert.equal(r.denominator, 3);
  assert.equal(r.caught, 1);
  // 中途結束時，還沒成立的人也不算
  const mid = computeResults({ passengers: ps, time: 100, score: 0, wrongSlaps: 3, wrongCalls: 0, ending: 'A' });
  assert.equal(mid.denominator, 2);
  assert.equal(mid.title, null);
});

test('稱號門檻 90/70/40', () => {
  assert.equal(titleFor(1), '紅線判官');
  assert.equal(titleFor(0.9), '紅線判官');
  assert.equal(titleFor(0.89), '捷運糾察隊長');
  assert.equal(titleFor(0.7), '捷運糾察隊長');
  assert.equal(titleFor(0.4), '熱心乘客');
  assert.equal(titleFor(0.39), '冷漠路人');
});
