// 遊戲狀態機：時間推進、喂（配合／嗆聲／喂錯人）、巴掌、結局（ARCHITECTURE「核心 API」，SPEC §6）。
import { CONFIG, VTYPES } from './config.js';
import { STATIONS, LAST_STATION } from './stations.js';
import { generatePlan, occupancyAt, orangeSince, planRelocation } from './generator.js';
import { phaseAt, scheduleEvents, arrivalTime, q } from './schedule.js';
import { lightOf } from './crowd.js';
import { passengerPose } from './motion.js';
import { judgeCallOut, callOutRoll, computeResults, isViolating, isDoorBlocking } from './rules.js';
import { createPrankGame } from './prank.js';

/** mode：'vigilante'（預設，《捷運糾察隊》）或 'prank'（《捷運搗蛋鬼》，見 prank.js；同一顆種子的乘客與人流相同）。 */
export function createGame({ seed = 1, config, mode = 'vigilante' } = {}) {
  if (mode === 'prank') return createPrankGame({ seed, config });
  const cfg = config ? { ...CONFIG, ...config } : CONFIG;
  const plan = generatePlan(seed, cfg);
  const all = plan.passengers;
  for (const p of all) {
    Object.assign(p, {
      pos: { x: 0, z: 0 }, heading: 0, seated: false, walking: false,
      look: { bag: null, phone: null, snack: null, talking: false, gesturing: false, blockingDoor: false, crossArms: false, steppedOut: false, dots: false,
        elder: !!p.elder, nagging: false, nagged: false, say: null, taunt: false, huh: false },
      turned: false, slapped: false, corrected: false, correctedAt: null, relocate: null,
      attempts: 0, taunt: null, huh: null, // 喂對幾次（callOutRoll 的 attempt）、嗆聲窗口 { from, until, attempt }、喂錯人反應 { t0, until }
    });
  }

  const sched = scheduleEvents(cfg);
  for (const p of all) {
    if (p.kind === 'violator' && p.violationStart != null) sched.push({ type: 'violationStart', time: p.violationStart, id: p.id, vtype: p.vtype });
    // 讓座俠逼讓座成功的那一刻（他在那之前被抓到就不發出）
    if (p.kind === 'violator' && p.vtype === 'yield') sched.push({ type: 'seatSwap', time: p.swapAt, id: p.id, victim: p.yieldVictim });
  }
  sched.sort((a, b) => a.time - b.time);
  let schedPtr = 0;

  const endIdx = Math.max(1, Math.min(LAST_STATION, cfg.endStation ?? LAST_STATION)); // 終點站（全程淡水、短程東門）
  const total = arrivalTime(endIdx, cfg);
  const s = {
    time: 0, score: 0, wrongSlaps: 0, wrongCalls: 0, ending: null,
    callOuts: 0, complied: 0, tauntSlaps: 0, bonuses: 0,
    caught: Object.fromEntries(VTYPES.map((v) => [v, 0])),
  };
  const taunting = new Set(); // 嗆聲窗口開著的乘客 id（可以同時好幾位）
  const OPTION_IDS = cfg.callOutOptions.map((o) => o.id);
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

  // 擋門干擾者每次都退；門神被抓到後會離開門口（relocate），留在門口的（來不及走）才照舊退出門外讓人
  const stepOutActive = (p, so) => p.kind === 'decoy' || (p.corrected && !p.relocate && so.start > p.correctedAt);
  const relocated = []; // 這局被移走的門神保留的位置 { spot, from, to }
  // 讓座換位只在讓座俠沒被抓到時發生（抓到一定在讓座之前：喂對要違規成立，嗆聲窗口在讓座那一刻跟著結束）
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
      L.phone = null; L.snack = null; L.talking = false; L.gesturing = false; L.blockingDoor = false; L.crossArms = false; L.dots = false;
      L.steppedOut = p.door != null && pose.outside;
      if (p.kind === 'violator' && p.vtype === 'drama' && started(p.violationStart)) L.phone = p.corrected ? 'buds' : 'loud';
      else if (p.kind === 'decoy' && p.vtype === 'drama' && started(p.behaviorStart)) L.phone = 'buds';
      else if (p.usesPhone) L.phone = 'quiet';
      // 吃鹹酥雞（內部 id 仍是 gum）：違規者上車時拎著封好的紙袋（合法），violationStart 打開開吃，被抓到後折好收起來拎著；
      // 干擾者整趟拎著封好的紙袋，behaviorStart 起講電話／聊天、比手勢（拎袋子合法，吃才違規）
      if (p.vtype === 'gum') { L.snack = p.kind === 'violator' && started(p.violationStart) && !p.corrected ? 'eat' : 'carry'; L.phone = null; }
      if (p.kind === 'decoy' && p.vtype === 'gum' && started(p.behaviorStart)) { L.talking = true; L.gesturing = true; }
      // 門神：開門守門時擋在門口（頭上「……」）；被抱怨過之後門關了也一直抱胸（可打），見 rules.isViolating
      if (p.kind === 'violator' && p.vtype === 'door') {
        const on = isViolating(p, ctx, cfg);
        L.blockingDoor = L.dots = on && isDoorBlocking(p, ctx, cfg);
        L.crossArms = on;
        if (on) L.phone = null; // 抱胸時手上不拿手機（手機會蓋掉抱胸的手）
      }
      // 對話泡泡：讓座俠碎念；擋門時卡住的下車乘客抱怨（擋門違規者已被抓到就不說）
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
      if (ds && t >= ds.t0 && t < ds.t1 && !all[ds.blocker].corrected) L.say = { set: ds.set, line: ds.line, text: lines[ds.set][ds.line], t0: ds.t0 };
      // 門神回嗆：每句抱怨之後 0.6–0.9 s「乾你屁事」，顯示 2 s；兩句重疊時取最晚開口的那句。to = 抱怨的人的位置（view 轉頭瞪他）
      if (p.retorts && !p.corrected) {
        for (let i = p.retorts.length - 1; i >= 0; i--) {
          const r = p.retorts[i];
          if (t >= r.t0 && t < r.t1) { const o = all[r.to]; L.say = { set: 'retort', line: 0, text: lines.retort[0], t0: r.t0, to: { x: o.pos.x, z: o.pos.z } }; break; }
        }
      }
      // 嗆聲「不爽打我啊」（窗口內一直顯示）蓋過其他台詞；喂錯人的「蛤？」次之
      L.taunt = !!p.taunt;
      L.huh = !L.taunt && !!p.huh && t >= p.huh.t0 && t < p.huh.until;
      if (L.taunt) L.say = { set: 'taunt', line: 0, text: cfg.tauntLine, t0: p.taunt.from };
      else if (L.huh) L.say = { set: 'huh', line: 0, text: cfg.huhLine, t0: p.huh.t0 };
      L.talking = L.talking || !!L.say;
      p.turned = L.taunt || L.huh; // 轉過來面向玩家
    }
  }

  function end(kind, t) {
    s.ending = kind;
    s.time = t;
    for (const id of taunting) all[id].taunt = null;
    taunting.clear();
    emit({ type: 'ending', time: t, ending: kind });
  }

  function stopTaunt(p, t, reason) {
    p.taunt = null;
    taunting.delete(p.id);
    emit({ type: 'tauntEnd', time: t, id: p.id, reason });
  }
  /** 嗆聲中的人違規剛好結束（門關上、人數掉回黃燈、讓座、下車…），窗口跟著提早結束（SPEC §6） */
  function checkTaunts(t) {
    if (!taunting.size) return;
    const ctx = ctxAt(t);
    for (const id of [...taunting]) if (!isViolating(all[id], ctx, cfg)) stopTaunt(all[id], t, 'stopped');
  }
  const nextTauntEnd = () => { let n = Infinity; for (const id of taunting) n = Math.min(n, all[id].taunt.until); return n; };

  function step(dt) {
    if (s.ending || !(dt > 0)) return;
    const target = q(s.time + dt);
    while (!s.ending) {
      const nSched = schedPtr < sched.length ? sched[schedPtr].time : Infinity;
      const nTaunt = nextTauntEnd();
      const n = Math.min(nSched, nTaunt);
      if (n > target) break;
      s.time = n;
      if (nSched <= nTaunt) {
        const e = sched[schedPtr++];
        if (e.type === 'seatSwap' && all[e.id].corrected) continue;
        emit({ ...e });
        if (e.type === 'arrive' && e.station === endIdx) end('normal', total);
        else checkTaunts(n);
      } else {
        for (const id of [...taunting]) if (all[id].taunt.until <= n) stopTaunt(all[id], n, 'expired');
      }
    }
    if (!s.ending) { s.time = target; checkTaunts(target); }
    refresh();
  }

  /** 抓到：乖乖配合或嗆聲後被打對。之後是合法乘客；門神 1.3 s 後離開門口 */
  function catchP(p) {
    p.corrected = true;
    p.correctedAt = s.time;
    s.caught[p.vtype]++;
    if (p.vtype === 'door') {
      p.relocate = planRelocation(plan, p, q(s.time + cfg.relocateDelay), cfg, relocated);
      if (p.relocate) relocated.push({ spot: p.relocate.to, from: p.relocate.at, to: p.exitTime });
    }
    emit({ type: 'corrected', time: s.time, id: p.id, vtype: p.vtype });
  }

  /**
   * 喂（SPEC §6）：option 是選項 id（config.callOutOptions，= vtype），distance 是玩家到他的距離。
   * → { ok, reason, result: 'comply'|'defy'|'wrong', correct, points, bonus }
   * ok:false（不計任何次數）：'ended' | 'far' | 'none'（不在 game.passengers）| 'taunting'（正在嗆聲）| 'option'（不認得的選項）
   */
  function callOut(id, option, distance) {
    const no = (reason) => ({ ok: false, reason, result: null, correct: false, points: 0, bonus: 0 });
    if (s.ending) return no('ended');
    if (!(distance <= cfg.callOutDistance)) return no('far');
    const p = active.find((x) => x.id === id);
    if (!p) return no('none');
    if (p.taunt) return no('taunting');
    if (!OPTION_IDS.includes(option)) return no('option');
    s.callOuts++;
    const j = judgeCallOut(p, option, ctxAt(s.time), cfg);
    if (!j.right) {
      s.wrongCalls++;
      p.huh = { t0: s.time, until: q(s.time + cfg.huhDuration) };
      emit({ type: 'callOut', time: s.time, id, option, result: 'wrong' });
      emit({ type: 'wrongCall', time: s.time, id, option, count: s.wrongCalls });
      if (s.wrongCalls >= cfg.maxWrongCalls) end('B', s.time);
      refresh();
      return { ok: true, reason: null, result: 'wrong', correct: false, points: 0, bonus: 0 };
    }
    const attempt = p.attempts++;
    p.huh = null;
    if (callOutRoll(seed, p.id, attempt, cfg)) {
      const points = cfg.pointsComply + j.bonus;
      s.score += points; s.complied++;
      if (j.bonus) s.bonuses++;
      emit({ type: 'callOut', time: s.time, id, option, result: 'comply', attempt });
      emit({ type: 'comply', time: s.time, id, vtype: p.vtype, points, bonus: j.bonus });
      catchP(p);
      refresh();
      return { ok: true, reason: null, result: 'comply', correct: true, points, bonus: j.bonus };
    }
    p.taunt = { from: s.time, until: q(s.time + cfg.tauntWindow), attempt };
    taunting.add(p.id);
    emit({ type: 'callOut', time: s.time, id, option, result: 'defy', attempt });
    emit({ type: 'taunt', time: s.time, id, until: p.taunt.until });
    refresh();
    return { ok: true, reason: null, result: 'defy', correct: true, points: 0, bonus: 0 };
  }

  /**
   * 巴掌（SPEC §6）：不用先喂，1.2 m 內誰都能打。只有嗆聲窗口內（而且違規還在）的人算打對 +150，其他一律打錯 −150。
   * → { ok, reason, correct, points, bonus }；ok:false（不計分）：'ended' | 'none' | 'far'
   */
  function slap(id, distance) {
    const no = (reason) => ({ ok: false, reason, correct: false, points: 0, bonus: 0 });
    if (s.ending) return no('ended');
    const p = id == null ? null : active.find((x) => x.id === id);
    if (!p) return no('none');
    if (!(distance <= cfg.slapDistance)) return no('far');
    const ok = !!p.taunt && s.time < p.taunt.until && isViolating(p, ctxAt(s.time), cfg);
    p.slapped = true;
    if (ok) {
      p.taunt = null; taunting.delete(p.id);
      s.score += cfg.pointsTauntSlap; s.tauntSlaps++;
      emit({ type: 'slapOk', time: s.time, id: p.id, vtype: p.vtype, points: cfg.pointsTauntSlap, bonus: 0 });
      catchP(p);
    } else {
      if (p.taunt) stopTaunt(p, s.time, 'stopped');
      s.score += cfg.pointsWrong; s.wrongSlaps++;
      emit({ type: 'slapWrong', time: s.time, id: p.id, points: cfg.pointsWrong, count: s.wrongSlaps });
      if (s.wrongSlaps >= cfg.maxWrongSlaps) end('A', s.time);
    }
    refresh();
    return { ok: true, reason: null, correct: ok, points: ok ? cfg.pointsTauntSlap : cfg.pointsWrong, bonus: 0 };
  }

  refresh();

  return {
    mode: 'vigilante',
    config: cfg,
    seed,
    endStation: endIdx,
    duration: total,
    plan,
    get passengers() { return active; },
    get state() {
      const ph = phaseAt(s.time, cfg);
      const occupancy = occupancyAt(plan, s.time);
      let latest = null; // 最近開的嗆聲窗口（HUD 倒數環）
      for (const id of taunting) { const t = all[id].taunt; if (!latest || t.from > latest.from) latest = { ...t, id }; }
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
        wrongCalls: s.wrongCalls,
        callOuts: s.callOuts, complied: s.complied, tauntSlaps: s.tauntSlaps, bonuses: s.bonuses,
        caught: { ...s.caught },
        taunting: [...taunting],
        taunt: latest ? { id: latest.id, left: q(latest.until - s.time) } : null,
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
    callOut,
    slap,
    drainEvents() { const e = events; events = []; return e; },
    results() {
      return computeResults({ passengers: all, time: s.time, score: s.score, ending: s.ending,
        callOuts: s.callOuts, complied: s.complied, tauntSlaps: s.tauntSlaps, bonuses: s.bonuses, wrongCalls: s.wrongCalls, wrongSlaps: s.wrongSlaps }, cfg);
    },
    /** 測試／除錯用：時間 t 的判定情境 */
    contextAt: ctxAt,
  };
}

