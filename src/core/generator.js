// 一局的乘客計畫：人流、上下車時刻、違規者與干擾者安排（SPEC §4、§5）。
// 以拒絕取樣產生：每次嘗試用新的子亂數流重跑人流與角色指派，通過 validatePlan 才採用。
import { CONFIG, VTYPES } from './config.js';
import { createRng } from './rng.js';
import { LAST_STATION } from './stations.js';
import { SPOTS, HALF_WIDTH, PLATFORM_X, LANE_OFFSET, doorId } from './layout.js';
import { simulateFlow } from './crowd.js';
import { arrivalTime, departTime, totalDuration, doorSideOf, q } from './schedule.js';

// ---------- 時間線 ----------

function buildTimeline(plan, cfg) {
  const { passengers } = plan;
  const total = totalDuration(cfg);
  const walkOut = (PLATFORM_X - HALF_WIDTH) / cfg.walkSpeed;
  plan.alightDoors = [];
  for (const p of passengers) {
    p.zone = SPOTS[p.spot].zone;
    if (p.boardIndex === 0) { p.enterTime = 0; p.enterDoor = null; p.listFrom = 0; }
    if (p.alightIndex === LAST_STATION) { p.exitTime = total; p.exitDoor = null; p.listUntil = Infinity; }
  }
  for (let k = 1; k < LAST_STATION; k++) {
    const side = doorSideOf(k);
    const D = arrivalTime(k, cfg);
    const group = (list) => {
      const m = new Map();
      for (const p of list) {
        const d = doorId(side, p.zone);
        if (!m.has(d)) m.set(d, []);
        m.get(d).push(p);
      }
      return m;
    };
    const alight = group(passengers.filter((p) => p.alightIndex === k));
    const doors = {};
    for (const [d, list] of alight) {
      doors[d] = list.map((p) => p.id);
      list.forEach((p, i) => {
        p.exitDoor = d;
        p.exitTime = q(D + 0.4 + ((i + 0.5) * 2.0) / list.length);
        p.listUntil = q(p.exitTime + walkOut);
      });
    }
    plan.alightDoors[k] = doors;
    for (const [d, list] of group(passengers.filter((p) => p.boardIndex === k))) {
      list.forEach((p, i) => {
        p.enterDoor = d;
        p.enterTime = q(D + 2.9 + ((i + 0.5) * 1.5) / list.length);
        p.listFrom = q(D + cfg.dwellPhases.alightEnd);
      });
    }
  }
  // 車上人數的階梯函數：times[i] 起人數為 values[i]
  const deltas = [];
  for (const p of passengers) {
    if (p.boardIndex > 0) deltas.push([p.enterTime, 1]);
    if (p.alightIndex < LAST_STATION) deltas.push([p.exitTime, -1]);
  }
  deltas.sort((a, b) => a[0] - b[0]);
  const times = [0];
  const values = [passengers.filter((p) => p.boardIndex === 0).length];
  for (const [t, d] of deltas) {
    if (t === times[times.length - 1]) values[values.length - 1] += d;
    else { times.push(t); values.push(values[values.length - 1] + d); }
  }
  plan.occupancy = { times, values };
  const runs = [];
  const orange = cfg.lightThresholds[1];
  for (let i = 0; i < times.length; i++) {
    const end = i + 1 < times.length ? times[i + 1] : total;
    if (values[i] < orange) continue;
    const last = runs[runs.length - 1];
    if (last && last[1] === times[i]) last[1] = end;
    else runs.push([times[i], end]);
  }
  plan.orangeRuns = runs;
}

export function occupancyAt(plan, t) {
  const { times, values } = plan.occupancy;
  let lo = 0, hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid] <= t) lo = mid; else hi = mid - 1;
  }
  return values[lo];
}

/** t 所在的橘燈以上連續區間的起點；不在橘燈以上時回傳 null。 */
export function orangeSince(plan, t) {
  for (const [s, e] of plan.orangeRuns) if (t >= s && t < e) return s;
  return null;
}

// ---------- 違規成立區間（以「完全沒人被抓」的時間線計算） ----------

/** 他在車上期間「他那一側開門」的站（上車站與下車站不算）。擋門違規每次都成立，不論有沒有人上下車。 */
function doorOpenDwells(p, door) {
  const out = [];
  for (let k = p.boardIndex + 1; k < p.alightIndex; k++) if (doorSideOf(k) === door[0]) out.push(k);
  return out;
}

