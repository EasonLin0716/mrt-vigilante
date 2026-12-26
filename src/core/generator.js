// 一局的乘客計畫：人流、上下車時刻、違規者與干擾者安排（SPEC §4、§5）。
// 以拒絕取樣產生：每次嘗試用新的子亂數流重跑人流與前四種角色指派，通過 validatePlan(base) 才採用。
// 讓座俠在計畫定案之後才用獨立的子亂數流（`yield-<n>`）安排，不會讓任何一次嘗試被拒絕，所以既有種子的前四種排程完全不變。
import { CONFIG, VTYPES, BASE_VTYPES } from './config.js';
import { createRng } from './rng.js';
import { LAST_STATION } from './stations.js';
import { SPOTS, HALF_WIDTH, PLATFORM_X, LANE_OFFSET, DOOR_Z, doorId, route, sideSign } from './layout.js';
import { simulateFlow } from './crowd.js';
import { arrivalTime, departTime, totalDuration, doorSideOf, phaseAt, q } from './schedule.js';
import { boardPath, alightPath, swapPath, asidePath, pointAt, pathLength, finalSpot } from './motion.js';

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
    case 'yield':
      return p.violationStart < p.swapAt ? [[p.violationStart, p.swapAt]] : [];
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
  for (const v of BASE_VTYPES) want[v] = rng.int(...cfg.violatorsPerType);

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

  // 吃鹹酥雞（gum）、短劇：上車後第 1–3 段之內開始違規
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
  for (const vtype of BASE_VTYPES) {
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

// ---------- 讓座俠（獨立子亂數流，計畫定案後才安排） ----------

const isPriority = (spot, cfg) => spot.type === 'seat' && Math.abs(spot.z) > cfg.priorityZ;
/** 走到自己站位的時刻：開局者 0；上車者 = 穿門 + 車內路線長 / 速度。 */
export const settledAt = (p, cfg = CONFIG) => (p.enterDoor ? p.enterTime + pathLength(boardPath(p).slice(1)) / cfg.walkSpeed : 0);
/** 從 spotId 起身下車的時刻；坐到淡水的人為 Infinity。 */
export const leavesAt = (p, spotId, cfg = CONFIG) => {
  if (!p.exitDoor) return Infinity;
  return p.exitTime - pathLength(alightPath(p, spotId).slice(0, -1)) / cfg.walkSpeed;
};

/**
 * 門神被打對後離開門口（SPEC §6）：at 起從門中線走到附近空著的位置，一直待到下車，再從那裡下車。
 * 確定性、不用亂數（不影響任何排程）：依車內路線長度（route）挑最近的；優先 seatRange 公尺內的一般座位（不坐優先席），
 * 沒有就挑最近的走道站位，再沒有就最近的任一座位。「空著」＝從 at 到他下車（exitTime）為止，沒有任何人（含之後才上車的人、
 * 讓座換位前後兩個位置、這局已經被移走的其他門神 taken）占用那個站位；占用期間保守地取 listFrom（上車者出現在月台上）到 exitTime。
 * 走到位後至少還要留 1 s 才起身下車（從新位置下車的路線較長，起身會早一點）；來不及（例如在他下車那站被打）就回傳 null，留在原地。
 * @param taken [{ spot, from, to }] 這局已經保留的位置
 * @returns { at, to, arrive } 或 null
 */
export function planRelocation(plan, p, at, cfg = CONFIG, taken = []) {
  const v = cfg.walkSpeed, from = SPOTS[p.spot], until = p.exitTime;
  const busy = (id) => taken.some((u) => u.spot === id && u.from < until && at < u.to)
    || plan.passengers.some((o) => o !== p && (o.spot === id || o.swap?.to === id) && (o.listFrom ?? 0) < until && at < o.exitTime);
  const cands = [];
  for (const s of SPOTS) {
    if (!(s.type === 'aisle' || (s.type === 'seat' && !isPriority(s, cfg)))) continue;
    const len = pathLength(route(from, s)), arrive = q(at + len / v);
    if (arrive + 1 > leavesAt(p, s.id, cfg) || busy(s.id)) continue;
    cands.push({ s, len, arrive });
  }
  const best = (list) => list.reduce((a, b) => (!a || b.len < a.len - 1e-9 ? b : a), null);
  const pick = best(cands.filter((c) => c.s.type === 'seat' && c.len <= cfg.relocateSeatRange))
    || best(cands.filter((c) => c.s.type === 'aisle')) || best(cands);
  return pick ? { at, to: pick.s.id, arrive: pick.arrive } : null;
}

/** 站位占用表：spotId → [{ who, from, to }]（站索引半開區間，與 assignRoles 的 overlaps 相同語意）。 */
function spotTable(ps) {
  const m = new Map();
  const add = (spot, who, from, to) => { if (!m.has(spot)) m.set(spot, []); m.get(spot).push({ who, from, to }); };
  for (const p of ps) add(p.spot, p.id, p.boardIndex, p.alightIndex);
  return { m, add, free: (spot, from, to, ignore) => (m.get(spot) || []).every((u) => ignore.includes(u.who) || !(u.from < to && from < u.to)) };
}

/**
 * 讓座俠：把開局後才上車、站在（或改站到）優先席前走道的一般乘客指派為讓座俠。他上車後第 1–3 段開始對坐在優先席的
 * 一般乘客碎念，yieldNag 秒後對方被逼讓座（swapAt），違規在那一刻結束。前置條件見 SPEC §5。
 * 只讀前四種已定案的資料；第 n 次嘗試用 `yield-<n>` 子亂數流，後半段嘗試放寬黃燈條件與起點。成功回傳 true。
 */
function assignYield(plan, seed, cfg) {
  const ps = plan.passengers, v = cfg.walkSpeed, total = totalDuration(cfg);
  const base = ps.filter((p) => p.kind === 'violator').flatMap((p) => violationIntervals(plan, p, cfg));
  for (let n = 0; n < cfg.yieldTries; n++) {
    const relaxed = n >= cfg.yieldTries / 2;
    const rng = createRng(seed, `yield-${n}`);
    const want = rng.int(...cfg.yieldPerType);
    const table = spotTable(ps);
    const all = base.slice();
    const used = new Set();
    const picks = [];
    // 放寬時：開局就在車上的人也可以當讓座俠，起點可以落在他下車前的任何一段
    const heroes = rng.shuffle(ps.filter((p) => p.kind === 'normal' && !p.opener && (relaxed || p.boardIndex > 0) && (p.zone === 0 || p.zone === 3) && p.alightIndex - p.boardIndex >= 2));
    /**
     * 讓座走位（不用亂數）：坐著的人在 swapAt + yieldAsideLead 起身，走到最近的空走道站位；讓座俠必要時先在 swapAt 往旁邊挪一步
     * （swap.aside），等對方走開 yieldSitDelay 秒後才走進座位。依序試「最近的站位 × 不挪／往遠離座位挪／往走道中線挪」，
     * 取第一個整段兩人相距都 ≥ yieldClearance 的組合。
     */
    const planSwap = (heroLike, victim, seat, stand, swapAt, swapIdx) => {
      const sitterAt = q(swapAt + cfg.yieldAsideLead), sitAt = q(sitterAt + cfg.yieldSitDelay);
      const sx = Math.sign(seat.x), away = Math.sign(stand.z - seat.z) || -Math.sign(seat.z);
      const crowded = (pt) => SPOTS.some((sp) => sp.id !== stand.id && sp.id !== seat.id && sp.type !== 'seat' && Math.hypot(sp.x - pt.x, sp.z - pt.z) < 0.45
        && !table.free(sp.id, swapIdx, swapIdx + 1, [heroLike.id, victim.id]));
      const asides = [null, { x: stand.x, z: stand.z + away * 0.6 }, { x: sx * 0.05, z: stand.z }, { x: sx * 0.05, z: stand.z + away * 0.5 }]
        .filter((a) => !a || (Math.abs(a.z) <= 10.4 && !crowded(a)));
      const dests = SPOTS.filter((s) => s.type === 'aisle' && s.zone === victim.zone && s.id !== stand.id && table.free(s.id, swapIdx, victim.alightIndex, [victim.id]))
        .map((s) => ({ s, len: pathLength(route(seat, s)) })).sort((a, b) => a.len - b.len || a.s.id - b.s.id);
      for (const { s: dest } of dests) {
        const vSwap = { ...victim, swap: { at: sitterAt, to: dest.id, hero: heroLike.id } };
        const vPts = swapPath(vSwap), vEnd = sitterAt + pathLength(vPts) / v;
        if (vEnd + 0.5 > leavesAt(victim, dest.id, cfg)) continue;
        for (const aside of asides) {
          const hSwap = { ...heroLike, swap: { at: sitAt, to: seat.id, hero: heroLike.id, aside: aside && { at: swapAt, x: aside.x, z: aside.z } } };
          const hPts = swapPath(hSwap), hEnd = sitAt + pathLength(hPts) / v;
          if (hEnd + cfg.yieldSitMin > leavesAt(heroLike, seat.id, cfg)) continue; // 坐下後至少坐一陣子，不要一坐就起身穿過剛讓座的人
          const aPts = asidePath(hSwap);
          let ok = true;
          for (let t = swapAt; ok && t <= Math.max(vEnd, hEnd) + 0.05; t += 0.05) {
            const h = t >= sitAt ? pointAt(hPts, sitAt, t, v) : aPts ? pointAt(aPts, swapAt, t, v) : stand;
            const w = pointAt(vPts, sitterAt, t, v);
            if (Math.hypot(h.x - w.x, h.z - w.z) < cfg.yieldClearance) ok = false;
          }
          if (ok) return { dest, sitterAt, sitAt, aside: hSwap.swap.aside };
        }
      }
      return null;
    };
    const tryPick = (hero, seg) => {
      const start = q(departTime(seg, cfg) + rng.range(...cfg.yieldStartOffset));
      const swapAt = q(start + rng.range(...cfg.yieldNag));
      if (swapAt > total - 5) return null;
      if (maxConcurrent(all.concat([[start, swapAt]])) > cfg.maxConcurrent) return null;
      if (!relaxed) {
        if (occupancyAt(plan, start) < cfg.yieldMinOccupancy) return null;
        for (const t of plan.occupancy.times) if (t > start && t < swapAt && occupancyAt(plan, t) < cfg.yieldMinOccupancy) return null;
      }
      const swapIdx = phaseAt(swapAt, cfg).stationIndex;
      const startIdx = phaseAt(start, cfg).stationIndex;
      const onAt = (o) => o.boardIndex <= startIdx && o.alightIndex > startIdx && o.kind === 'normal' && !o.opener && o !== hero && !used.has(o.id);
      for (const seat of rng.shuffle(SPOTS.filter((s) => isPriority(s, cfg) && s.zone === hero.zone))) {
        // 坐在這個優先席、整段碎念期間都在、而且已經坐好的一般乘客；座位空著就把同區的一般乘客改坐到這個優先席
        // （優先席只剩兩端各左右一個，只等原本就坐在那裡的人太少見）
        const sitter = ps.find((o) => o.spot === seat.id && o.boardIndex <= startIdx && o.alightIndex > startIdx);
        const victims = sitter ? (onAt(sitter) ? [sitter] : [])
          : rng.shuffle(ps.filter((o) => onAt(o) && o.zone === seat.zone && !isPriority(SPOTS[o.spot], cfg) && table.free(seat.id, o.boardIndex, o.alightIndex, [o.id])));
        for (const victim0 of victims) {
          const victim = { ...victim0, spot: seat.id };
          if (settledAt(victim, cfg) > start - 0.5) continue;
          // 讓座俠站的位置：同側走道帶裡最靠近這個座位的站位（|Δz| ≤ 0.9），整趟空著（他被打對就不讓座、一直站到下車）
          const stands = SPOTS.filter((s) => s.type === 'aisle' && s.zone === hero.zone && Math.sign(s.x) === Math.sign(seat.x) && Math.abs(s.z - seat.z) <= 0.9)
            .sort((x, y) => Math.abs(x.z - seat.z) - Math.abs(y.z - seat.z));
          const stand = stands.find((s) => table.free(s.id, hero.boardIndex, hero.alightIndex, [hero.id, victim.id]));
          if (!stand) continue;
          // 讓座俠坐下後，這個座位要空到他下車（坐著的人原本的占用不算）
          if (!table.free(seat.id, swapIdx, hero.alightIndex, [victim.id])) continue;
          const heroLike = { ...hero, spot: stand.id };
          if (settledAt(heroLike, cfg) > start - 0.5) continue;
          const choreo = planSwap(heroLike, victim, seat, stand, swapAt, swapIdx);
          if (!choreo) continue;
          return { hero, victim: victim0, moved: victim0.spot !== seat.id, seat, stand, start, swapAt, swapIdx, ...choreo };
        }
      }
      return null;
    };
    for (const hero of heroes) {
      if (picks.length >= want) break;
      if (used.has(hero.id)) continue;
      const ride = hero.alightIndex - hero.boardIndex;
      const segs = relaxed
        ? rng.shuffle(Array.from({ length: ride - 1 }, (_, i) => hero.boardIndex + i))
        : [hero.boardIndex + rng.int(cfg.yieldStartAfter[0], Math.min(cfg.yieldStartAfter[1], ride - 1)) - 1];
      let pick = null;
      for (const seg of segs) if ((pick = tryPick(hero, seg))) break;
      if (!pick) continue;
      if (pick.moved) table.add(pick.seat.id, pick.victim.id, pick.victim.boardIndex, pick.victim.alightIndex);
      table.add(pick.stand.id, hero.id, hero.boardIndex, hero.alightIndex);
      table.add(pick.seat.id, hero.id, pick.swapIdx, hero.alightIndex);
      table.add(pick.dest.id, pick.victim.id, pick.swapIdx, pick.victim.alightIndex);
      all.push([pick.start, pick.swapAt]);
      used.add(hero.id); used.add(pick.victim.id);
      picks.push(pick);
    }
    if (picks.length < want) continue;
    // 干擾者：安靜的長輩，優先挑已經坐在優先席的人（合法），其次任何一般乘客
    const nd = rng.int(...cfg.yieldDecoys);
    const free = ps.filter((p) => p.kind === 'normal' && !p.opener && !used.has(p.id) && p.alightIndex - p.boardIndex >= 1);
    const decoys = [...rng.shuffle(free.filter((p) => isPriority(SPOTS[p.spot], cfg))), ...rng.shuffle(free.filter((p) => !isPriority(SPOTS[p.spot], cfg)))].slice(0, nd);
    if (decoys.length < nd) continue;
    // 套用
    for (const { hero, victim, seat, stand, dest, start, swapAt, sitAt, sitterAt, aside } of picks) {
      Object.assign(hero, {
        kind: 'violator', vtype: 'yield', spot: stand.id, elder: true, usesPhone: false,
        facing: seat.x < 0 ? -Math.PI / 2 : Math.PI / 2, // 面向座位
        violationStart: start, swapAt, yieldVictim: victim.id, lineBase: hero.id % cfg.sayLines.yield.length,
        swap: { at: sitAt, to: seat.id, hero: hero.id, ...(aside ? { aside } : {}) },
      });
      hero.intervals = violationIntervals(plan, hero, cfg);
      Object.assign(victim, { spot: seat.id, yieldBy: hero.id, swap: { at: sitterAt, to: dest.id, hero: hero.id } });
    }
    for (const d of decoys) Object.assign(d, { kind: 'decoy', vtype: 'yield', elder: true, usesPhone: false });
    plan.yieldTry = n;
    return true;
  }
  return false;
}

/**
 * 擋門抱怨與門神回嗆（確定性，不用亂數；在計畫定案後才排，不影響任何排程）：
 * 1. 下車乘客（原本的規則，不變）：擋門違規者每次守門，從那扇門下車、最晚穿門的 doorSayMax 位（等最久的人）各說一句，
 *    開門後 0.45 s 起、相隔 0.6 s，至少說 doorSayDuration 秒、到穿過門後 0.8 s。
 * 2. 那次開門那扇門沒有人下車：改由月台上從那扇門上車、排最前面的 doorSayMax 位開口（上車的人開門 2.5 s 才出現在月台上，
 *    所以從 2.6 s 起、相隔 0.6 s）。
 * 3. 整趟都沒人經過那扇門（上兩條都沒有）：他守門時（從第一次起），由車上離那扇門最近、已就位、還會再坐至少一站的一般乘客開口
 *    （一般乘客都已經有台詞時才找干擾者）。三輪依序排完，後面的不會蓋掉前面的。
 * 每句抱怨開口後 retortDelay（0.6–0.9 s，依 id／站／順位確定性地取）門神回嗆「乾你屁事」，顯示 retortDuration 秒。
 * 擋門違規者身上記：complaints（每句抱怨的 t0，排序）、grudgeFrom（第一句抱怨的 t0，之後到下車都可以打，見 rules.isViolating）、
 * grudgeSince（第一句抱怨那次開門的違規起點：開門後 0.3 s）、retorts（[{ t0, t1, to }]，to = 抱怨的人）。
 * 擋門違規者在那之前被打對（改正）就不說、也不回嗆，由 game 判斷。
 */
function assignDoorSpeech(plan, cfg) {
  const ps = plan.passengers, L = cfg.sayLines, [r0, r1] = cfg.retortDelay;
  const say = (o, p, k, set, i, t0, tEnd) => {
    o.doorSay = { blocker: p.id, station: k, set, line: (k + i + p.id) % L[set].length, t0, t1: q(Math.max(tEnd, t0 + cfg.doorSayDuration)) };
    o.listUntil = Math.max(o.listUntil, o.doorSay.t1); // 下車後在月台上把話說完（說完才從 passengers 移除）
  };
  const blockers = ps.filter((p) => p.kind === 'violator' && p.vtype === 'door');
  // 第一輪：所有門神的下車乘客抱怨（原規則，先排完，後面的備援不會蓋掉、也不會被蓋掉）
  for (const p of blockers) for (const k of doorOpenDwells(p, p.door)) {
    const D = arrivalTime(k, cfg);
    const stuck = ps.filter((o) => o.alightIndex === k && o.exitDoor === p.door).sort((a, b) => a.exitTime - b.exitTime).slice(-cfg.doorSayMax);
    stuck.forEach((o, i) => { const t0 = q(D + cfg.dwellPhases.openEnd + 0.15 + 0.6 * i); say(o, p, k, 'door', i, t0, o.exitTime + 0.8); });
  }
  // 第二輪：那次開門那扇門沒人下車 → 月台上排最前面的上車者
  for (const p of blockers) for (const k of doorOpenDwells(p, p.door)) {
    if (ps.some((o) => o.alightIndex === k && o.exitDoor === p.door)) continue;
    const D = arrivalTime(k, cfg);
    const waiting = ps.filter((o) => o.boardIndex === k && o.enterDoor === p.door && !o.doorSay).sort((a, b) => a.enterTime - b.enterTime).slice(0, cfg.doorSayMax);
    waiting.forEach((o, i) => say(o, p, k, 'doorBoard', i, q(D + cfg.dwellPhases.alightEnd + 0.1 + 0.6 * i), 0));
  }
  // 第三輪：整趟還是沒人抱怨 → 他守門時（從第一次起）車上離那扇門最近、已就位的乘客：先找一般乘客，沒有才找干擾者
  for (const p of blockers) {
    if (ps.some((o) => o.doorSay?.blocker === p.id)) continue;
    const dz = DOOR_Z[Number(p.door[1])], dx = sideSign(p.door[0]) * HALF_WIDTH;
    find: for (const k of doorOpenDwells(p, p.door)) {
      const D = arrivalTime(k, cfg), t0 = q(D + cfg.dwellPhases.openEnd + 0.6);
      for (const kind of ['normal', 'decoy']) {
        let best = null, bestD = Infinity;
        for (const o of ps) {
          if (o === p || o.kind !== kind || o.doorSay || o.swap || o.yieldBy != null || o.elder) continue;
          if (!(o.enterTime < D && settledAt(o, cfg) <= D && o.alightIndex > k)) continue;
          const s = SPOTS[o.spot], d = Math.hypot(s.x - dx, s.z - dz);
          if (d < bestD - 1e-9) { best = o; bestD = d; }
        }
        if (best) { say(best, p, k, 'doorNear', 0, t0, 0); break find; }
      }
    }
  }
  // 門神：抱怨時刻 → 可打起點與回嗆
  for (const p of ps) {
    if (p.kind !== 'violator' || p.vtype !== 'door') continue;
    const by = ps.filter((o) => o.doorSay?.blocker === p.id).sort((a, b) => a.doorSay.t0 - b.doorSay.t0 || a.id - b.id);
    p.complaints = by.map((o) => o.doorSay.t0);
    p.grudgeFrom = by.length ? by[0].doorSay.t0 : null;
    p.grudgeSince = by.length ? q(arrivalTime(by[0].doorSay.station, cfg) + cfg.dwellPhases.openEnd) : null;
    p.retorts = by.map((o, i) => {
      const t0 = q(o.doorSay.t0 + r0 + (r1 - r0) * (((p.id * 7 + o.doorSay.station * 3 + i) % 4) / 3));
      return { t0, t1: q(t0 + cfg.retortDuration), to: o.id };
    });
  }
}

// ---------- 驗證 ----------

/**
 * base：只驗前四種（生成器在拒絕取樣迴圈裡用，行為與加入讓座俠之前相同）。
 * 完整驗證另外檢查讓座俠 2–3 位、他的干擾者 2–3 位、讓座前置條件，以及五種合計的同時違規上限。
 */
export function validatePlan(plan, cfg = CONFIG, { base = false } = {}) {
  const errors = [];
  const ps = plan.passengers;
  const types = base ? BASE_VTYPES : VTYPES;
  const perType = {}, decoys = {};
  for (const v of types) { perType[v] = 0; decoys[v] = 0; }
  const all = [];
  for (const p of ps) {
    if (!types.includes(p.vtype)) continue;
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
    if (p.vtype === 'yield') {
      const victim = ps[p.yieldVictim], seat = SPOTS[p.swap?.to ?? -1], len = p.swapAt - p.violationStart;
      if (!victim || victim.kind !== 'normal' || victim.yieldBy !== p.id || victim.spot !== p.swap.to) errors.push(`#${p.id} 讓座對象不合法`);
      else {
        if (!seat || !isPriority(seat, cfg)) errors.push(`#${p.id} 不是優先席`);
        if (len < cfg.yieldNag[0] - 1e-6 || len > cfg.yieldNag[1] + 1e-6) errors.push(`#${p.id} 碎念 ${len.toFixed(1)} s`);
        if (settledAt(p, cfg) > p.violationStart || settledAt(victim, cfg) > p.violationStart) errors.push(`#${p.id} 還沒就位就開始碎念`);
        if (victim.swap.at !== q(p.swapAt + cfg.yieldAsideLead) || p.swap.at <= victim.swap.at || (p.swap.aside && p.swap.aside.at !== p.swapAt)) errors.push(`#${p.id} 讓座時刻不一致`);
        if (p.swap.at + pathLength(swapPath(p)) / cfg.walkSpeed > leavesAt(p, finalSpot(p), cfg)) errors.push(`#${p.id} 還沒坐下就要下車`);
        if (victim.swap.at + pathLength(swapPath(victim)) / cfg.walkSpeed > leavesAt(victim, finalSpot(victim), cfg)) errors.push(`#${victim.id} 讓座後還沒站好就要下車`);
      }
    }
  }
  const total = BASE_VTYPES.reduce((a, v) => a + perType[v], 0);
  for (const v of types) {
    const [lo, hi] = v === 'yield' ? cfg.yieldPerType : cfg.violatorsPerType;
    const [dlo, dhi] = v === 'yield' ? cfg.yieldDecoys : cfg.decoysPerType;
    if (perType[v] < lo || perType[v] > hi) errors.push(`${v} 成立 ${perType[v]} 人`);
    if (decoys[v] < dlo || decoys[v] > dhi) errors.push(`${v} 干擾者 ${decoys[v]} 人`);
  }
  if (ps.filter((p) => p.opener && p.kind === 'violator').length !== 1) errors.push('開局違規者不是恰好 1 位');
  if (total < cfg.violatorsTotal[0] || total > cfg.violatorsTotal[1]) errors.push(`前四種違規者共 ${total}`);
  const conc = maxConcurrent(all);
  if (conc > cfg.maxConcurrent) errors.push(`同時違規 ${conc}`);
  for (const v of plan.occupancy.values) if (v < 0 || v > cfg.capacity) errors.push(`人數 ${v} 越界`);
  return { ok: errors.length === 0, errors, stats: { perType, decoys, total: total + (perType.yield || 0), maxConcurrent: conc } };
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
        swap: null, swapAt: null, yieldVictim: null, yieldBy: null, elder: false, doorSay: null,
        complaints: null, grudgeFrom: null, grudgeSince: null, retorts: null,
        facing: rng.range(0, Math.PI * 2),
        usesPhone: rng.chance(cfg.phoneChance),
      })),
    };
    if (!pickOpener(plan.passengers, rng, cfg)) continue;
    buildTimeline(plan, cfg);
    if (!assignRoles(plan, rng, cfg)) continue;
    if (!validatePlan(plan, cfg, { base: true }).ok) continue;
    // 前四種定案；以下不再拒絕這次嘗試（拒絕會換掉整份計畫，讓既有種子的前四種跟著變）
    // 讓座俠排不進去（50,000 個種子實測 0 次）時才退回下一次嘗試：只有這種種子的前四種會換，總比開不了局好
    if (!assignYield(plan, seed, cfg)) continue;
    assignDoorSpeech(plan, cfg);
    const check = validatePlan(plan, cfg);
    if (!check.ok) throw new Error(`generatePlan(${seed})：${check.errors.join('; ')}`);
    plan.stats = check.stats;
    return plan;
  }
  throw new Error(`generatePlan(${seed})：${cfg.maxAttempts} 次嘗試都無法滿足限制`);
}
