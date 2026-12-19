// 遊戲狀態機：時間推進、拍肩、巴掌、結局（ARCHITECTURE「核心 API」）。
import { CONFIG, VTYPES } from './config.js';
import { STATIONS, LAST_STATION } from './stations.js';
import { generatePlan, occupancyAt, orangeSince } from './generator.js';
import { phaseAt, scheduleEvents, totalDuration, q } from './schedule.js';
import { lightOf } from './crowd.js';
import { passengerPose } from './motion.js';
import { judgeSlap, computeResults, isViolating } from './rules.js';

export function createGame({ seed = 1, config } = {}) {
  const cfg = config ? { ...CONFIG, ...config } : CONFIG;
  const plan = generatePlan(seed, cfg);
  const all = plan.passengers;
  for (const p of all) {
    Object.assign(p, {
      pos: { x: 0, z: 0 }, heading: 0, seated: false, walking: false,
      look: { bag: null, phone: null, chewing: false, talking: false, gesturing: false, blockingDoor: false, steppedOut: false, dots: false,
        elder: !!p.elder, nagging: false, nagged: false, say: null },
      turned: false, slapped: false, corrected: false, correctedAt: null,
    });
  }

  const sched = scheduleEvents(cfg);
  for (const p of all) {
    if (p.kind === 'violator' && p.violationStart != null) sched.push({ type: 'violationStart', time: p.violationStart, id: p.id, vtype: p.vtype });
    // 讓座俠逼讓座成功的那一刻（他在那之前被打對就不發出）
    if (p.kind === 'violator' && p.vtype === 'yield') sched.push({ type: 'seatSwap', time: p.swapAt, id: p.id, victim: p.yieldVictim });
  }
  sched.sort((a, b) => a.time - b.time);
  let schedPtr = 0;

  const total = totalDuration(cfg);
  const s = {
    time: 0, score: 0, wrongSlaps: 0, whiteTaps: 0, ending: null,
    caught: Object.fromEntries(VTYPES.map((v) => [v, 0])),
    tap: null, // { id, at, turnAt, windowEnd, phase }
  };
  let events = [];
  let active = [];
  const player = { x: 0, z: 0 };

  const emit = (e) => events.push(e);

  function ctxAt(t) {
    const ph = phaseAt(t, cfg);
    return {
      time: t,
      occupancy: occupancyAt(plan, t),
      orangeSince: orangeSince(plan, t),
      phase: ph.phase, stationIndex: ph.stationIndex, dwellT: ph.dwellT, dwellStart: ph.dwellStart, doorSide: ph.doorSide,
      sched: ph,
    };
  }

  const stepOutActive = (p, so) => p.kind === 'decoy' || (p.corrected && so.start > p.correctedAt);
  // 讓座換位只在讓座俠沒被打對時發生（打對一定在讓座之前，因為讓座之後他已經不算違規）
  const swapActive = (p) => !all[p.swap.hero].corrected;
  const lines = cfg.sayLines;
  /** 讓座俠碎念：違規期間泡泡一直在，每 sayEvery 秒換一句；回傳 { set, line, text, t0 } 或 null */
  function yieldSay(p, t) {
    if (p.corrected || t < p.violationStart || t >= p.swapAt) return null;
    const k = Math.floor((t - p.violationStart) / cfg.sayEvery), t0 = q(p.violationStart + k * cfg.sayEvery);
    const line = (p.lineBase + k) % lines.yield.length;
    return { set: 'yield', line, text: lines.yield[line], t0 };
  }

  function refresh() {
    const t = s.time;
    const ctx = ctxAt(t);
    active = all.filter((p) => t >= p.listFrom && t < p.listUntil);
    for (const p of active) {
      const pose = passengerPose(p, t, stepOutActive, cfg, swapActive);
      p.pos.x = pose.x; p.pos.z = pose.z; p.heading = pose.heading; p.seated = pose.seated; p.walking = pose.walking;
      const L = p.look;
      const started = (x) => x != null && t >= x;
      L.bag = p.vtype === 'backpack' ? (p.corrected ? 'hand' : p.bag) : null;
      L.phone = null; L.chewing = false; L.talking = false; L.gesturing = false; L.blockingDoor = false; L.dots = false;
      L.steppedOut = p.door != null && pose.outside;
      if (p.kind === 'violator' && p.vtype === 'drama' && started(p.violationStart)) L.phone = p.corrected ? 'buds' : 'loud';
      else if (p.kind === 'decoy' && p.vtype === 'drama' && started(p.behaviorStart)) L.phone = 'buds';
      else if (p.usesPhone) L.phone = 'quiet';
      if (p.kind === 'violator' && p.vtype === 'gum') L.chewing = started(p.violationStart) && !p.corrected;
      if (p.kind === 'decoy' && p.vtype === 'gum' && started(p.behaviorStart)) { L.talking = true; L.gesturing = true; L.phone = null; }
      if (p.kind === 'violator' && p.vtype === 'door') L.blockingDoor = L.dots = isViolating(p, ctx, cfg);
      // 對話泡泡：讓座俠碎念；擋門時卡住的下車乘客抱怨（擋門違規者已被打對就不說）
      L.say = null; L.nagging = false; L.nagged = false;
      if (p.kind === 'violator' && p.vtype === 'yield') {
        L.phone = null;
        L.nagging = isViolating(p, ctx, cfg);
        L.say = yieldSay(p, t);
      }
      if (p.yieldBy != null) {
        const h = all[p.yieldBy];
        L.nagged = !h.corrected && t >= h.violationStart && t < h.swapAt;
        if (L.nagged) L.phone = 'quiet'; // 低頭滑手機裝沒聽到
      }
      const ds = p.doorSay;
      if (ds && t >= ds.t0 && t < ds.t1 && !all[ds.blocker].corrected) L.say = { set: 'door', line: ds.line, text: lines.door[ds.line], t0: ds.t0 };
      L.talking = L.talking || !!L.say;
      p.turned = !!s.tap && s.tap.id === p.id && s.tap.phase === 'window';
    }
  }

  function end(kind, t) {
    s.ending = kind;
    s.time = t;
    if (s.tap) s.tap = null;
    emit({ type: 'ending', time: t, ending: kind });
  }

  function processTap(t) {
    const tp = s.tap;
    if (tp.phase === 'turning') {
      tp.phase = 'window';
      emit({ type: 'turn', time: t, id: tp.id });
      emit({ type: 'windowOpen', time: t, id: tp.id });
      return;
    }
    s.tap = null;
    s.whiteTaps++;
    emit({ type: 'whiteTap', time: t, id: tp.id, count: s.whiteTaps });
    if (s.whiteTaps >= cfg.maxWhiteTaps) end('B', t);
  }

  function step(dt) {
    if (s.ending || !(dt > 0)) return;
    const target = q(s.time + dt);
    while (!s.ending) {
      const nSched = schedPtr < sched.length ? sched[schedPtr].time : Infinity;
      const tp = s.tap;
      const nTap = tp ? (tp.phase === 'turning' ? tp.turnAt : tp.windowEnd) : Infinity;
      const n = Math.min(nSched, nTap);
      if (n > target) break;
      s.time = n;
      if (nSched <= nTap) {
        const e = sched[schedPtr++];
        if (e.type === 'seatSwap' && all[e.id].corrected) continue;
        emit({ ...e });
        if (e.type === 'arrive' && e.station === LAST_STATION) end('normal', total);
      } else processTap(n);
    }
    if (!s.ending) s.time = target;
    refresh();
  }

  function tap(id, distance) {
    if (s.ending) return { ok: false, reason: 'ended' };
    if (s.tap) return { ok: false, reason: 'busy' };
    if (!(distance <= cfg.tapDistance)) return { ok: false, reason: 'far' };
    const p = active.find((x) => x.id === id);
    if (!p) return { ok: false, reason: 'none' };
    s.tap = { id, at: s.time, turnAt: q(s.time + cfg.turnDelay), windowEnd: q(s.time + cfg.turnDelay + cfg.slapWindow), phase: 'turning' };
    emit({ type: 'tap', time: s.time, id });
    return { ok: true, reason: null };
  }

  function slap() {
    const tp = s.tap;
    if (s.ending || !tp || tp.phase !== 'window') return { ok: false, correct: false, points: 0, bonus: 0 };
    const p = all[tp.id];
    const r = judgeSlap(p, ctxAt(s.time), cfg);
    s.tap = null;
    s.score += r.points;
    p.slapped = true;
    if (r.correct) {
      p.corrected = true;
      p.correctedAt = s.time;
      s.caught[p.vtype]++;
      emit({ type: 'slapOk', time: s.time, id: p.id, vtype: p.vtype, points: r.points, bonus: r.bonus });
      emit({ type: 'corrected', time: s.time, id: p.id, vtype: p.vtype });
    } else {
      s.wrongSlaps++;
      emit({ type: 'slapWrong', time: s.time, id: p.id, points: r.points, count: s.wrongSlaps });
      if (s.wrongSlaps >= cfg.maxWrongSlaps) end('A', s.time);
    }
    refresh();
    return { ok: true, ...r };
  }

  refresh();

  return {
    config: cfg,
    plan,
    get passengers() { return active; },
    get state() {
      const ph = phaseAt(s.time, cfg);
      const occupancy = occupancyAt(plan, s.time);
      const tp = s.tap;
      return {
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
        wrongSlaps: s.wrongSlaps,
        whiteTaps: s.whiteTaps,
        caught: { ...s.caught },
        tapTarget: tp ? tp.id : null,
        tapPhase: tp ? tp.phase : 'none',
        windowLeft: tp && tp.phase === 'window' ? q(tp.windowEnd - s.time) : 0,
        ending: s.ending,
      };
    },
    setPlayer({ x, z } = {}) {
      if (x != null) player.x = x;
      if (z != null) player.z = z;
    },
    moveSpeedFactor() {
      const occ = occupancyAt(plan, s.time);
      const red = cfg.lightThresholds[2];
      const f = 1 - (1 - cfg.redSpeedFactor) * Math.min(1, occ / red);
      return f;
    },
    step,
    tap,
    slap,
    drainEvents() { const e = events; events = []; return e; },
    results() {
      return computeResults({ passengers: all, time: s.time, score: s.score, wrongSlaps: s.wrongSlaps, whiteTaps: s.whiteTaps, ending: s.ending }, cfg);
    },
    /** 測試／除錯用：時間 t 的判定情境 */
    contextAt: ctxAt,
  };
}

