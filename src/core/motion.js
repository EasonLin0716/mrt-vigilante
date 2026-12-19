// 乘客位置的簡單運動學：站位、座位、上下車走向車門（walkSpeed m/s）、擋門角色退出車門。
// 擋門違規者站在門口中線（layout 的 doorMid），經過那扇門的人走 enterLane/exitLane 從他兩側擠過。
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
export function alightPath(p) {
  const d = doorPts(p.exitDoor, p.exitLane || 0);
  return [...route(SPOTS[p.spot], d.edge), d.platform];
}

/**
 * @param stepOutActive (p, stepOut) => boolean：這次開門是否要退出車門
 * @returns { x, z, heading, seated, walking, outside }
 */
export function passengerPose(p, t, stepOutActive, cfg = CONFIG) {
  const v = cfg.walkSpeed;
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
  // 下車
  if (p.exitDoor) {
    const pts = alightPath(p);
    const n = pts.length;
    const t0 = p.exitTime - pathLength(pts.slice(0, n - 1)) / v; // 剛好在 exitTime 走到門檻
    if (t >= t0) {
      const w = walk(pts, t0, t, v);
      if (w) return { x: w.x, z: w.z, heading: w.heading, seated: false, walking: true, outside: t >= p.exitTime };
      return { x: pts[n - 1].x, z: pts[n - 1].z, heading: headingOf(pts[n - 2], pts[n - 1]), seated: false, walking: false, outside: true };
    }
  }
  // 擋門角色：開門後退到門外讓出門口，等上下車結束才走回原位（剛好在上車結束 boardEnd 回到原位、關門前進車）
  for (const so of p.stepOuts || []) {
    if (t < so.start || !stepOutActive(p, so)) continue;
    const d = doorPts(p.door);
    // 站門中線的（被打對後的擋門違規者）退到門外後再往旁邊讓一步，不擋上車的人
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
  return { x: home.x, z: home.z, heading: homeHeading, seated: spot.type === 'seat', walking: false, outside: false };
}
