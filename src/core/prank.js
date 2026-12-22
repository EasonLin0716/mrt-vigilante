// 《捷運搗蛋鬼》模式的狀態機（docs/PRANKSTER-SPEC.md）：轉身甩包撞人、開門時站在門口卡門、吃鹹酥雞、保全 7 m 內動手＝失誤、第 3 次失誤被請下車。
// 由 game.js 的 createGame({ seed, mode: 'prank' }) 轉進來；糾察隊模式不經過這裡。
// 乘客沿用 generatePlan 的結果（人流、站位、上下車時刻都跟糾察隊同一顆種子一樣），但違規角色一律當一般乘客：
//   不外放、不吃、不碎念、不讓座（swapActive 恆為 false）、不擋門（有 stepOuts 的人每次開門都退到門外讓路）、沒有任何抱怨台詞。
// 保全的排程與路線在 guard.js（獨立亂數流）。
import { CONFIG } from './config.js';
import { STATIONS, LAST_STATION } from './stations.js';
import { generatePlan, occupancyAt } from './generator.js';
import { phaseAt, scheduleEvents, arrivalTime, q } from './schedule.js';
import { lightOf } from './crowd.js';
import { passengerPose } from './motion.js';
import { HALF_WIDTH, PLATFORM_X, DOOR_Z, doorId, sideSign } from './layout.js';
import { planGuard, guardPose, guardVisitAt } from './guard.js';

export const prankTitleFor = (ratio, K = CONFIG.prank) => K.titles.find((t) => ratio >= t.min - 1e-9).title;

/**
 * 卡門的門口區（純函數）：開門那一側（side 'L'|'R'）、|x| ≥ blockMinX、|z − 門中心| ≤ blockHalfZ 的那扇門 → 門 id（如 'R2'）；不在任何門口 → null。
 * 只看位置；門有沒有開由呼叫的人決定（doorsOpenAt）。
 */
export function doorZoneOf({ x, z }, side, K = CONFIG.prank) {
  if (!side || Math.sign(x) !== sideSign(side) || Math.abs(x) < K.blockMinX - 1e-9) return null;
  const i = DOOR_Z.findIndex((dz) => Math.abs(z - dz) <= K.blockHalfZ + 1e-9);
  return i < 0 ? null : doorId(side, i);
}
/** 時刻 t 開著的是哪一側的門：停站、而且還沒關（dwellT ≤ boardEnd）→ 'L'|'R'；其餘 null。 */
export function doorsOpenAt(t, cfg = CONFIG) {
  const ph = phaseAt(t, cfg);
  return ph.phase === 'dwell' && ph.dwellT <= cfg.dwellPhases.boardEnd + 1e-9 ? ph.doorSide : null;
}

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a)); // → (−π, π]

/**
 * 甩包的扇形判定（純函數）：玩家站在 (x, z)、面向 yaw（0 = +z、往右轉 yaw 變大，和 view 的相機一致），往 dir（+1 右轉／−1 左轉）轉 swingAngle。
 * 背包在背後（yaw + π），跟著轉過去，掃過「半徑 swingInner–swingOuter、從 yaw+π 轉到 yaw+π+dir·swingAngle」的扇形；
 * 起訖兩條邊各多算背包半寬 swingHalfWidth（換成該半徑上的角度）。右轉時包掃過的是原本的左後方，左轉是右後方。
 * @returns 點 pt 不在掃過的區域內 → null；在 → frac 0..1（包掃到這一點的進度，0 = 一轉身就撞到）
 */
export function swingContact({ x, z, yaw }, dir, pt, K = CONFIG.prank) {
  const dx = pt.x - x, dz = pt.z - z, r = Math.hypot(dx, dz);
  if (r < K.swingInner - 1e-9 || r > K.swingOuter + 1e-9) return null;
  const rel = wrapAngle(Math.atan2(dx, dz) - (yaw + Math.PI)) * (dir < 0 ? -1 : 1);
  const pad = Math.asin(Math.min(1, K.swingHalfWidth / r));
  if (rel < -pad - 1e-9 || rel > K.swingAngle + pad + 1e-9) return null;
  return Math.max(0, Math.min(1, rel / K.swingAngle));
}

