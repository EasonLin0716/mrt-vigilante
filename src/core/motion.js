// 乘客位置的簡單運動學：站位、座位、上下車走向車門（walkSpeed m/s）、擋門角色退出車門。
// 擋門違規者站在門口中線（layout 的 doorMid），經過那扇門的人走 enterLane/exitLane 從他兩側擠過。
// 讓座俠：p.swap = { at, to, hero } 表示 at 起換到 to 站位（坐著的人起身走到站位、讓座俠走進座位）；換不換由 game 的 swapActive 決定（讓座俠在那之前被抓到就不換）。
// 車內走位一律經 layout 的 route()：先沿 z 退到走道帶、在走道裡走、再橫移進座位或門區，不穿過座椅、擋風玻璃與立柱。
// 全部是時間的純函數；view 只負責插值與動畫。
import { CONFIG } from './config.js';
import { SPOTS, HALF_WIDTH, PLATFORM_X, DOOR_Z, sideSign, route } from './layout.js';
import { arrivalTime } from './schedule.js';

const dist = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
const headingOf = (a, b) => Math.atan2(b.x - a.x, b.z - a.z); // 0 = 面向 +z

/** 沿折線行走；t0 為出發時刻。回傳 null 表示 t 不在行走期間。 */
function walk(points, t0, t, speed) {
  if (t < t0) return null;
  let d = (t - t0) * speed;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    const len = dist(a, b);
    if (d <= len) {
      const f = len ? d / len : 1;
      return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, heading: headingOf(a, b), seg: i, last: i + 2 === points.length };
    }
    d -= len;
  }
  return null;
}

const pathLength = (pts) => pts.slice(1).reduce((s, b, i) => s + dist(pts[i], b), 0);

/** lane：沿 z 的偏移（門中間有擋門違規者時，上下車的人從他兩側擠過）。 */
function doorPts(door, lane = 0) {
  const s = sideSign(door[0]);
  const z = DOOR_Z[Number(door[1])] + lane;
  return { edge: { x: s * HALF_WIDTH, z }, platform: { x: s * PLATFORM_X, z } };
}

/** 上車：月台 → 門檻 → 車內路線 → 站位。下車：站位 → 車內路線 → 門檻 → 月台。（測試也用來檢查每段折線） */
export function boardPath(p) {
  const d = doorPts(p.enterDoor, p.enterLane || 0);
  return [d.platform, ...route(d.edge, SPOTS[p.spot])];
}
export function alightPath(p, spotId = finalSpot(p)) {
  const d = doorPts(p.exitDoor, p.exitLane || 0);
  return [...route(SPOTS[spotId], d.edge), d.platform];
}
/** 讓座換位的路線：原站位（讓座俠先讓開的話從讓開的位置 swap.aside）→ 新站位（swap.to）。 */
export function swapPath(p) {
  return route(p.swap.aside || SPOTS[p.spot], SPOTS[p.swap.to]);
}
/** 讓座俠讓開的那一小段（原站位 → swap.aside，沿走道帶直線）；沒有讓開時為 null。 */
export const asidePath = (p) => (p.swap?.aside ? [{ x: SPOTS[p.spot].x, z: SPOTS[p.spot].z }, p.swap.aside] : null);
/** 沿折線在 t 的位置（t0 之前在起點、走完停在終點）；生成器排讓座走位時用來檢查兩人不相撞。 */
export function pointAt(points, t0, t, speed = CONFIG.walkSpeed) {
  if (t <= t0) return points[0];
  return walk(points, t0, t, speed) || points[points.length - 1];
}
/** 無人被抓的時間線下，下車前最後的站位。 */
export const finalSpot = (p, active = true) => (p.swap && active ? p.swap.to : p.spot);
export { pathLength };

/**
 * @param stepOutActive (p, stepOut) => boolean：這次開門是否要退出車門
 * @returns { x, z, heading, seated, walking, outside }
 */