export function violationIntervals(plan, p, cfg = CONFIG) {
  if (p.kind !== 'violator') return [];
  switch (p.vtype) {
    case 'backpack':
      return plan.orangeRuns
        .map(([s, e]) => [Math.max(s, p.enterTime), Math.min(e, p.exitTime)])
        .filter(([s, e]) => e > s);
    case 'drama':
    case 'gum':
      return p.violationStart < p.exitTime ? [[p.violationStart, p.exitTime]] : [];
    case 'door':
      return doorOpenDwells(p, p.door).map((k) => {
        const D = arrivalTime(k, cfg);
        return [q(D + cfg.dwellPhases.openEnd), q(D + cfg.dwellDuration)];
      });
    default:
      return [];
  }
}

export function maxConcurrent(intervals) {
  const ev = [];
  for (const [s, e] of intervals) { ev.push([s, 1]); ev.push([e, -1]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]); // 同一時刻先結束再開始（半開區間）
  let cur = 0, max = 0;
  for (const [, d] of ev) { cur += d; if (cur > max) max = cur; }
  return max;
}

// ---------- 角色指派 ----------

function assignRoles(plan, rng, cfg) {
  const ps = plan.passengers;
  const spotUsers = new Map();
  for (const p of ps) {
    if (!spotUsers.has(p.spot)) spotUsers.set(p.spot, []);
    spotUsers.get(p.spot).push(p);
  }
  const overlaps = (a, b) => a.boardIndex < b.alightIndex && b.boardIndex < a.alightIndex;
  const spotFree = (spotId, p) => (spotUsers.get(spotId) || []).every((o) => o === p || !overlaps(o, p));
  const moveSpot = (p, spotId) => {
    if (p.spot === spotId) return;
    const old = spotUsers.get(p.spot);
    old.splice(old.indexOf(p), 1);
    if (!spotUsers.has(spotId)) spotUsers.set(spotId, []);
    spotUsers.get(spotId).push(p);
    if (SPOTS[spotId].zone !== p.zone) throw new Error('zone changed');
    p.spot = spotId;
  };
  const doorRoles = [];
  const doorFree = (door, p) => doorRoles.every((o) => o.door !== door || !overlaps(o, p));
  const freeSpotOf = (p, filter) => {
    if (filter(SPOTS[p.spot])) return p.spot;
    const opts = SPOTS.filter((s) => s.zone === p.zone && filter(s) && spotFree(s.id, p));
    return opts.length ? rng.pick(opts).id : null;
  };
  const taken = new Set();
  const all = [];
  const fits = (iv) => iv.length > 0 && maxConcurrent(all.concat(iv)) <= cfg.maxConcurrent;
  const ride = (p) => p.alightIndex - p.boardIndex;
  const commit = (p, iv) => { taken.add(p.id); all.push(...iv); p.intervals = iv; };
  const pickStart = (p) => {
    const max = Math.min(cfg.startAfterStations[1], ride(p));
    const seg = p.boardIndex + rng.int(cfg.startAfterStations[0], max) - 1;
    return q(departTime(seg, cfg) + rng.range(...cfg.startOffsetInSegment));
  };

  const want = {};
  for (const v of VTYPES) want[v] = rng.int(...cfg.violatorsPerType);

  // 開局違規者：t=0 就在玩家前方外放短劇（spot 已在 pickOpener 指定）
  const opener = ps.find((p) => p.opener);
  if (!opener) return false;
  Object.assign(opener, { kind: 'violator', vtype: 'drama', violationStart: 0 });
  commit(opener, violationIntervals(plan, opener, cfg));

  // 擋門：最受限，先排
  let got = 0;
  for (const p of rng.shuffle(ps)) {
    if (got >= want.door) break;
    if (taken.has(p.id) || ride(p) < cfg.doorRide[0] || ride(p) > cfg.doorRide[1]) continue;
    for (const side of rng.shuffle(['L', 'R'])) {
      const door = doorId(side, p.zone);
      if (doorOpenDwells(p, door).length < cfg.doorMinBlocks || !doorFree(door, p)) continue;
      const spot = freeSpotOf(p, (s) => s.type === 'doorMid' && s.door === door);
      if (spot == null) continue;
      Object.assign(p, { kind: 'violator', vtype: 'door', door });
      const iv = violationIntervals(plan, p, cfg);
      if (!fits(iv)) { Object.assign(p, { kind: 'normal', vtype: null, door: null }); continue; }
      moveSpot(p, spot);
      doorRoles.push(p);
      commit(p, iv);
      got++;
      break;
    }
  }
  if (got < want.door) return false;

  // 背包：R04–R10 上車，坐過 R05–R11 開出的橘燈區間
  got = 0;
  const [bb0, bb1] = cfg.backpackBoardRange;
  const [sg0, sg1] = cfg.backpackSegmentRange;
  for (const p of rng.shuffle(ps)) {
    if (got >= want.backpack) break;
    if (taken.has(p.id) || p.boardIndex < bb0 || p.boardIndex > bb1) continue;
    let orangeSeg = false;
    for (let k = Math.max(p.boardIndex, sg0); k <= Math.min(p.alightIndex - 1, sg1); k++) {
      if (plan.stationOccupancy[k] >= cfg.lightThresholds[1]) orangeSeg = true;
    }
    if (!orangeSeg) continue;
    const spot = freeSpotOf(p, (s) => s.type === 'aisle');
    if (spot == null) continue;
    Object.assign(p, { kind: 'violator', vtype: 'backpack' });
    const iv = violationIntervals(plan, p, cfg);
    if (!fits(iv)) { Object.assign(p, { kind: 'normal', vtype: null }); continue; }
    moveSpot(p, spot);
    p.bag = 'back';
    commit(p, iv);
    got++;
  }
  if (got < want.backpack) return false;

  // 口香糖、短劇：上車後第 1–3 段之內開始違規
  for (const vtype of ['gum', 'drama']) {
    got = ps.filter((p) => taken.has(p.id) && p.vtype === vtype).length; // 開局違規者已算進短劇配額
    for (const p of rng.shuffle(ps)) {
      if (got >= want[vtype]) break;
      if (taken.has(p.id) || ride(p) < 1) continue;
      Object.assign(p, { kind: 'violator', vtype, violationStart: pickStart(p) });
      const iv = violationIntervals(plan, p, cfg);
      if (!fits(iv)) { Object.assign(p, { kind: 'normal', vtype: null, violationStart: null }); continue; }
      commit(p, iv);
      got++;
    }
    if (got < want[vtype]) return false;
  }

  // 干擾者
  for (const vtype of VTYPES) {
    const n = rng.int(...cfg.decoysPerType);
    got = 0;
    for (const p of rng.shuffle(ps)) {
      if (got >= n) break;
      if (taken.has(p.id) || ride(p) < 1) continue;
      if (vtype === 'door') {
        const dwells = { L: 0, R: 0 };
        for (let k = p.boardIndex + 1; k < p.alightIndex; k++) dwells[doorSideOf(k)]++;
        const side = dwells.L >= dwells.R ? 'L' : 'R';
        if (!dwells[side]) continue;
        const door = doorId(side, p.zone);
        if (!doorFree(door, p)) continue;
        const spot = freeSpotOf(p, (s) => s.type === 'door' && s.door === door);
        if (spot == null) continue;
        moveSpot(p, spot);
        p.door = door;
        doorRoles.push(p);
      } else if (vtype === 'backpack') {
        p.bag = rng.chance(0.5) ? 'front' : 'hand';
      } else {
        p.behaviorStart = pickStart(p);
      }
      Object.assign(p, { kind: 'decoy', vtype });
      taken.add(p.id);
      got++;
    }
    if (got < n) return false;
  }

  // 擋門角色在自己那側開門時的退出時刻（干擾者每次都退；違規者被打對後才退）
  for (const p of doorRoles) {
    p.stepOuts = [];
    for (let k = p.boardIndex + 1; k < p.alightIndex; k++) {
      if (doorSideOf(k) === p.door[0]) p.stepOuts.push({ station: k, start: q(arrivalTime(k, cfg) + rng.range(0.3, 0.8)) });
    }
  }

  // 擋門違規者站在門中線：他在車上期間經過那扇門的人，左右交替從他兩側擠過
  for (const p of doorRoles) {
    if (p.kind !== 'violator') continue;
    for (const k of doorOpenDwells(p, p.door)) {
      const through = ps.filter((o) => o !== p && ((o.alightIndex === k && o.exitDoor === p.door) || (o.boardIndex === k && o.enterDoor === p.door)));
      through.sort((a, b) => (a.alightIndex === k ? a.exitTime : a.enterTime) - (b.alightIndex === k ? b.exitTime : b.enterTime));
      through.forEach((o, i) => { o[o.alightIndex === k ? 'exitLane' : 'enterLane'] = i % 2 ? LANE_OFFSET : -LANE_OFFSET; });
    }
  }
  return true;
}