/** 結算（純函數）：撞到人數／到 time 為止上過車的乘客數、口數／maxEats、失誤／maxFails。稱號只在正常抵達終點時給。 */
export function computePrankResults({ passengers, time, score, ending, bumps = 0, chains = 0, eats = 0, bites = 0, fails = 0, failBumps = 0, failEats = 0, swings = 0, whiffs = 0,
  blocks = 0, failBlocks = 0 }, cfg = CONFIG) {
  const K = cfg.prank;
  const boarded = passengers.filter((p) => p.enterTime <= time).length;
  const ratio = boarded ? bumps / boarded : 0;
  return {
    mode: 'prank', bumps, boarded, ratio, chains, swings, whiffs, blocks, blockPoints: blocks * K.pointsBlock, failBlocks, eats, bites, maxEats: K.maxEats, fails, failBumps, failEats, maxFails: K.maxFails, score, ending,
    title: ending === 'normal' ? prankTitleFor(ratio, K) : null,
  };
}

export function createPrankGame({ seed = 1, config } = {}) {
  const cfg = config ? { ...CONFIG, ...config, prank: Object.freeze({ ...CONFIG.prank, ...(config.prank || {}) }) } : CONFIG;
  const K = cfg.prank;
  const plan = generatePlan(seed, cfg);
  const all = plan.passengers;
  const walkOut = (PLATFORM_X - HALF_WIDTH) / cfg.walkSpeed;
  for (const p of all) {
    Object.assign(p, {
      pos: { x: 0, z: 0 }, heading: 0, seated: false, walking: false,
      look: { bag: null, phone: null, snack: null, talking: false, gesturing: false, blockingDoor: false, crossArms: false, steppedOut: false, dots: false,
        elder: !!p.elder, nagging: false, nagged: false, say: null, taunt: false, huh: false, stagger: false, glare: false },
      turned: false, slapped: false, corrected: false,
      blockSay: null, // 被卡門擋到時的抱怨 { t0, set, line }（每扇門每次開門最多 blockSayMax 位）
      bumped: false, bumpedAt: null, bumpFrom: null, // 被撞過（整局一次）、背包掃到他的那一刻（可能比甩下去晚最多 0.25 s）、當時玩家的位置（view 讓他往反方向踉蹌）
      // 沒有擋門抱怨，下車的人不必留在月台上把話說完
      shownUntil: Math.min(p.listUntil, p.exitDoor ? q(p.exitTime + walkOut) : Infinity),
    });
  }
  const visits = planGuard(seed, plan, cfg);

  const endIdx = Math.max(1, Math.min(LAST_STATION, cfg.endStation ?? LAST_STATION));
  const total = arrivalTime(endIdx, cfg);
  const sched = scheduleEvents(cfg);
  for (const v of visits) {
    sched.push({ type: 'guardWaiting', time: v.listFrom, visit: v.index, door: v.enterDoor });
    sched.push({ type: 'guardBoard', time: v.enterTime, visit: v.index, door: v.enterDoor });
    sched.push({ type: 'guardLeaving', time: v.leaveAt, visit: v.index, door: v.exitDoor });
    sched.push({ type: 'guardAlight', time: v.exitTime, visit: v.index, door: v.exitDoor });
  }
  sched.sort((a, b) => a.time - b.time);
  let schedPtr = 0;
  // 卡門：每位乘客穿過車門的時刻（上車 enterTime、下車 exitTime），依時間排序；step 時逐一檢查玩家當下是不是站在那扇門口
  const crossings = [];
  for (const p of all) {
    if (p.enterDoor) crossings.push({ time: p.enterTime, p, door: p.enterDoor, kind: 'board', station: p.boardIndex });
    if (p.exitDoor) crossings.push({ time: p.exitTime, p, door: p.exitDoor, kind: 'alight', station: p.alightIndex });
  }
  crossings.sort((a, b) => a.time - b.time || a.p.id - b.p.id);
  let crossPtr = 0;
  const blocked = new Set(), blockSaid = new Map(), blockFailAt = new Set(); // 'id:站' 擋過、'站:門' 開口幾位、哪幾站已經因卡門記過失誤

  const s = { time: 0, score: 0, ending: null, bumps: 0, chains: 0, eats: 0, bites: 0, fails: 0, failBumps: 0, failEats: 0, lastBumpAt: null, eatAt: null, whistle: null,
    swings: 0, whiffs: 0, swingAt: null, blocks: 0, failBlocks: 0 };
  let events = [];
  let active = [];
  const player = { x: 0, z: 0, yaw: 0 };
  const emit = (e) => events.push(e);

  const guard = {
    id: 'guard', kind: 'guard', vtype: null, visit: null, onBoard: false,
    pos: { x: 0, z: 0 }, heading: 0, seated: false, walking: false, turned: false, slapped: false, corrected: false,
    look: { guard: true, bag: null, phone: null, snack: null, talking: false, gesturing: false, blockingDoor: false, crossArms: false, steppedOut: false, dots: false,
      elder: false, nagging: false, nagged: false, say: null, taunt: false, huh: false, whistle: false, leaving: false },
  };
  let guardVisit = null;

  const isOn = (p, t) => t >= p.enterTime && t < p.exitTime;
  const always = () => true, never = () => false;

  function refresh() {
    const t = s.time;
    active = all.filter((p) => t >= p.listFrom && t < p.shownUntil);
    for (const p of active) {
      const pose = passengerPose(p, t, always, cfg, never);
      p.pos.x = pose.x; p.pos.z = pose.z; p.heading = pose.heading; p.seated = pose.seated; p.walking = pose.walking;
      const L = p.look;
      L.steppedOut = !!pose.outside;
      // 外觀：背包照背（這個模式不違規）、鹹酥雞封好拎著、原本外放短劇的人戴耳機看、其他人有些滑手機
      L.bag = p.vtype === 'backpack' ? p.bag : null;
      L.snack = p.vtype === 'gum' ? 'carry' : null;
      const started = p.violationStart ?? p.behaviorStart;
      L.phone = L.snack ? null : p.vtype === 'drama' && started != null && t >= started ? 'buds' : p.usesPhone ? 'quiet' : null;
      const since = p.bumpedAt == null ? Infinity : t - p.bumpedAt; // 負的＝已經判定撞到、背包還沒掃到他（甩包的前 0.25 s）
      L.stagger = since >= 0 && since < K.staggerDuration;
      L.glare = p.bumped && since >= 0;
      L.say = since >= 0 && since < K.bumpSayDuration ? { set: 'bump', line: p.bumpLine, text: K.bumpLines[p.bumpLine], t0: p.bumpedAt } : null;
      const bs = p.blockSay; // 被卡門擋到的抱怨（撞人的泡泡優先）
      if (!L.say && bs && t >= bs.t0 && t < bs.t0 + K.blockSayDuration) L.say = { set: 'door', line: bs.line, text: cfg.sayLines[bs.set][bs.line], t0: bs.t0 };
      L.talking = !!L.say;
    }
    // 卡門：玩家站在開著的門口時，正在穿過那扇門的人在門檻附近往旁邊閃（離玩家），看得出是擠過去的；上下車時刻不變
    const zone = blockZone();
    if (zone) {
      const zs = sideSign(zone[0]), dz = DOOR_Z[Number(zone[1])];
      for (const p of active) {
        if (!p.walking || Math.sign(p.pos.x) !== zs || Math.abs(p.pos.z - dz) > 0.9) continue;
        const k = Math.max(0, 1 - Math.abs(Math.abs(p.pos.x) - HALF_WIDTH) / 0.7); // 門檻上最大，進車廂 0.7 m 或到月台上就回正
        if (k <= 0) continue;
        const away = Math.sign(p.pos.z - player.z) || (p.id % 2 ? 1 : -1);
        p.pos.z += away * K.blockSidestep * k;
      }
    }
    guardVisit = guardVisitAt(visits, t);
    guard.visit = guardVisit ? guardVisit.index : null;
    if (guardVisit) {
      const g = guardPose(guardVisit, t, cfg);
      guard.pos.x = g.x; guard.pos.z = g.z; guard.heading = g.heading; guard.walking = g.walking;
      guard.onBoard = t >= guardVisit.enterTime && t < guardVisit.exitTime;
      const w = s.whistle, L = guard.look;
      L.whistle = !!w && guard.onBoard && t < w.until;
      L.say = L.whistle ? { set: 'guard', line: w.line, text: w.text, t0: w.t0 } : null;
      L.talking = L.whistle;
      L.leaving = guard.onBoard && t >= guardVisit.leaveAt;
      guard.turned = L.whistle; // 轉過來面向玩家
    } else { guard.onBoard = false; guard.turned = false; guard.look.whistle = false; guard.look.say = null; guard.look.talking = false; guard.look.leaving = false; }
  }

  /** 玩家現在站在哪扇開著的門口（卡門中）；沒有 → null */
  const blockZone = (t = s.time) => (s.ending ? null : doorZoneOf(player, doorsOpenAt(t, cfg), K));
  const guardDistance = () => (guard.onBoard ? Math.hypot(player.x - guard.pos.x, player.z - guard.pos.z) : null);
  /** 只看距離，不看保全面向哪裡；剛好 7 m 也算（浮點誤差留 1e-9） */
  const guardInRange = () => { const d = guardDistance(); return d != null && d <= K.guardRange + 1e-9; };

  /** 能被撞的人：在車上（穿過車門之後、還沒穿出去，也沒退到門外）、還沒被撞過。保全不能撞。 */
  const bumpable = (p) => !p.bumped && isOn(p, s.time) && !p.look.steppedOut;
  /** 以 pose（預設目前玩家位置與朝向）往 dir 甩，會撞到誰：[{ id, frac, r }]，依背包掃到的先後（frac）、再依距離排序。只預覽，不改狀態。 */
  function preview(dir, pose = player) {
    if (s.ending) return [];
    const out = [];
    for (const p of active) {
      if (!bumpable(p)) continue;
      const frac = swingContact(pose, dir, p.pos, K);
      if (frac != null) out.push({ id: p.id, p, frac, r: Math.hypot(p.pos.x - pose.x, p.pos.z - pose.z) });
    }
    return out.sort((a, b) => a.frac - b.frac || a.r - b.r || a.id - b.id);
  }

  function end(kind, t) {
    s.ending = kind;
    s.time = t;
    emit({ type: 'ending', time: t, ending: kind });
  }

  function step(dt) {
    if (s.ending || !(dt > 0)) return;
    const targetT = q(s.time + dt);
    while (!s.ending && schedPtr < sched.length && sched[schedPtr].time <= targetT) {
      const e = sched[schedPtr++];
      s.time = e.time;
      emit({ ...e });
      if (e.type === 'arrive' && e.station === endIdx) end('normal', total);
    }
    if (!s.ending) s.time = targetT;
    while (!s.ending && crossPtr < crossings.length && crossings[crossPtr].time <= s.time) checkBlock(crossings[crossPtr++]);
    refresh();
  }

  /**
   * 卡門：乘客 c.p 在 c.time 穿過 c.door 的門檻，那一刻玩家（目前的位置）站在那扇開著的門口 → 擋到一位。
   * 每位乘客每站最多算一次。保全範圍外 +pointsBlock；範圍內不得分，而且同一站（同一次開門）最多記一次失誤，之後再擋到的人照樣不得分、不另記。
   * 被擋的人（每扇門每次開門前 blockSayMax 位）抱怨一句：下車的用 sayLines.door、上車的用 sayLines.doorBoard。
   */
  function checkBlock(c) {
    if (blockZone(c.time) !== c.door) return;
    const key = `${c.p.id}:${c.station}`;
    if (blocked.has(key)) return;
    blocked.add(key);
    const dk = `${c.station}:${c.door}`, said = blockSaid.get(dk) || 0;
    if (said < K.blockSayMax) {
      const set = c.kind === 'alight' ? 'door' : 'doorBoard', lines = cfg.sayLines[set];
      c.p.blockSay = { t0: c.time, set, line: (c.p.id + c.station + said) % lines.length };
      blockSaid.set(dk, said + 1);
      if (c.kind === 'alight') c.p.shownUntil = Math.max(c.p.shownUntil, q(c.time + K.blockSayDuration)); // 下車的人在月台上把話說完
    }
    const at = s.time; s.time = c.time;
    if (guardInRange()) {
      if (!blockFailAt.has(c.station)) { blockFailAt.add(c.station); fail('block', c.p.id, { door: c.door }); }
      else emit({ type: 'block', time: c.time, id: c.p.id, door: c.door, kind: c.kind, points: 0, caught: true, count: s.blocks });
    } else {
      s.score += K.pointsBlock; s.blocks++;
      emit({ type: 'block', time: c.time, id: c.p.id, door: c.door, kind: c.kind, points: K.pointsBlock, caught: false, count: s.blocks });
    }
    if (!s.ending) s.time = at;
  }

  /** 失誤：保全範圍內撞人或吃。−150、次數 +1、連撞中斷；保全吹哨指著玩家；第 maxFails 次當下進結局 C。extra 併進事件。 */
  function fail(kind, id, extra = {}) {
    s.score += K.pointsFail; s.fails++; s.lastBumpAt = null;
    if (kind === 'bump') s.failBumps++; else if (kind === 'block') s.failBlocks++; else s.failEats++;
    const out = s.fails >= K.maxFails, set = out ? 'out' : kind, lines = K.guardLines[set], line = (s.fails + (id ?? 0)) % lines.length;
    s.whistle = { t0: s.time, until: q(s.time + K.whistleDuration), kind: set, line, text: lines[line] };
    emit({ type: kind + 'Fail', time: s.time, id: id ?? null, points: K.pointsFail, count: s.fails, ...extra });
    if (out) end('C', s.time);
  }

  const swingLeft = () => (s.swingAt == null ? 0 : Math.max(0, q(s.swingAt + K.swingCooldown - s.time)));
  /**
   * 轉身甩包：玩家從 pose（{ x, z, yaw }，沒給的欄位用 setPlayer 的值）往 dir（+1 右轉、−1 左轉）轉 swingAngle，
   * 背包掃過的扇形裡（swingContact）每一位能撞的乘客都算撞到，一次可以撞好幾個。按下當下就判定；
   * 每位的 bumpedAt＝甩下去的時刻＋frac × swingDuration（包掃到他的那一刻），踉蹌、泡泡、瞪人從那一刻開始，事件的 time 也是那一刻。
   * - 冷卻 swingCooldown 秒，從甩下去算；揮空也算一次甩（但不扣分、不算失誤）。
   * - 保全範圍外：每位各自 +pointsBump；離上一位被撞到的時刻 ≤ chainWindow 的再 +pointsChain（同一甩的第二位起一定算連撞）。
   * - 保全範圍內而且有撞到人：整次甩包記一次失誤（−150，不管撞到幾個），撞到的人都算已被撞過；範圍內揮空不算失誤。
   * → { ok, reason, dir, yaw0, yaw1, hits:[{ id, frac, delay, points, bonus }], fail, points（這一甩的總分） }
   *   ok:false（不算一次甩）：'ended' | 'cooldown'
   */
  function swing({ x, z, yaw, dir = 1 } = {}) {
    dir = dir < 0 ? -1 : 1;
    if (x != null) player.x = x;
    if (z != null) player.z = z;
    if (yaw != null) player.yaw = yaw;
    const yaw0 = player.yaw, yaw1 = yaw0 + dir * K.swingAngle;
    const no = (reason) => ({ ok: false, reason, dir, yaw0, yaw1, hits: [], fail: false, points: 0 });
    if (s.ending) return no('ended');
    if (swingLeft() > 0) return no('cooldown');
    const found = preview(dir);
    s.swingAt = s.time; s.swings++;
    if (!found.length) {
      s.whiffs++;
      emit({ type: 'whiff', time: s.time, dir });
      return { ok: true, reason: null, dir, yaw0, yaw1, hits: [], fail: false, points: 0 };
    }
    const hits = found.map(({ p, frac }) => {
      const at = q(s.time + frac * K.swingDuration);
      p.bumped = true; p.bumpedAt = at; p.bumpFrom = { x: player.x, z: player.z }; p.bumpLine = p.id % K.bumpLines.length;
      return { id: p.id, frac, delay: q(at - s.time), at, points: 0, bonus: 0 };
    });
    if (guardInRange()) {
      fail('bump', hits[0].id, { ids: hits.map((h) => h.id), time: hits[0].at });
      refresh();
      return { ok: true, reason: null, dir, yaw0, yaw1, hits: hits.map(({ at, ...h }) => h), fail: true, points: K.pointsFail };
    }
    let total = 0;
    hits.forEach((h, i) => {
      const bonus = s.lastBumpAt != null && h.at - s.lastBumpAt <= K.chainWindow + 1e-9 ? K.pointsChain : 0;
      h.points = K.pointsBump + bonus; h.bonus = bonus; total += h.points;
      s.score += h.points; s.bumps++; s.lastBumpAt = h.at;
      if (bonus) s.chains++;
      emit({ type: 'bump', time: h.at, id: h.id, points: h.points, bonus, count: s.bumps, order: i, of: hits.length, dir });
    });
    refresh();
    return { ok: true, reason: null, dir, yaw0, yaw1, hits: hits.map(({ at, ...h }) => h), fail: false, points: total };
  }

  const eatLeft = () => (s.eatAt == null ? 0 : Math.max(0, q(s.eatAt + K.eatCooldown - s.time)));
  /**
   * 吃鹹酥雞：按下當下判定；冷卻 eatCooldown 秒從按下開始算（被抓到也照樣重新計）；整局最多 maxEats 口。
   * → { ok, reason, fail, points }；ok:false：'ended' | 'cooldown' | 'empty'
   */
  function eat() {
    const no = (reason) => ({ ok: false, reason, fail: false, points: 0 });
    if (s.ending) return no('ended');
    if (s.bites >= K.maxEats) return no('empty');
    if (eatLeft() > 0) return no('cooldown');
    s.eatAt = s.time; s.bites++;
    if (guardInRange()) {
      fail('eat', null);
      refresh();
      return { ok: true, reason: null, fail: true, points: K.pointsFail };
    }
    s.score += K.pointsEat; s.eats++;
    emit({ type: 'eat', time: s.time, points: K.pointsEat, count: s.eats });
    refresh();
    return { ok: true, reason: null, fail: false, points: K.pointsEat };
  }

  refresh();

  return {
    mode: 'prank',
    config: cfg,
    seed,
    endStation: endIdx,
    duration: total,
    plan,
    guardVisits: visits,
    get passengers() { return active; },
    /** 保全（乘客形狀的物件，id 'guard'）：在月台上等、在車上、剛下車時有值；其餘時間 null。guard.onBoard 才算在車上。 */
    get guard() { return guardVisit ? guard : null; },
    get state() {
      const ph = phaseAt(s.time, cfg);
      const occupancy = occupancyAt(plan, s.time);
      const d = guardDistance(), left = swingLeft();
      return {
        mode: 'prank',
        time: s.time,
        phase: s.ending ? 'ended' : ph.phase,
        segmentIndex: ph.segmentIndex,
        stationIndex: ph.stationIndex,
        nextStation: ph.nextStation,
        station: STATIONS[ph.stationIndex] ?? null,
        doorSide: s.ending ? null : ph.doorSide,
        nextDoorSide: ph.nextDoorSide,
        dwellT: ph.dwellT,
        segT: ph.segT,
        occupancy,
        light: lightOf(occupancy, cfg),
        score: s.score,
        bumps: s.bumps, chains: s.chains, eats: s.eats, bites: s.bites, fails: s.fails, failBumps: s.failBumps, failEats: s.failEats,
        blocks: s.blocks, failBlocks: s.failBlocks,
        blocking: blockZone(),                          // 卡門中：玩家站在哪扇開著的門口（門 id）| null
        boarded: all.reduce((n, p) => n + (p.enterTime <= s.time ? 1 : 0), 0),
        eatCooldown: eatLeft(),
        eating: s.eatAt != null && s.time - s.eatAt < K.eatDuration,
        swings: s.swings, whiffs: s.whiffs,
        swingCooldown: left,                            // 還要等幾秒才能再甩（0 = 可以）
        swinging: s.swingAt != null && s.time - s.swingAt < K.swingDuration,
        // 以目前的位置與朝向（setPlayer）往右轉／往左轉甩，各會撞到幾個人（冷卻中照算，給按鈕與雷達用）
        swingReach: s.ending ? { right: 0, left: 0 } : { right: preview(1).length, left: preview(-1).length },
        guard: {
          present: !!guardVisit, onBoard: guard.onBoard, distance: d, inRange: d != null && d <= K.guardRange + 1e-9,
          leaving: guard.look.leaving, whistle: guard.look.whistle,
        },
        ending: s.ending,
      };
    },
    /** 玩家的位置與朝向（yaw：0 = 面向 +z、右轉變大；甩包用）。 */
    setPlayer({ x, z, yaw } = {}) {
      if (x != null) player.x = x;
      if (z != null) player.z = z;
      if (yaw != null) player.yaw = yaw;
    },
    /** 能不能被撞（在車上、沒退到門外、還沒被撞過）；雷達用來分黃點／灰點。 */
    bumpable,
    /** 往 dir 甩會撞到誰（只預覽）：[{ id, frac, r }]；pose 預設目前的玩家。 */
    swingPreview: (dir, pose) => preview(dir < 0 ? -1 : 1, pose ? { ...player, ...pose } : player).map(({ id, frac, r }) => ({ id, frac, r })),
    moveSpeedFactor() {
      const occ = occupancyAt(plan, s.time);
      return 1 - (1 - cfg.redSpeedFactor) * Math.min(1, occ / cfg.lightThresholds[2]);
    },
    step,
    swing,
    eat,
    drainEvents() { const e = events; events = []; return e; },
    results() {
      return computePrankResults({ passengers: all, time: s.time, score: s.score, ending: s.ending,
        bumps: s.bumps, chains: s.chains, eats: s.eats, bites: s.bites, fails: s.fails, failBumps: s.failBumps, failEats: s.failEats, swings: s.swings, whiffs: s.whiffs, blocks: s.blocks, failBlocks: s.failBlocks }, cfg);
    },
  };
}