export function passengerPose(p, t, stepOutActive, cfg = CONFIG, swapActive = () => true) {
  const v = cfg.walkSpeed;
  const swap = p.swap && swapActive(p) ? p.swap : null;
  const spot = SPOTS[p.spot];
  const home = { x: spot.x, z: spot.z };
  const homeHeading = spot.heading ?? p.facing;
  // 上車
  if (p.enterDoor) {
    const pts = boardPath(p);
    const t0 = p.enterTime - dist(pts[0], pts[1]) / v;
    if (t < t0) return { x: pts[0].x, z: pts[0].z, heading: headingOf(pts[0], pts[1]), seated: false, walking: false, outside: true };
    const w = walk(pts, t0, t, v);
    // 最後一段橫移進座位：背對座位退進去（面向走道），不要面壁走到底再轉 180°
    if (w) return { x: w.x, z: w.z, heading: w.last && spot.type === 'seat' ? homeHeading : w.heading, seated: false, walking: true, outside: t < p.enterTime };
  }
  // 下車（從換位後的站位出發；生成器保證換位在起身下車之前走完。門神被抓到後從他移過去的位置出發，planRelocation 保證先走到）
  if (p.exitDoor) {
    const pts = alightPath(p, p.relocate ? p.relocate.to : finalSpot(p, !!swap));
    const n = pts.length;
    const t0 = p.exitTime - pathLength(pts.slice(0, n - 1)) / v; // 剛好在 exitTime 走到門檻
    if (t >= t0) {
      const w = walk(pts, t0, t, v);
      if (w) return { x: w.x, z: w.z, heading: w.heading, seated: false, walking: true, outside: t >= p.exitTime };
      return { x: pts[n - 1].x, z: pts[n - 1].z, heading: headingOf(pts[n - 2], pts[n - 1]), seated: false, walking: false, outside: true };
    }
  }
  // 門神被抓到後離開門口：relocate.at 起沿車內路線走到 relocate.to，之後一直待在那裡（座位就坐下）
  const rl = p.relocate;
  if (rl && t >= rl.at) {
    const to = SPOTS[rl.to];
    const w = walk(route(home, to), rl.at, t, v);
    if (w) return { x: w.x, z: w.z, heading: w.last && to.type === 'seat' ? to.heading : w.heading, seated: false, walking: true, outside: false };
    return { x: to.x, z: to.z, heading: to.heading ?? p.facing, seated: to.type === 'seat', walking: false, outside: false };
  }
  // 擋門角色：開門後退到門外讓出門口，等上下車結束才走回原位（剛好在上車結束 boardEnd 回到原位、關門前進車）
  for (const so of p.stepOuts || []) {
    if (t < so.start || !stepOutActive(p, so)) continue;
    const d = doorPts(p.door);
    // 站門中線的（被抓到後的擋門違規者）退到門外後再往旁邊讓一步，不擋上車的人
    const outPt = { x: d.platform.x, z: spot.type === 'doorMid' ? home.z + 0.9 : home.z };
    const out = [home, { x: d.edge.x, z: home.z }, outPt];
    const back = arrivalTime(so.station, cfg) + cfg.dwellPhases.boardEnd - pathLength(out) / v;
    const w1 = walk(out, so.start, t, v);
    if (t < back) {
      if (w1) return { ...w1, seated: false, walking: true, outside: Math.abs(w1.x) > HALF_WIDTH };
      return { ...outPt, heading: headingOf(outPt, home), seated: false, walking: false, outside: true };
    }
    const w2 = walk(out.slice().reverse(), back, t, v);
    if (w2) return { ...w2, seated: false, walking: true, outside: Math.abs(w2.x) > HALF_WIDTH };
  }
  // 讓座俠先讓開：aside.at 起往旁邊挪一步（面向座位），讓坐著的人出來，at 時再走進座位
  if (swap?.aside && t >= swap.aside.at && t < swap.at) {
    const w = walk(asidePath(p), swap.aside.at, t, v);
    if (w) return { x: w.x, z: w.z, heading: w.heading, seated: false, walking: true, outside: false };
    return { x: swap.aside.x, z: swap.aside.z, heading: homeHeading, seated: false, walking: false, outside: false };
  }
  // 讓座換位：at 起沿 swapPath 走到新站位；走進座位的最後一段背對座位退進去
  if (swap && t >= swap.at) {
    const to = SPOTS[swap.to];
    const w = walk(swapPath(p), swap.at, t, v);
    if (w) return { x: w.x, z: w.z, heading: w.last && to.type === 'seat' ? to.heading : w.heading, seated: false, walking: true, outside: false };
    return { x: to.x, z: to.z, heading: to.heading ?? p.facing, seated: to.type === 'seat', walking: false, outside: false };
  }
  return { x: home.x, z: home.z, heading: homeHeading, seated: spot.type === 'seat', walking: false, outside: false };
}
