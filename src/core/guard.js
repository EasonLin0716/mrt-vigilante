// 《捷運搗蛋鬼》的保全：整局的上下車排程與巡邏路線（docs/PRANKSTER-SPEC.md §2.3）。
// 用自己的亂數流 createRng(seed, 'guard')，不碰生成器的任何亂數流，所以糾察隊模式與既有種子的排程完全不變。
// 排程是建構式的（不用拒絕取樣）；位置是時間的純函數：每次來訪是一串「折線段」（legs），每段從 t0 起以 guardSpeed 走完，
// 走完後站在終點等下一段。車內折線一律出自 layout.route()，不穿過座椅、擋風玻璃與立柱。
import { CONFIG } from './config.js';
import { createRng } from './rng.js';
import { HALF_WIDTH, PLATFORM_X, DOOR_Z, doorId, sideSign, route } from './layout.js';
import { arrivalTime, doorSideOf, q } from './schedule.js';

const dist = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
const headingOf = (a, b) => Math.atan2(b.x - a.x, b.z - a.z); // 0 = 面向 +z
const lengthOf = (pts) => pts.slice(1).reduce((s, b, i) => s + dist(pts[i], b), 0);

/** 沿一段折線在時刻 t 的位置；走完後停在終點（face 有值就轉向 face）。 */
function legPose(leg, t, v) {
  let d = Math.max(0, t - leg.t0) * v;
  const pts = leg.pts;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], len = dist(a, b);
    if (d <= len && len > 0) {
      const f = d / len;
      return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, heading: headingOf(a, b), walking: t >= leg.t0 };
    }
    d -= len;
  }
  const n = pts.length, end = pts[n - 1];
  return { x: end.x, z: end.z, heading: leg.face ?? (n > 1 ? headingOf(pts[n - 2], end) : 0), walking: false };
}

/** 來訪 v 在時刻 t 的姿勢：取最後一段已經開始的折線。t 早於第一段時站在第一段起點。 */
export function guardPose(visit, t, cfg = CONFIG) {
  const legs = visit.legs, speed = cfg.prank.guardSpeed;
  let leg = legs[0];
  for (let i = 1; i < legs.length && legs[i].t0 <= t; i++) leg = legs[i];
  const p = t < leg.t0
    ? { x: leg.pts[0].x, z: leg.pts[0].z, heading: leg.pts.length > 1 ? headingOf(leg.pts[0], leg.pts[1]) : 0, walking: false }
    : legPose(leg, t, speed);
  return { ...p, outside: t < visit.enterTime || t >= visit.exitTime };
}

/**
 * 整局的保全來訪（純函數、確定性）。
 * @param plan generatePlan 的結果（只讀：挑車門時避開有人守著的門口，免得跟站在門口中線的人疊在一起）
 * @returns visits[]：{ index, board, alight（站索引）, enterDoor, exitDoor, listFrom, enterTime, leaveAt, exitTime, listUntil, legs }
 *   listFrom：出現在月台上（到站那一刻）；enterTime／exitTime：穿過車門（只有這段期間算「在車上」）；leaveAt：停止巡邏、走向下車的門。
 */
export function planGuard(seed, plan, cfg = CONFIG) {
  const K = cfg.prank, v = K.guardSpeed, rng = createRng(seed, 'guard');
  const n = rng.int(...K.guardVisits);
  const [stayMin, stayMax] = K.guardStay, first = K.guardFirstStation, last = K.guardLastStation;
  // 建構式排站：每次先給最短停留，再把多出來的站數隨機分給「多待一站」與各個空檔
  let slack = (last - first) - n * stayMin - (n - 1) * K.guardGap;
  if (slack < 0) throw new Error(`planGuard：${n} 次來訪排不進 ${last - first} 站`);
  const stays = Array.from({ length: n }, () => stayMin);
  for (const i of rng.shuffle(stays.map((_, k) => k))) {
    const extra = Math.min(stayMax - stayMin, slack);
    if (extra > 0 && rng.chance(0.5)) { const add = rng.int(1, extra); stays[i] += add; slack -= add; }
  }
  const gaps = Array.from({ length: n + 1 }, () => 0); // 第一位之前、每兩位之間（另加 guardGap）、最後一位之後
  for (; slack > 0; slack--) gaps[rng.int(0, n)]++;

  const ps = plan?.passengers || [];
  const doorHeld = (door, k) => ps.some((p) => p.door === door && p.boardIndex <= k && p.alightIndex >= k);
  const pickDoor = (k) => {
    const side = doorSideOf(k), zones = rng.shuffle([0, 1, 2, 3]);
    return doorId(side, zones.find((z) => !doorHeld(doorId(side, z), k)) ?? zones[0]);
  };

  const visits = [];
  let k = first + gaps[0];
  for (let i = 0; i < n; i++) {
    const board = k, alight = k + stays[i];
    k = alight + K.guardGap + gaps[i + 1];
    const enterDoor = pickDoor(board), exitDoor = pickDoor(alight), dir = rng.chance(0.5) ? 1 : -1, aside = rng.chance(0.5) ? 1 : -1;
    visits.push(buildVisit({ index: i, board, alight, enterDoor, exitDoor, dir, aside }, cfg));
  }
  return visits;
}

