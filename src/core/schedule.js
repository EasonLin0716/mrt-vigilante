// 時間表（SPEC §2）：25 段 × 19.2 s、24 次停靠 × 5 s，共 600 s。
import { CONFIG } from './config.js';
import { STATIONS, LAST_STATION } from './stations.js';

export const q = (x) => Math.round(x * 1e6) / 1e6; // 模擬時間以微秒量化，避免浮點邊界誤差

/** 抵達第 k 站（k ≥ 1）的時間，也就是該站停靠的起點。 */
export function arrivalTime(k, cfg = CONFIG) {
  return q(k * cfg.segmentDuration + (k - 1) * cfg.dwellDuration);
}

/** 第 k 段（從第 k 站開出）的起點。 */
export function departTime(k, cfg = CONFIG) {
  return k === 0 ? 0 : q(arrivalTime(k, cfg) + cfg.dwellDuration);
}

export function totalDuration(cfg = CONFIG) {
  return arrivalTime(LAST_STATION, cfg);
}

export function doorSideOf(k) {
  return STATIONS[k]?.doorSide ?? null;
}

/** 時間 t 的時刻表狀態。 */
export function phaseAt(t, cfg = CONFIG) {
  const total = totalDuration(cfg);
  if (t >= total) {
    return { phase: 'ended', segmentIndex: LAST_STATION - 1, stationIndex: LAST_STATION, nextStation: null, doorSide: null, nextDoorSide: null, dwellT: 0, dwellStart: total, segT: cfg.segmentDuration };
  }
  const cycle = cfg.segmentDuration + cfg.dwellDuration;
  let i = Math.floor(q(t / cycle));
  let local = q(t - departTime(i, cfg));
  if (local < 0) { i -= 1; local = q(t - departTime(i, cfg)); }
  if (local < cfg.segmentDuration) {
    return { phase: 'run', segmentIndex: i, stationIndex: i, nextStation: i + 1, doorSide: null, nextDoorSide: doorSideOf(i + 1), dwellT: 0, dwellStart: null, segT: local };
  }
  const k = i + 1;
  return { phase: 'dwell', segmentIndex: i, stationIndex: k, nextStation: k + 1, doorSide: doorSideOf(k), nextDoorSide: doorSideOf(k + 1), dwellT: q(local - cfg.segmentDuration), dwellStart: arrivalTime(k, cfg), segT: cfg.segmentDuration };
}

/** 整趟的固定事件（depart/arrive/doorOpen/alightEnd/doorClose），依時間排序。 */
export function scheduleEvents(cfg = CONFIG) {
  const ev = [{ type: 'depart', time: 0, station: 0 }];
  for (let k = 1; k <= LAST_STATION; k++) {
    const t = arrivalTime(k, cfg);
    ev.push({ type: 'arrive', time: t, station: k });
    if (k === LAST_STATION) break;
    ev.push({ type: 'doorOpen', time: t, station: k, side: doorSideOf(k) });
    ev.push({ type: 'alightEnd', time: q(t + cfg.dwellPhases.alightEnd), station: k });
    ev.push({ type: 'doorClose', time: q(t + cfg.dwellPhases.boardEnd), station: k });
    ev.push({ type: 'depart', time: departTime(k, cfg), station: k });
  }
  return ev;
}
