import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/core/config.js';
import { createRng } from '../src/core/rng.js';
import { simulateFlow, lightOf } from '../src/core/crowd.js';

test('燈號門檻 12/24/36', () => {
  assert.deepEqual([0, 11, 12, 23, 24, 35, 36, 48].map((n) => lightOf(n)), ['g', 'g', 'y', 'y', 'o', 'o', 'r', 'r']);
});

test('擁擠曲線：擾動 1,000 次都在 0–48，且 R05–R11 至少 5 站橘燈以上', () => {
  for (let s = 0; s < 1000; s++) {
    const { targets, actual, trips } = simulateFlow(createRng(s, 'crowd'));
    for (let k = 0; k < targets.length; k++) {
      assert.ok(targets[k] >= 0 && targets[k] <= CONFIG.capacity);
      assert.ok(actual[k] >= 0 && actual[k] <= CONFIG.capacity, `seed ${s} R${k + 3}=${actual[k]}`);
      const lo = Math.round(CONFIG.baseOccupancy[k] * 0.85) - 1;
      const hi = Math.round(CONFIG.baseOccupancy[k] * 1.15) + 1;
      assert.ok(targets[k] >= lo && targets[k] <= hi);
    }
    const orange = actual.slice(2, 9).filter((n) => n >= 24).length;
    assert.ok(orange >= 5, `seed ${s} orange=${orange}`);
    for (const t of trips) {
      const ride = t.alightIndex - t.virtualBoard;
      if (t.boardIndex === 24) assert.equal(t.alightIndex, 25);
      else if (t.alightIndex < 25) assert.ok(ride >= CONFIG.rideMin && ride <= CONFIG.rideMax, `ride ${ride}`);
      else assert.ok(ride >= 1 && ride <= CONFIG.rideMax);
    }
  }
});
