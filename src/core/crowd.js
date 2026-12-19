// 擁擠曲線與上下車人流（SPEC §4）。
import { CONFIG } from './config.js';
import { LAST_STATION, turnoverRate } from './stations.js';
import { SPOTS } from './layout.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** 基準人數 ±perturb 擾動後的各站開出目標人數（索引 0..24）。 */
export function perturbTargets(rng, cfg = CONFIG) {
  return cfg.baseOccupancy.map((b) => clamp(Math.round(b * (1 + rng.range(-cfg.perturb, cfg.perturb))), 0, cfg.capacity));
}

export function lightOf(occupancy, cfg = CONFIG) {
  const [y, o, r] = cfg.lightThresholds;
  if (occupancy >= r) return 'r';
  if (occupancy >= o) return 'o';
  if (occupancy >= y) return 'y';
  return 'g';
}

function pickSpot(rng, used, cfg) {
  const free = (type) => SPOTS.filter((s) => s.type === type && !used.has(s.id));
  const seats = free('seat');
  const aisle = free('aisle');
  let pool;
  if (seats.length && (rng.chance(cfg.seatChance) || !aisle.length)) pool = seats;
  else if (aisle.length) pool = aisle;
  else pool = free('door');
  return rng.pick(pool).id;
}

/**
 * 逐站模擬上下車。每位乘客坐 rideMin–rideMax 站（R27 上車者只坐 1 站）。
 * 開局就在車上的人視為在更早的站上車（virtualBoard < 0），所以 R04 就能下車。
 * 回傳 trips：{ id, boardIndex, alightIndex, virtualBoard, spot }，alightIndex = 25 表示坐到淡水。
 */
export function simulateFlow(rng, cfg = CONFIG) {
  const targets = perturbTargets(rng, cfg);
  const trips = [];
  const used = new Set();
  let onboard = [];
  const board = (k) => {
    const spot = pickSpot(rng, used, cfg);
    used.add(spot);
    const t = { id: trips.length, boardIndex: k, alightIndex: LAST_STATION, virtualBoard: k === 0 ? -rng.int(1, 3) : k, spot };
    trips.push(t);
    onboard.push(t);
  };
  for (let i = 0; i < targets[0]; i++) board(0);
  const actual = [onboard.length];
  for (let k = 1; k < LAST_STATION; k++) {
    const cur = onboard.length;
    const ride = (t) => k - t.virtualBoard;
    const forced = onboard.filter((t) => ride(t) >= cfg.rideMax);
    const eligible = onboard.filter((t) => ride(t) >= cfg.rideMin && ride(t) < cfg.rideMax);
    let want = Math.max(forced.length, Math.round(turnoverRate(k, cfg) * cur), cur - targets[k]);
    want = Math.min(want, forced.length + eligible.length);
    const alight = new Set([...forced, ...rng.shuffle(eligible).slice(0, want - forced.length)]);
    for (const t of alight) { t.alightIndex = k; used.delete(t.spot); }
    onboard = onboard.filter((t) => !alight.has(t));
    const after = onboard.length;
    const boardN = clamp(targets[k] - after, 0, cfg.capacity - after);
    for (let i = 0; i < boardN; i++) board(k);
    actual.push(onboard.length);
  }
  return { targets, actual, trips };
}
