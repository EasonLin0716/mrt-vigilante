// 違規判定、計分與結算（SPEC §5、§6、§7）。全部是純函數。
import { CONFIG, VTYPES } from './config.js';
import { createRng } from './rng.js';

export const isOnBoard = (p, t) => t >= p.enterTime && t < p.exitTime;

/**
 * 此刻是否處於違規成立狀態（喂對與否、嗆聲窗口是否還在都以此判定）。
 * ctx: { time, occupancy, phase, stationIndex, dwellT, doorSide }
 */
export function isViolating(p, ctx, cfg = CONFIG) {
  if (p.kind !== 'violator' || p.corrected || !isOnBoard(p, ctx.time)) return false;
  switch (p.vtype) {
    case 'backpack':
      return ctx.occupancy >= cfg.lightThresholds[1];
    case 'drama':
    case 'gum':
      return ctx.time >= p.violationStart;
    case 'door':
      // 他那一側開門（開門後 0.3 s 起到關門）就成立，不論有沒有人上下車；上車站與下車站那次不算。
      // 另外：一旦有人抱怨過他（第一句抱怨開口那一刻 grudgeFrom 起），到他下車為止都可以打，門關了也算（SPEC §6）。
      return isDoorBlocking(p, ctx, cfg) || isDoorGrudge(p, ctx);
    case 'yield':
      // 從開始碎念到坐著的人被逼讓座（swapAt）為止；讓座之後他坐下了，違規結束
      return ctx.time >= p.violationStart && ctx.time < p.swapAt;
    default:
      return false;
  }
}

/** 擋門違規者此刻正在他那一側開著的門口守門（排程上的成立區間，p.intervals 與同時違規上限都只算這段）。 */
export function isDoorBlocking(p, ctx, cfg = CONFIG) {
  return ctx.phase === 'dwell' && ctx.doorSide === p.door[0]
    && ctx.stationIndex > p.boardIndex && ctx.stationIndex < p.alightIndex
    && ctx.dwellT >= cfg.dwellPhases.openEnd;
}

/** 擋門違規者被抱怨過之後（含門關上之後）的可打期間：第一句抱怨開口起到下車。呼叫端負責 corrected／在車上的判斷。 */
export const isDoorGrudge = (p, ctx) => p.grudgeFrom != null && ctx.time >= p.grudgeFrom;

/**
 * 這一次違規成立的起算時刻（眼明手快加分用）。
 * 背包：轉成橘燈那一刻，或上車時已是橘燈則為進入車廂那一刻。
 * 短劇／吃鹹酥雞（gum）／讓座俠：violationStart（開局違規者為 0；讓座俠是開始碎念那一刻）。
 * 擋門：正在守門（門開著）時是該次開門後 0.3 s（之後每次守門都重新起算，跟加入回嗆之前一樣）；
 * 門關著、只因被抱怨過而可打時，取這段可打期間最早的違規起點＝第一句抱怨那次開門後 0.3 s（grudgeSince），
 * 抱怨最快也在開門 0.45 s 後、門開 5 s，所以門關著打到他一定超過 2 s，不會有眼明手快。
 */
export function violationSince(p, ctx, cfg = CONFIG) {
  switch (p.vtype) {
    case 'backpack': return Math.max(p.enterTime, ctx.orangeSince ?? -Infinity);
    case 'drama':
    case 'gum':
    case 'yield': return p.violationStart;
    case 'door': return isDoorBlocking(p, ctx, cfg) ? ctx.dwellStart + cfg.dwellPhases.openEnd : p.grudgeSince;
    default: return null;
  }
}

/**
 * 喂判定（SPEC §6）：option 是選項 id（= vtype）。對方此刻正在做那一種違規才算喂對，否則是喂錯人。
 * → { right, bonus }；bonus 是眼明手快（只在乖乖配合時加）。
 */
export function judgeCallOut(p, option, ctx, cfg = CONFIG) {
  if (p.vtype !== option || !isViolating(p, ctx, cfg)) return { right: false, bonus: 0 };
  const since = violationSince(p, ctx, cfg);
  return { right: true, bonus: ctx.time - since <= cfg.bonusWindow + 1e-9 ? cfg.pointsBonus : 0 };
}

/**
 * 喂對之後配合（true）還是嗆聲（false）。純函數：只看 (seed, 乘客 id, 第幾次喂對)，用自己的亂數流，
 * 不碰生成器的任何亂數流，既有種子的排程不變。
 */
export function callOutRoll(seed, id, attempt, cfg = CONFIG) {
  return createRng(seed, `callout-${id}-${attempt}`).next() < cfg.complyChance;
}

export function titleFor(ratio, cfg = CONFIG) {
  return cfg.titles.find((t) => ratio >= t.min - 1e-9).title;
}

/**
 * 結算。分母只算到 time 為止「確實成立過」的違規者（p.intervals 為無人被抓時間線的成立區間，
 * 被抓到的人一定成立過）。抓到 = 乖乖配合 + 嗆聲後被呼巴掌。
 * tally：{ callOuts, complied, tauntSlaps, bonuses, wrongCalls, wrongSlaps }（缺的當 0）。
 */
export function computeResults({ passengers, time, score, ending, ...tally }, cfg = CONFIG) {
  const byType = {};
  for (const v of VTYPES) byType[v] = { caught: 0, missed: 0, denominator: 0 };
  for (const p of passengers) {
    if (p.kind !== 'violator') continue;
    const established = p.corrected || (p.intervals || []).some(([s]) => s <= time);
    if (!established) continue;
    const r = byType[p.vtype];
    r.denominator++;
    if (p.corrected) r.caught++; else r.missed++;
  }
  const caught = VTYPES.reduce((s, v) => s + byType[v].caught, 0);
  const denominator = VTYPES.reduce((s, v) => s + byType[v].denominator, 0);
  const ratio = denominator ? caught / denominator : 0;
  const n = (k) => tally[k] ?? 0;
  return {
    ...byType,
    caught, denominator, ratio,
    callOuts: n('callOuts'), complied: n('complied'), tauntSlaps: n('tauntSlaps'), bonuses: n('bonuses'),
    wrongCalls: n('wrongCalls'), wrongSlaps: n('wrongSlaps'), score,
    ending,
    title: ending === 'normal' ? titleFor(ratio, cfg) : null,
  };
}
