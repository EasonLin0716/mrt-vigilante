// 車廂座標與站位（ARCHITECTURE「座標」段）。
export const HALF_WIDTH = 1.45;
export const DOOR_Z = Object.freeze([-7.5, -2.5, 2.5, 7.5]);
export const DOOR_WIDTH = 1.3;
export const PLATFORM_X = 1.9;   // 月台上離車門的位置（|x|）
export const DOOR_INSIDE_X = 1.15;
export const DOOR_MID_X = 1.1;    // 擋門違規者：站在門口正中間
export const LANE_OFFSET = 0.4;   // 門中間有人擋時，上下車的人從他兩側（門中心 z ± 0.4）擠過
export const PLAYER_START = Object.freeze({ x: 0, z: -9.6 }); // 與 src/main.js 的 START 一致
export const OPENER_SPOT = Object.freeze({ x: 0, z: -7.6 });   // 開局違規者：玩家起點正前方 2 m

// 車內障礙（view 的 src/view/car.js 也從這裡取，兩邊同一份數字）：
// 長條座椅貼兩側牆、深 0.45 m（前緣 |x| = 1.0）；靠門的椅端各有一片擋風玻璃加黃色立柱（|x| ≥ HALF_WIDTH - POLE_IN = 0.96），
// 中段長椅另有一根不鏽鋼立柱（z = 椅段中點 + 1.05、同樣 |x| = 0.96）。
export const BENCH_RUNS = Object.freeze([[-10.6, -8.3], [-6.7, -3.3], [-1.7, 1.7], [3.3, 6.7], [8.3, 10.6]].map(Object.freeze));
export const BENCH_DEPTH = 0.45;
export const POLE_IN = 0.49;

// ---------- 走位路線（乘客不穿過座椅、擋風玻璃與立柱）----------
// 車內可以直線走的凸區域：
//   走道帶 |x| ≤ AISLE_X（離椅前緣 0.3 m、離立柱面 0.22 m，裡面沒有任何障礙）；
//   門區 |z - 門中心| ≤ DOOR_BAY（兩側擋風玻璃之間，牆到牆，含門外月台）；
//   自己座位正前方的入座小走道（同一個 z，從 AISLE_X 到座位）。
// 任兩點的路線 = 起點 →（若在走道帶外）同 z 退到走道帶邊 →（距離遠時）往走道中線靠 → 終點那側的走道帶邊 → 終點。
export const AISLE_X = 0.7;
export const DOOR_BAY = 0.6;
const LANE_X = 0.3;      // 走道帶裡長距離行走靠中線一點，不貼著坐著的人的膝蓋
const LANE_MIN_DZ = 1.6; // z 相距超過這個才往中線靠

const sameBay = (a, b) => DOOR_Z.some((dz) => Math.abs(a.z - dz) <= DOOR_BAY && Math.abs(b.z - dz) <= DOOR_BAY);
const outOfAisle = (p) => Math.abs(p.x) > AISLE_X + 1e-9;

/**
 * 車內兩點之間不穿過障礙的折線（含起訖點）。起訖點須在走道帶、門區或座位上（SPOTS 全部符合）。
 * 純函數、確定性；同門區內直接直線走。
 */
export function route(a, b) {
  if (sameBay(a, b)) return [a, b];
  const pts = [a];
  const ea = outOfAisle(a) ? { x: Math.sign(a.x) * AISLE_X, z: a.z } : null;
  const eb = outOfAisle(b) ? { x: Math.sign(b.x) * AISLE_X, z: b.z } : null;
  if (ea) pts.push(ea);
  const dz = b.z - a.z, dir = Math.sign(dz);
  if (Math.abs(dz) > LANE_MIN_DZ) {
    if (ea) pts.push({ x: Math.sign(a.x) * LANE_X, z: a.z + dir * 0.6 });
    if (eb) pts.push({ x: Math.sign(b.x) * LANE_X, z: b.z - dir * 0.6 });
  }
  if (eb) pts.push(eb);
  pts.push(b);
  return pts;
}

export const sideSign = (side) => (side === 'L' ? -1 : 1);

export function zoneOf(z) {
  let best = 0;
  for (let j = 1; j < DOOR_Z.length; j++) if (Math.abs(z - DOOR_Z[j]) < Math.abs(z - DOOR_Z[best])) best = j;
  return best;
}

export const doorId = (side, zone) => `${side}${zone}`;
export const doorPoint = (door, x = HALF_WIDTH) => ({ x: sideSign(door[0]) * x, z: DOOR_Z[Number(door[1])] });

function buildSpots() {
  const spots = [];
  const add = (type, x, z, extra = {}) => spots.push(Object.freeze({ id: spots.length, type, x, z, zone: zoneOf(z), ...extra }));
  for (const side of ['L', 'R']) {
    const s = sideSign(side);
    const heading = side === 'L' ? Math.PI / 2 : -Math.PI / 2; // 面向走道
    for (const c of [-5, 0, 5]) for (const o of [-1.4, -0.7, 0, 0.7, 1.4]) add('seat', s * 1.15, c + o, { side, heading });
    for (const z of [-10.1, -9.3, 9.3, 10.1]) add('seat', s * 1.15, z, { side, heading });
  }
  for (const x of [-0.4, 0.4]) for (let i = 0; i < 18; i++) add('aisle', x, -10.2 + 1.2 * i);
  for (const side of ['L', 'R']) {
    for (let j = 0; j < 4; j++) for (const o of [-0.55, 0.55]) {
      add('door', sideSign(side) * 1.05, DOOR_Z[j] + o, { side, door: doorId(side, j), heading: side === 'L' ? -Math.PI / 2 : Math.PI / 2 });
    }
  }
  // 以下只給特定角色用（人流不會抽到）：擋門違規者站的門口中線，以及開局違規者的位置。
  for (const side of ['L', 'R']) {
    for (let j = 0; j < 4; j++) add('doorMid', sideSign(side) * DOOR_MID_X, DOOR_Z[j], { side, door: doorId(side, j), heading: side === 'L' ? -Math.PI / 2 : Math.PI / 2 });
  }
  add('opener', OPENER_SPOT.x, OPENER_SPOT.z, { heading: Math.PI }); // 走道正中、面向後方的玩家起點
  return Object.freeze(spots);
}

export const SPOTS = buildSpots();
