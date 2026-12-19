import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/core/config.js';
import { STATIONS } from '../src/core/stations.js';
import { arrivalTime, totalDuration, phaseAt, scheduleEvents } from '../src/core/schedule.js';

test('時間表：25 段 + 24 次停靠 = 600 s', () => {
  assert.equal(STATIONS.length, 26);
  assert.equal(totalDuration(), 600);
  assert.equal(25 * CONFIG.segmentDuration + 24 * CONFIG.dwellDuration, 600);
  assert.equal(scheduleEvents().filter((e) => e.type === 'doorOpen').length, 24);
  assert.equal(scheduleEvents().filter((e) => e.type === 'depart').length, 25);
});

test('開門側：R07、R23–R27 右側，其餘中途站左側，起訖站不開門', () => {
  const right = STATIONS.filter((s) => s.doorSide === 'R').map((s) => s.code);
  assert.deepEqual(right, ['R07', 'R23', 'R24', 'R25', 'R26', 'R27']);
  assert.equal(STATIONS[0].doorSide, null);
  assert.equal(STATIONS[25].doorSide, null);
  assert.equal(STATIONS.slice(1, 25).filter((s) => s.doorSide === 'L').length, 18);
});

test('phaseAt：行駛、停靠、結束的切換點', () => {
  assert.equal(phaseAt(0).phase, 'run');
  assert.equal(phaseAt(19.199).phase, 'run');
  const d = phaseAt(19.2);
  assert.equal(d.phase, 'dwell');
  assert.equal(d.stationIndex, 1);
  assert.equal(d.doorSide, 'L');
  assert.equal(phaseAt(19.2 + 2.5).dwellT, 2.5);
  assert.equal(phaseAt(24.2).phase, 'run');
  assert.equal(phaseAt(24.2).segmentIndex, 1);
  assert.equal(phaseAt(arrivalTime(4) + 1).doorSide, 'R');
  assert.equal(phaseAt(599.999).phase, 'run');
  assert.equal(phaseAt(600).phase, 'ended');
});