function buildVisit(visit, cfg) {
  const K = cfg.prank, v = K.guardSpeed, Z = K.guardPatrolZ;
  const Db = arrivalTime(visit.board, cfg), Da = arrivalTime(visit.alight, cfg);
  const sIn = sideSign(visit.enterDoor[0]), zIn = DOOR_Z[Number(visit.enterDoor[1])];
  const sOut = sideSign(visit.exitDoor[0]), zOut = DOOR_Z[Number(visit.exitDoor[1])];
  const enterTime = q(Db + K.guardBoardAt), exitTime = q(Da + K.guardAlightAt);
  const legs = [];

  // 上車：月台上門旁邊 → 門前 → 門檻 → 車內路線 → 第一個巡邏端點
  const asidePt = { x: sIn * PLATFORM_X, z: zIn + visit.aside * K.guardPlatformAside };
  const platIn = { x: sIn * PLATFORM_X, z: zIn }, edgeIn = { x: sIn * HALF_WIDTH, z: zIn };
  let end = { x: 0, z: visit.dir * Z };
  const inPts = [asidePt, platIn, ...route(edgeIn, end)];
  const t0 = q(enterTime - (dist(asidePt, platIn) + dist(platIn, edgeIn)) / v);
  legs.push({ t0, pts: inPts, face: visit.dir > 0 ? Math.PI : 0, kind: 'board' });

  // 巡邏：端點停 guardEndPause 秒，再走到另一端
  let t = t0 + lengthOf(inPts) / v, dir = visit.dir;
  while (t < Da) {
    t += K.guardEndPause;
    const next = { x: 0, z: -dir * Z }, pts = route(end, next);
    legs.push({ t0: q(t), pts, face: dir > 0 ? 0 : Math.PI, kind: 'patrol' }); // 到另一端後轉身面向車廂
    t += lengthOf(pts) / v; end = next; dir = -dir;
  }

  // 下車：從巡邏中的位置走到那扇門邊，到站前 guardDoorWait 秒就站好等；leaveAt = 最晚還來得及的出發時刻（往回每 0.1 s 找）
  const waitPt = { x: sOut * K.guardWaitX, z: zOut }, target = Da - K.guardDoorWait;
  const probe = { legs, enterTime, exitTime: Infinity };
  let leaveAt = target, from = null, pts = null;
  for (;; leaveAt -= 0.1) {
    from = guardPose(probe, leaveAt, cfg);
    pts = route({ x: from.x, z: from.z }, waitPt);
    if (leaveAt + lengthOf(pts) / v <= target || leaveAt <= enterTime + 0.5) break;
  }
  leaveAt = q(leaveAt);
  while (legs.length > 1 && legs[legs.length - 1].t0 >= leaveAt) legs.pop();
  legs.push({ t0: leaveAt, pts, face: sOut < 0 ? -Math.PI / 2 : Math.PI / 2, kind: 'leave' });
  const edgeOut = { x: sOut * HALF_WIDTH, z: zOut }, platOut = { x: sOut * PLATFORM_X, z: zOut };
  legs.push({ t0: q(exitTime - dist(waitPt, edgeOut) / v), pts: [waitPt, edgeOut, platOut], kind: 'alight' });

  return { ...visit, listFrom: Db, enterTime, leaveAt, exitTime, listUntil: q(exitTime + dist(edgeOut, platOut) / v), legs };
}

/** 時刻 t 在場（月台上等、在車上、剛下車還在月台上）的那次來訪；沒有則 null。同時最多一位。 */
export function guardVisitAt(visits, t) {
  for (const v of visits) if (t >= v.listFrom && t < v.listUntil) return v;
  return null;
}