/** 開局違規者：開局就在車上、站著、坐到 R05–R08 的人，搬到玩家起點正前方的 opener 站位。 */
function pickOpener(passengers, rng, cfg) {
  const [a0, a1] = cfg.openerAlightRange;
  const spot = SPOTS.find((s) => s.type === 'opener');
  const cands = passengers.filter((p) => p.boardIndex === 0 && p.alightIndex >= a0 && p.alightIndex <= a1 && SPOTS[p.spot].type !== 'seat');
  if (!cands.length) return false;
  const p = rng.pick(cands);
  p.spot = spot.id;
  p.opener = true;
  return true;
}

// ---------- 驗證 ----------

export function validatePlan(plan, cfg = CONFIG) {
  const errors = [];
  const ps = plan.passengers;
  const perType = {}, decoys = {};
  for (const v of VTYPES) { perType[v] = 0; decoys[v] = 0; }
  const all = [];
  for (const p of ps) {
    if (p.kind === 'decoy') decoys[p.vtype]++;
    if (p.kind !== 'violator') continue;
    const iv = violationIntervals(plan, p, cfg);
    if (iv.length) perType[p.vtype]++;
    else errors.push(`#${p.id} ${p.vtype} 從未成立`);
    all.push(...iv);
    if (p.vtype === 'backpack') {
      if (p.boardIndex < cfg.backpackBoardRange[0] || p.boardIndex > cfg.backpackBoardRange[1]) errors.push(`#${p.id} 背包上車站`);
      let ok = false;
      for (let k = Math.max(p.boardIndex, cfg.backpackSegmentRange[0]); k <= Math.min(p.alightIndex - 1, cfg.backpackSegmentRange[1]); k++) {
        if (plan.stationOccupancy[k] >= cfg.lightThresholds[1]) ok = true;
      }
      if (!ok) errors.push(`#${p.id} 背包沒坐過橘燈區間`);
    }
    if (p.vtype === 'door') {
      const n = doorOpenDwells(p, p.door).length;
      if (n < cfg.doorMinBlocks) errors.push(`#${p.id} 他那側開門只有 ${n} 次`);
      if (SPOTS[p.spot].type !== 'doorMid' || SPOTS[p.spot].door !== p.door) errors.push(`#${p.id} 不在門口中線`);
    }
    if (p.opener) {
      if (p.vtype !== 'drama' || p.violationStart !== 0 || p.boardIndex !== 0 || p.alightIndex < cfg.openerAlightRange[0]) errors.push(`#${p.id} 開局違規者不合法`);
    } else if (p.vtype === 'drama' || p.vtype === 'gum') {
      const lo = departTime(p.boardIndex, cfg);
      const hi = departTime(Math.min(p.boardIndex + cfg.startAfterStations[1] - 1, LAST_STATION - 1), cfg) + cfg.segmentDuration;
      if (!(p.violationStart > p.enterTime && p.violationStart >= lo && p.violationStart < hi && p.violationStart < p.exitTime)) errors.push(`#${p.id} 違規起點不合法`);
    }
  }
  const total = Object.values(perType).reduce((a, b) => a + b, 0);
  for (const v of VTYPES) {
    if (perType[v] < cfg.violatorsPerType[0] || perType[v] > cfg.violatorsPerType[1]) errors.push(`${v} 成立 ${perType[v]} 人`);
    if (decoys[v] < cfg.decoysPerType[0] || decoys[v] > cfg.decoysPerType[1]) errors.push(`${v} 干擾者 ${decoys[v]} 人`);
  }
  if (ps.filter((p) => p.opener && p.kind === 'violator').length !== 1) errors.push('開局違規者不是恰好 1 位');
  if (total < cfg.violatorsTotal[0] || total > cfg.violatorsTotal[1]) errors.push(`違規者共 ${total}`);
  const conc = maxConcurrent(all);
  if (conc > cfg.maxConcurrent) errors.push(`同時違規 ${conc}`);
  for (const v of plan.occupancy.values) if (v < 0 || v > cfg.capacity) errors.push(`人數 ${v} 越界`);
  return { ok: errors.length === 0, errors, stats: { perType, decoys, total, maxConcurrent: conc } };
}

// ---------- 入口 ----------

export function generatePlan(seed, cfg = CONFIG) {
  for (let attempt = 1; attempt <= cfg.maxAttempts; attempt++) {
    const rng = createRng(seed, `plan-${attempt}`);
    const flow = simulateFlow(rng, cfg);
    const plan = {
      seed,
      attempts: attempt,
      targets: flow.targets,
      stationOccupancy: flow.actual,
      passengers: flow.trips.map((t) => ({
        ...t,
        kind: 'normal', vtype: null, door: null, bag: null,
        violationStart: null, behaviorStart: null, stepOuts: [], intervals: [], opener: false, enterLane: 0, exitLane: 0,
        facing: rng.range(0, Math.PI * 2),
        usesPhone: rng.chance(cfg.phoneChance),
      })),
    };
    if (!pickOpener(plan.passengers, rng, cfg)) continue;
    buildTimeline(plan, cfg);
    if (!assignRoles(plan, rng, cfg)) continue;
    const check = validatePlan(plan, cfg);
    if (!check.ok) continue;
    plan.stats = check.stats;
    return plan;
  }
  throw new Error(`generatePlan(${seed})：${cfg.maxAttempts} 次嘗試都無法滿足限制`);
}
