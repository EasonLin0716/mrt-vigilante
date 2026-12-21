// 短程版（SPEC §2）：config.endStation = 4 → 在 R07 東門到站時正常結算；排程照全程產生，東門之前與全程逐步相同。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/core/game.js';
import { CONFIG } from '../src/core/config.js';
import { arrivalTime } from '../src/core/schedule.js';

const SHORT = { endStation: CONFIG.shortEndStation };

test('短程版：預設終點仍是淡水；短程在東門到站那一刻正常結算，停在 R07 東門', () => {
  assert.equal(CONFIG.endStation, 25);
  assert.equal(CONFIG.shortEndStation, 4);
  const full = createGame({ seed: 7 });
  assert.equal(full.duration, arrivalTime(25, CONFIG));
  const g = createGame({ seed: 7, config: SHORT });
  const T = arrivalTime(4, CONFIG);
  assert.equal(g.duration, T);
  g.step(T - 0.5);
  assert.equal(g.state.ending, null);
  g.step(1);
  const st = g.state;
  assert.equal(st.ending, 'normal');
  assert.equal(st.phase, 'ended');
  assert.equal(st.time, T);
  assert.equal(st.station.code, 'R07');
  const res = g.results();
  assert.equal(res.ending, 'normal');
  assert.ok(res.title);
  g.step(5); // 結束後不再推進
  assert.equal(g.state.time, T);
});

test('短程版：同一種子在東門之前與全程逐步相同；分母只算東門之前成立過的違規者', () => {
  for (const seed of [1, 2, 3, 11]) {
    const a = createGame({ seed }), b = createGame({ seed, config: SHORT });
    const T = b.duration;
    for (let t = 0; t < T - 0.25; t += 0.25) {
      a.step(0.25); b.step(0.25);
      const sa = a.state, sb = b.state;
      assert.equal(sb.phase, sa.phase);
      assert.equal(sb.occupancy, sa.occupancy);
      assert.deepEqual(b.passengers.map((p) => [p.id, p.pos.x, p.pos.z]), a.passengers.map((p) => [p.id, p.pos.x, p.pos.z]));
    }
    b.step(1);
    const res = b.results();
    const est = b.plan.passengers.filter((p) => p.kind === 'violator' && (p.intervals || []).some(([s]) => s <= T)).length;
    assert.equal(res.denominator, est);
    assert.equal(res.caught, 0);
    assert.ok(res.denominator > 0);
  }
});
