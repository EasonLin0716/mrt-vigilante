// 乘客：Quaternius「Ultimate Modular Men / Women」(CC0) 低多邊形蒙皮角色，介面與 person-models.js（舊的程序人偶）相同，可用 ?people=legacy 切回。
// export createPeople(B, scene) → { ready: Promise, sync(passengers, dt, player{x,z}), hit(id), glare(id, sec), pickPredicate(mesh), rigOf(id), stats(), dispose() }
//   ready 在模型載入、預先建好一批人之後 resolve；失敗時 reject（由 people.js 換回舊人偶）。載入完成前 sync() 不畫任何人。
// 素材：assets/people/<body>.glb（tools/build-people.mjs 打包：一個 primitive、21 根骨頭、手指烘成微握、頂點槽位在 uv.x），所有人共用一個 vertex-colour 材質，
//   每人一次 draw call；換衣服＝換一份上好色的 Geometry（同一 outfit 的人共用）。
// 動作全部程序化（素材沒有坐姿；站、走、坐、滑手機、轉頭、被打都在這裡擺），沿用舊人偶的關節角度慣例：
//   每個部位有一個「舊人偶座標系」的累積旋轉 C（Babylon 歐拉角，0＝手臂下垂、站直），骨頭姿勢 W = mirror(C) · H · W0，
//   W0 是素材靜止姿勢（T-pose）在 glTF 場景空間的旋轉，H 把 T-pose 的手臂轉成下垂。glTF 場景空間與舊座標系只差 x 鏡像。
//   手上拿東西或手勢（滑手機、抱胸、說話手勢、吃鹹酥雞、抓背包肩帶）不用歐拉角：HOLD 指定手機中心或手腕位置與手的朝向，solveHold 以兩骨 IK 直接算出上臂、前臂、手的 C。
//   手指沒有骨頭：打包時已烘成放鬆微握（tools/build-people.mjs gripPose），手機以 GRIP 偏移放進掌心。
// heading 為 Babylon rotation.y：0 面向 +z，π/2 面向 +x。拾取用每人一個隱形方塊（不對蒙皮 mesh 拾取）。

const MODEL_SCALE = .93;          // 素材身高約 1.85 m（含頭髮）→ ×.93×(.93–1.0) ≈ 1.60–1.73 m
const SEAT_HIP = .50, SEAT_BACK = .06;
const POOL_PER_BODY = 12;
const BODIES = ['m_casual', 'm_casual2', 'm_suit', 'w_casual', 'w_formal', 'w_suit'];
const SLOT = { skin: 0, top: 1, bottom: 2, shoes: 3, hair: 4, eyes: 5, detail: 6, shirt: 7, brows: 9, sole: 10, skinDark: 11 };
const OUTFITS = [
  { body: 'm_casual', skin: '#e2bd9a', hair: '#1f1c1c', top: '#3d5a80', bottom: '#2f3540', shoes: '#ececec', sole: '#d8d0bf' },
  { body: 'w_casual', skin: '#ecc8a6', hair: '#2a2321', top: '#e7dfd2', bottom: '#5a6f86', shoes: '#9a6e69' },
  { body: 'm_suit', skin: '#d6a985', hair: '#141212', top: '#2b2f38', bottom: '#2b2f38', shirt: '#f2f2ee', detail: '#7a2630', shoes: '#1e1b1b' },
  { body: 'w_formal', skin: '#e8c3a0', hair: '#3b2a22', top: '#8c7a93', detail: '#d9c37a', shoes: '#2d2a2a' },
  { body: 'm_casual2', skin: '#c89474', hair: '#221d1d', top: '#6b7d5e', bottom: '#c2b49a', shoes: '#40362f', sole: '#f0f0f0' },
  { body: 'w_suit', skin: '#e0b896', hair: '#141212', top: '#3a4150', bottom: '#3a4150', shirt: '#f2f2ee', shoes: '#1e1b1b' },
  { body: 'm_casual', skin: '#d2a07c', hair: '#2a2321', top: '#d9893f', bottom: '#3a3f47', shoes: '#2d2a2a', sole: '#ececec' },
  { body: 'w_casual', skin: '#d9ae8a', hair: '#4b3328', top: '#c96f6f', bottom: '#2c2c33', shoes: '#ececec' },
  { body: 'm_casual2', skin: '#b98262', hair: '#141212', top: '#f2f2ee', bottom: '#24282f', shoes: '#2d2a2a', sole: '#d8d0bf' },
  { body: 'w_formal', skin: '#ecc8a6', hair: '#141212', top: '#2f6f6a', detail: '#e0c070', shoes: '#3c3734' },
  { body: 'm_suit', skin: '#e0b896', hair: '#8f8b85', top: '#585d63', bottom: '#45494f', shirt: '#dfe6ee', detail: '#2e3a4f', shoes: '#2a2420' },
  { body: 'w_casual', skin: '#cf9d7a', hair: '#3a2c26', top: '#a33a46', bottom: '#b7a88f', shoes: '#cfc8b8' },
  // 長輩（讓座俠與長輩干擾者，look.elder）：白髮或灰髮、毛衣背心、卡其褲。放在最後，一般乘客的 hash % BASE_OUTFITS 不會抽到
  { body: 'm_casual2', skin: '#d0a07e', hair: '#ecebe6', top: '#7d6a55', bottom: '#b9ad94', shoes: '#3a322c', sole: '#2a2420' },
  { body: 'm_suit', skin: '#d6a985', hair: '#d9d8d3', top: '#5d5a52', bottom: '#6b6558', shirt: '#e9e3d4', detail: '#5d5a52', shoes: '#2a2420' },
  { body: 'm_casual', skin: '#c99a78', hair: '#b9b8b3', top: '#4e5d4a', bottom: '#8a8170', shoes: '#2d2a2a', sole: '#2a2420' },
  { body: 'w_casual', skin: '#dcb391', hair: '#d6d4d0', top: '#7b5a78', bottom: '#4b4a52', shoes: '#3c3734' },
  // 保全（《捷運搗蛋鬼》，look.guard）：深藍制服外套與長褲、淺藍襯衫、深色領帶；螢光黃背心直接塗在軀幹的三角形上（vest，見 outfitColors），不多一個 draw call
  { body: 'm_suit', skin: '#d6a985', hair: '#17171a', top: '#1c2a4d', bottom: '#172038', shirt: '#a9c4e6', detail: '#141d36', shoes: '#141416', sole: '#141416', vest: '#d4ec22' },
];
const BASE_OUTFITS = 12, ELDER_MEN = [12, 13, 14], ELDER_ALL = [12, 13, 14, 15], GUARD = 16;
// parents first; C = which legacy part's cumulative rotation the bone follows
const JOINTS = ['Root', 'Hips', 'Abdomen', 'Torso', 'Chest', 'Neck', 'Head',
  'Shoulder.L', 'UpperArm.L', 'LowerArm.L', 'Hand.L', 'Shoulder.R', 'UpperArm.R', 'LowerArm.R', 'Hand.R',
  'UpperLeg.L', 'LowerLeg.L', 'Foot.L', 'UpperLeg.R', 'LowerLeg.R', 'Foot.R'];

const SNACK_AT = { x: -.05, y: -.33, z: .27, ys: -.22, zs: .33 }; // 紙袋底部在胸口骨頭座標（+x 右、+y 上、+z 前；站著／坐著）
const GUARD_BADGE = { fy: -.1, fz: .135, by: -.1, bz: -.118 };     // 保全字牌在胸口骨頭座標：胸前、背後
const EAT_CYCLE = 3.6; // 一口鹹酥雞的循環秒數
const PHONE_KEY = { quiet: 1, buds: 2, loud: 3 }, BAG_KEY = { back: 1, front: 2, hand: 3 };
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
const ease = (dt, rate) => 1 - Math.exp(-rate * dt), mix = (a, b, t) => a + (b - a) * t;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function hash(v) { const s = String(v); let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }

// Small closed shapes with vertex colours for the accessories (same look as the legacy props).
function sculptor() {
  const positions = [], normals = [], colors = [], indices = [];
  const add = (points, faces, color) => {
    const n = points.map(() => [0, 0, 0]);
    for (const [a, b, c] of faces) {
      const p = points[a], q = points[b], r = points[c], u = q.map((v, i) => v - p[i]), v = r.map((w, i) => w - p[i]);
      const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      for (const k of [a, b, c]) for (let i = 0; i < 3; i++) n[k][i] += f[i];
    }
    for (const v of n) { const l = Math.hypot(...v) || 1; for (let i = 0; i < 3; i++) v[i] /= l; }
    const start = positions.length / 3, tint = rgb(color);
    points.forEach((p, i) => { positions.push(...p); normals.push(...n[i]); colors.push(...tint, 1); });
    for (const [a, b, c] of faces) indices.push(start + a, start + c, start + b);
  };
  const api = {
    stack(rings, color, sides = 10) {
      const points = [], faces = [];
      for (const [y, rx, rz = rx, oz = 0, ox = 0] of rings) for (let i = 0; i < sides; i++) { const a = i / sides * Math.PI * 2; points.push([ox + Math.cos(a) * rx, y, oz + Math.sin(a) * rz]); }
      for (let r = 1; r < rings.length; r++) for (let i = 0; i < sides; i++) { const j = (i + 1) % sides, a = (r - 1) * sides, b = r * sides; faces.push([a + i, b + i, b + j], [a + i, b + j, a + j]); }
      for (const [r, up] of [[0, false], [rings.length - 1, true]]) { const c = points.length, [y, , , oz = 0, ox = 0] = rings[r]; points.push([ox, y, oz]);
        for (let i = 0; i < sides; i++) { const j = (i + 1) % sides; faces.push(up ? [r * sides + i, c, r * sides + j] : [r * sides + i, r * sides + j, c]); } }
      add(points, faces, color); return api;
    },
    ball(x, y, z, rx, ry, rz, color, sides = 8) {
      const rings = []; for (let i = 0; i <= 5; i++) { const a = (i / 5 - .5) * Math.PI * .96; rings.push([y + Math.sin(a) * ry, Math.cos(a) * rx, Math.cos(a) * rz, z, x]); }
      return api.stack(rings, color, sides);
    },
    block(x0, x1, y0, y1, z0, z1, color) {
      const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
      for (const q of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]]) add(q.map(i => p[i]), [[0, 2, 1], [0, 3, 2]], color);
      return api;
    },
    mesh(B, scene, name, material) {
      const mesh = new B.Mesh(name, scene), data = new B.VertexData();
      Object.assign(data, { positions, normals, colors, indices }); data.applyToMesh(mesh);
      mesh.material = material; mesh.isPickable = false; return mesh;
    },
  };
  return api;
}

const ACCESSORIES = {
  backpack: () => sculptor().block(-.15, .15, -.2, .2, -.08, .08, '#2b3a55').block(-.12, .12, -.16, .02, .08, .11, '#24324a')
    .block(-.11, -.07, .14, .22, -.03, .03, '#1d2538').block(.07, .11, .14, .22, -.03, .03, '#1d2538')
    .block(-.035, .035, .2, .245, -.012, .012, '#1d2538'), // top grab handle
  phone: () => sculptor().block(-.036, .036, -.075, .075, -.006, .006, '#151516'),
  earbud: () => sculptor().ball(0, 0, 0, .011, .016, .011, '#f7f7f7', 6).stack([[-.035, .004], [0, .005]], '#f7f7f7', 5),
  tissue: () => sculptor().ball(0, 0, 0, .035, .03, .03, '#fafafa', 6),
  // 鹹酥雞紙袋（bag 底在 y 0、開口在 y .17）：白紙袋、紅色印字帶、油漬，開口冒出金黃的炸物和一片九層塔
  snack: () => snackBag(sculptor())
    .ball(-.025, .18, .005, .03, .026, .026, '#c97a24', 6).ball(.022, .185, -.008, .028, .024, .024, '#dc9534', 6)
    .ball(.0, .195, .012, .026, .022, .022, '#b8661e', 6).ball(.03, .175, .018, .022, .02, .02, '#e0a040', 6)
    .ball(-.03, .19, -.015, .018, .006, .014, '#3f8f3a', 5),
  // 折好封口的紙袋：開口往下折一折（不露炸物）
  snackClosed: () => snackBag(sculptor()).block(-.058, .058, .155, .185, -.022, .022, '#e9e1cf').block(-.058, .058, .165, .175, -.024, .024, '#c62a2a'),
  // 竹籤（沿 -y，手指方向），尖端插一塊鹹酥雞
  skewer: () => sculptor().block(-.0025, .0025, -.15, 0, -.0025, .0025, '#d8c088').ball(0, -.14, 0, .02, .018, .018, '#cf8428', 6),
  // 保全帽（頭部座標：下巴約 y 0、頭頂約 .25）：深藍帽身蓋住頭髮、前面一片帽舌、帽身正面一條螢光黃識別帶
  guardCap: () => sculptor().stack([[.15, .118, .132, -.008], [.2, .12, .134, -.01], [.26, .108, .12, -.014], [.29, .07, .08, -.016]], '#1c2a4d', 12)
    .block(-.09, .09, .15, .164, .09, .225, '#141d36').block(-.06, .06, .185, .222, .118, .13, '#d4ec22'),
};
function snackBag(s) {
  return s.block(-.06, .06, 0, .17, -.035, .035, '#f4efe2')
    .block(-.0605, .0605, .1, .125, -.0355, .0355, '#c62a2a') // 紅色印字帶
    .ball(-.025, .06, .036, .016, .012, .002, '#d4ab68', 6).ball(.03, .035, .036, .012, .01, .002, '#d9b373', 6).ball(.012, .14, .036, .01, .008, .002, '#d4ab68', 6)
    .ball(.032, .075, -.036, .014, .011, .002, '#d4ab68', 6);
}
// Mouth (the models have none): a thin dark patch draped onto each body's face, see mouthFor. Head-holder units.
// y: centre height (between the chin ~-.01 and the nose underside ~.05); w, h: half width and closed half height (a slit);
// lift: gap above the face; open: extra half height per unit of jaw (scales the patch vertically along the face).
const MOUTH = { y: .025, w: .016, h: .0022, lift: .0012, open: 13, rings: [.5, 1], sides: 16 };
// Slap handprint on the right cheek: ray direction yaw from the front, aim point (0, y, z) in the head, size, grid cells.
const HANDPRINT = { yaw: .95, y: .045, z: .02, size: .12, grid: 8, lift: .0015 };
function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }

function buildStudio(B, scene) {
  const material = new B.StandardMaterial('people', scene);
  material.specularColor.set(0, 0, 0);
  const skinned = new B.StandardMaterial('people skinned', scene); // glTF winding (the loader's __root__ mirror flips it back)
  skinned.specularColor.set(0, 0, 0); skinned.sideOrientation = B.Material.CounterClockWiseSideOrientation;
  const unlit = (name, color) => { const m = new B.StandardMaterial(name, scene); m.disableLighting = true; m.emissiveColor = B.Color3.FromHexString(color); m.specularColor.set(0, 0, 0); return m; };
  const screenVideo = unlit('screen video', '#ffb3e0'), screenDim = unlit('screen dim', '#7fb2d9');
  // the mouth patch hugs a faceted face: pull it forward in depth, and draw both sides (the head holder mirrors x)
  const mouth = unlit('mouth', '#2e1719'); mouth.zOffset = -2; mouth.backFaceCulling = false;
  const sprite = (name, w, h, draw) => {
    const tex = new B.DynamicTexture(name, { width: 256, height: 256 }, scene, true); tex.hasAlpha = true;
    const c = tex.getContext(); c.clearRect(0, 0, 256, 256); draw(c); tex.update();
    const m = new B.StandardMaterial(name, scene); m.diffuseTexture = tex; m.emissiveTexture = tex; m.disableLighting = true; m.useAlphaFromDiffuseTexture = true; m.specularColor.set(0, 0, 0); m.backFaceCulling = false;
    const mesh = B.MeshBuilder.CreatePlane(name, { width: w, height: h }, scene); mesh.material = m; mesh.isVisible = false; mesh.isPickable = false;
    return mesh;
  };
  const font = 'bold 150px "PingFang TC","Noto Sans TC",sans-serif';
  const sources = {
    dots: sprite('dots', .34, .34, c => { c.fillStyle = 'rgba(255,255,255,.92)'; roundRect(c, 10, 70, 236, 116, 40); c.fill(); c.fillStyle = '#333'; for (let i = 0; i < 6; i++) { c.beginPath(); c.arc(50 + i * 31, 130, 9, 0, Math.PI * 2); c.fill(); } }),
    what: sprite('what', .14, .14, c => { c.fillStyle = '#fff'; c.strokeStyle = '#222'; c.lineWidth = 14; c.font = font; c.textAlign = 'center'; c.textBaseline = 'middle'; c.strokeText('？', 128, 136); c.fillText('？', 128, 136); }),
    star: sprite('star', .09, .09, c => { c.fillStyle = '#ffe14a'; c.strokeStyle = '#a77b00'; c.lineWidth = 8; c.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 50 : 118, a = -Math.PI / 2 + i * Math.PI / 5; c.lineTo(128 + Math.cos(a) * r, 128 + Math.sin(a) * r); } c.closePath(); c.fill(); c.stroke(); }),
    hand: sprite('handprint', .1, .1, c => { c.fillStyle = 'rgba(220,30,40,.75)'; c.beginPath(); c.ellipse(128, 160, 62, 70, 0, 0, Math.PI * 2); c.fill(); for (const [x, a] of [[64, -.35], [100, -.12], [140, .05], [178, .25]]) { c.save(); c.translate(x, 100); c.rotate(a); c.beginPath(); c.ellipse(0, -40, 18, 52, 0, 0, Math.PI * 2); c.fill(); c.restore(); } c.beginPath(); c.ellipse(214, 170, 18, 44, -.9, 0, Math.PI * 2); c.fill(); }),
    // 鹹酥雞的香味：三條漫畫風的波浪線（白芯、暖灰描邊，淺色車廂裡也看得到）；每位吃的人兩個 instance 輪流往上飄
    steam: sprite('snack steam', .22, .32, c => {
      c.lineCap = 'round';
      for (const [w, col] of [[22, 'rgba(120,90,60,.55)'], [11, 'rgba(255,250,240,.98)']]) {
        c.lineWidth = w; c.strokeStyle = col;
        for (const x0 of [70, 128, 186]) { c.beginPath(); for (let y = 236; y >= 24; y -= 4) { const x = x0 + 16 * Math.sin((236 - y) / 34 + x0); y === 236 ? c.moveTo(x, y) : c.lineTo(x, y); } c.stroke(); }
      }
    }),
    glow: sprite('screen glow', .34, .34, c => { const g = c.createRadialGradient(128, 128, 4, 128, 128, 126); g.addColorStop(0, 'rgba(255,190,235,.95)'); g.addColorStop(.35, 'rgba(200,140,255,.45)'); g.addColorStop(1, 'rgba(120,80,255,0)'); c.fillStyle = g; c.fillRect(0, 0, 256, 256); }),
  };
  sources.hand.material.zOffset = -2; // draped on a faceted cheek
  const screenGeo = (name, m) => { const p = B.MeshBuilder.CreatePlane(name, { width: .062, height: .132 }, scene); p.material = m; p.isVisible = false; p.isPickable = false; return p; };
  sources.screenVideo = screenGeo('screen video', screenVideo); sources.screenDim = screenGeo('screen dim', screenDim);
  for (const [k, f] of Object.entries(ACCESSORIES)) { const m = f().mesh(B, scene, 'acc ' + k, material); m.isVisible = false; sources[k] = m; }
  const proxy = B.MeshBuilder.CreateBox('pick proxy', { size: 1 }, scene); proxy.isVisible = false; proxy.isPickable = false;
  sources.proxy = proxy;
  sources.guardBadge = guardBadge(B, scene);
  return { material, skinned, mouth, sources };
}

// 保全背心上的「保全」字牌：螢光黃底（同背心色）、上下各一條銀色反光帶、深藍字。不透明、同一個來源 mesh，胸前與背後兩個 instance 一次畫完。
export function guardBadge(B, scene) {
  const tex = new B.DynamicTexture('guard badge', { width: 256, height: 128 }, scene, true), c = tex.getContext();
  c.fillStyle = '#d4ec22'; c.fillRect(0, 0, 256, 128);
  c.fillStyle = '#dfe4e8'; c.fillRect(0, 0, 256, 20); c.fillRect(0, 108, 256, 20);
  c.fillStyle = '#9aa2aa'; c.fillRect(0, 20, 256, 3); c.fillRect(0, 105, 256, 3);
  c.fillStyle = '#141d36'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = 'bold 70px "PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif';
  c.fillText('保 全', 128, 66);
  tex.update();
  const m = new B.StandardMaterial('guard badge', scene);
  m.diffuseTexture = tex; m.emissiveColor.set(.35, .35, .35); m.specularColor.set(0, 0, 0); m.backFaceCulling = false; m.zOffset = -2;
  const mesh = B.MeshBuilder.CreatePlane('guard badge', { width: .2, height: .1 }, scene);
  mesh.material = m; mesh.isVisible = false; mesh.isPickable = false;
  return mesh;
}

// ---------- assets ----------
async function loadBodies(B, scene) {
  if (!B.SceneLoader?.IsPluginForExtensionAvailable?.('.glb')) throw new Error('glTF loader not available');
  const here = new URL(import.meta.url), v = here.searchParams.get('v');
  const dir = new URL('../../assets/people/', here).href;
  const bodies = {}, loaded = [];
  // allSettled, not all: on a failure every container that did load (even after the first failure) gets disposed
  const settled = await Promise.allSettled(BODIES.map(async id => {
    const c = await B.SceneLoader.LoadAssetContainerAsync(dir, `${id}.glb${v ? `?v=${v}` : ''}`, scene, null, '.glb');
    loaded.push(c);
    for (const g of c.animationGroups) g.dispose();
    const mesh = c.meshes.find(m => m.skeleton);
    if (!mesh) throw new Error(`${id}: no skinned mesh`);
    const nodes = new Map(c.transformNodes.map(n => [n.name, n]));
    const top = c.meshes.find(m => m.name === '__root__');
    // rest pose in glTF scene space (below the loader's __root__): rotation W0, position p0, accumulated uniform scale
    const rest = {};
    const sceneOf = n => {
      if (!n || n === top) return { W: B.Quaternion.Identity(), M: B.Matrix.Identity(), s: 1 };
      if (rest[n.name]) return rest[n.name];
      const p = sceneOf(n.parent), q = n.rotationQuaternion ? n.rotationQuaternion.clone() : B.Quaternion.FromEulerVector(n.rotation);
      const L = B.Matrix.Compose(n.scaling, q, n.position), M = L.multiply(p.M);
      const r = { W: p.W.multiply(q), M, s: p.s * n.scaling.x, p0: M.getTranslation(), q: q.clone(), t: n.position.clone(), pi: JOINTS.indexOf(n.parent?.name) };
      if (JOINTS.includes(n.name)) rest[n.name] = r;
      return r;
    };
    for (const name of JOINTS) { if (!nodes.has(name)) throw new Error(`${id}: missing joint ${name}`); sceneOf(nodes.get(name)); }
    // W of the first joint's non-joint parent chain (constant)
    rest.Root.parentW = sceneOf(nodes.get('Root').parent).W;
    // H: T-pose arms → hanging straight down (whole arm chain rotates rigidly about the shoulder)
    const H = {};
    for (const s of ['L', 'R']) {
      const dir = rest[`LowerArm.${s}`].p0.subtract(rest[`UpperArm.${s}`].p0).normalize(), q = new B.Quaternion();
      B.Quaternion.FromUnitVectorsToRef(dir, new B.Vector3(0, -1, 0), q);
      H[s] = q;
    }
    // arm chain for the IK poses (rest scene space): shoulder, bone lengths, and each bone's direction once H hangs it
    const arm = {};
    for (const s of ['L', 'R']) {
      const S = rest[`UpperArm.${s}`].p0, E = rest[`LowerArm.${s}`].p0, W = rest[`Hand.${s}`].p0;
      const hang = v => { const out = new B.Vector3(); v.normalizeToNew().rotateByQuaternionToRef(H[s], out); return out; };
      arm[s] = { S, L1: B.Vector3.Distance(S, E), L2: B.Vector3.Distance(E, W), u0: hang(E.subtract(S)), f0: hang(W.subtract(E)) };
    }
    const legLen = s => B.Vector3.Distance(rest[`UpperLeg.${s}`].p0, rest[`LowerLeg.${s}`].p0);
    const geo = {
      thigh: legLen('L'), knee: rest['LowerLeg.L'].p0.y, // knee height above the sole with the shin vertical
      socketOffset: rest['UpperLeg.L'].p0.add(rest['UpperLeg.R'].p0).scale(.5).subtract(rest.Hips.p0),
      centerZ: rest.Hips.p0.z,
    };
    const pelvisKids = JOINTS.map((n, i) => i).filter(i => rest[JOINTS[i]].pi === 0);
    bodies[id] = { id, container: c, mesh, rest, H, arm, geo, pelvisKids, geometries: new Map(), free: [] };
  }));
  const failed = settled.find(x => x.status === 'rejected');
  if (failed) { for (const c of loaded) c.dispose(); throw failed.reason; }
  return bodies;
}

function outfitColors(body, o, B) {
  const uv = body.mesh.getVerticesData(B.VertexBuffer.UVKind), n = uv.length / 2, out = new Float32Array(n * 4);
  const pal = [];
  const shade = (h, k) => rgb(h).map(v => v * k);
  pal[SLOT.skin] = rgb(o.skin); pal[SLOT.top] = rgb(o.top); pal[SLOT.bottom] = rgb(o.bottom || o.top); pal[SLOT.shoes] = rgb(o.shoes);
  pal[SLOT.hair] = rgb(o.hair); pal[SLOT.eyes] = rgb('#1b1518'); pal[SLOT.detail] = rgb(o.detail || '#7a2630'); pal[SLOT.shirt] = rgb(o.shirt || '#f2f2ee');
  pal[SLOT.brows] = shade(o.hair, .8); pal[SLOT.sole] = rgb(o.sole || '#e8e4dc'); pal[SLOT.skinDark] = shade(o.skin, .82);
  for (let i = 0; i < n; i++) { const c = pal[Math.round(uv[i * 2])] || pal[SLOT.skin]; out[i * 4] = c[0]; out[i * 4 + 1] = c[1]; out[i * 4 + 2] = c[2]; out[i * 4 + 3] = 1; }
  if (o.vest) {
    // 背心：上衣槽位裡、三個頂點都在兩肩關節之間的三角形（T-pose 的袖子在肩關節外側）改塗背心色。素材沒有索引（每個三角形自己的三個頂點），所以邊界是俐落的。
    const pos = body.mesh.getVerticesData(B.VertexBuffer.PositionKind), k = body.rest.Root.s, vest = rgb(o.vest);
    const shoulder = Math.abs(body.rest['UpperArm.L'].p0.x) - .012;
    for (let t = 0; t + 2 < n; t += 3) {
      let inside = true;
      for (let j = t; j < t + 3; j++) if (Math.round(uv[j * 2]) !== SLOT.top || Math.abs(pos[j * 3] * k) > shoulder) inside = false;
      if (inside) for (let j = t; j < t + 3; j++) { out[j * 4] = vest[0]; out[j * 4 + 1] = vest[1]; out[j * 4 + 2] = vest[2]; }
    }
  }
  return out;
}

export function createPeople(B, scene) {
  const studio = buildStudio(B, scene), S = studio.sources;
  const rigs = new Map();
  let bodies = null, disposed = false, frame = 0, made = 0;
  const Q = B.Quaternion, tmpQ = new Q(), tmpQ2 = new Q(), tmpV = new B.Vector3();

  function geometryFor(body, index) {
    if (!body.geometries.has(index)) {
      const g = body.mesh.geometry.copy(`people ${body.id} ${index}`);
      g.setVerticesData(B.VertexBuffer.ColorKind, outfitColors(body, OUTFITS[index], B), false, 4);
      body.geometries.set(index, g);
    }
    return body.geometries.get(index);
  }

  // Face decals (the mouth, the slap handprint) are fitted to each body's head once, on its first rig while still in the
  // rest pose: the skinned mesh's bind-pose triangles go into the head holder's frame, and each decal vertex is dropped
  // along a ray onto the first face triangle it meets, then lifted a millimetre or so. Low-poly faces are faceted, so a
  // flat decal would stand off the surface at the seams or sink into it.
  function headCaster(body, r) {
    if (body.cast) return body.cast;
    const chain = []; for (const n of [r.mesh, r.head]) { const c = []; for (let x = n; x; x = x.parent) c.unshift(x); chain.push(...c); }
    for (const n of chain) n.computeWorldMatrix(true);
    const M = r.mesh.getWorldMatrix().multiply(B.Matrix.Invert(r.head.getWorldMatrix()));
    const pos = r.mesh.getVerticesData(B.VertexBuffer.PositionKind), idx = r.mesh.getIndices(), indexed = !!(idx && idx.length);
    const count = indexed ? idx.length : pos.length / 3, at = k => { const i = 3 * (indexed ? idx[k] : k); return B.Vector3.TransformCoordinates(new B.Vector3(pos[i], pos[i + 1], pos[i + 2]), M); };
    const uv = r.mesh.getVerticesData(B.VertexBuffer.UVKind), hair = k => Math.round(uv[2 * (indexed ? idx[k] : k)]) === SLOT.hair;
    const tris = [];
    for (let k = 0; k < count; k += 3) {
      if (hair(k)) continue; // decals go on the skin, under any hair over the cheek
      const p = at(k), q = at(k + 1), s = at(k + 2);
      if (Math.max(p.y, q.y, s.y) > -.12 && Math.min(p.y, q.y, s.y) < .2 && Math.max(p.z, q.z, s.z) > -.05) tris.push([p, q, s, q.subtract(p), s.subtract(p)]);
    }
    const h = V3(), sv = V3(), qv = V3();
    // distance along d (unit) from o to the first triangle it meets, or null (Möller–Trumbore, both windings)
    return (body.cast = (o, d) => {
      let best = null;
      for (const [p, , , e1, e2] of tris) {
        B.Vector3.CrossToRef(d, e2, h); const det = B.Vector3.Dot(e1, h); if (Math.abs(det) < 1e-12) continue;
        o.subtractToRef(p, sv); const u = B.Vector3.Dot(sv, h) / det; if (u < 0 || u > 1) continue;
        B.Vector3.CrossToRef(sv, e1, qv); const v = B.Vector3.Dot(d, qv) / det; if (v < 0 || u + v > 1) continue;
        const t = B.Vector3.Dot(e2, qv) / det; if (t > 0 && (best === null || t < best)) best = t;
      }
      return best;
    });
  }
  // Drape points (u, v) of a frame (origin O far outside the head, axes U, V, looking along -N) onto the head.
  // Returns positions in head-holder space; a point whose ray misses (past the face's edge, or onto hair) sinks `sink`
  // below the depth of the frame's centre hit, into the head, instead of hanging in the air.
  function drape(cast, O, U, V, N, points, lift, sink = 0) {
    const d = N.scale(-1), t0 = cast(O, d) ?? 0, out = [], o = V3();
    for (const [u, v] of points) {
      o.copyFrom(O); U.scaleAndAddToRef(u, o); V.scaleAndAddToRef(v, o);
      const t = cast(o, d) ?? t0 + sink; d.scaleAndAddToRef(t - lift, o); out.push(o.clone());
    }
    return out;
  }
  // The mouth patch lives in a frame tilted to the face's slope (the chin recedes), so scaling its local y to open it slides
  // along the face instead of lifting off. Returns { mesh, at: centre, tilt: rotation.x }.
  function mouthFor(body, r) {
    if (body.mouth) return body.mouth;
    const cast = headCaster(body, r), Z = new B.Vector3(0, 0, -1), far = .3;
    const depth = y => far - (cast(new B.Vector3(0, y, far), Z) ?? far - .105);
    const tilt = Math.atan2(depth(MOUTH.y + .006) - depth(MOUTH.y - .006), .012); // local y → (0, cos, sin)
    const Y = new B.Vector3(0, Math.cos(tilt), Math.sin(tilt)), N = new B.Vector3(0, -Math.sin(tilt), Math.cos(tilt));
    const C = new B.Vector3(0, MOUTH.y, depth(MOUTH.y) + MOUTH.lift);
    const rim = [[0, 0], ...MOUTH.rings.flatMap(k => Array.from({ length: MOUTH.sides }, (_, i) => {
      const t = i / MOUTH.sides * Math.PI * 2; return [Math.cos(t) * MOUTH.w * k, Math.sin(t) * MOUTH.h * k];
    }))];
    const pts = drape(cast, C.add(N.scale(far)), new B.Vector3(1, 0, 0), Y, N, rim, MOUTH.lift);
    const positions = [], indices = [], a = V3();
    for (const p of pts) { p.subtractToRef(C, a); positions.push(a.x, B.Vector3.Dot(a, Y), B.Vector3.Dot(a, N)); }
    const S1 = MOUTH.sides;
    for (let i = 0; i < S1; i++) {
      const j = (i + 1) % S1; indices.push(0, 1 + i, 1 + j);
      for (let r2 = 1; r2 < MOUTH.rings.length; r2++) { const o = 1 + (r2 - 1) * S1, p = 1 + r2 * S1; indices.push(o + i, p + i, p + j, o + i, p + j, o + j); }
    }
    const mesh = new B.Mesh('mouth ' + body.id, scene), data = new B.VertexData();
    const normals = []; B.VertexData.ComputeNormals(positions, indices, normals);
    Object.assign(data, { positions, indices, normals }); data.applyToMesh(mesh);
    mesh.material = studio.mouth; mesh.isPickable = false; mesh.isVisible = false;
    return (body.mouth = { mesh, at: C, tilt });
  }
  // The slap handprint: a grid draped over the right cheek (+x), seen along a direction HANDPRINT.yaw round from the front.
  function handprintFor(body, r) {
    if (body.handprint) return body.handprint;
    const cast = headCaster(body, r), H = HANDPRINT, a = H.yaw, n = H.grid;
    const N = new B.Vector3(Math.sin(a), 0, Math.cos(a)), U = new B.Vector3(Math.cos(a), 0, -Math.sin(a)), V = new B.Vector3(0, 1, 0);
    const O = new B.Vector3(0, H.y, H.z).add(N.scale(.3)), grid = [], uvs = [], indices = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { grid.push([(i / n - .5) * H.size, (j / n - .5) * H.size]); uvs.push(i / n, j / n); }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = j * (n + 1) + i; indices.push(k, k + n + 1, k + 1, k + 1, k + n + 1, k + n + 2); }
    const positions = drape(cast, O, U, V, N, grid, H.lift, .04).flatMap(p => [p.x, p.y, p.z]);
    const mesh = new B.Mesh('handprint ' + body.id, scene), data = new B.VertexData();
    const normals = []; B.VertexData.ComputeNormals(positions, indices, normals);
    Object.assign(data, { positions, indices, normals, uvs }); data.applyToMesh(mesh);
    mesh.material = S.hand.material; mesh.isPickable = false; mesh.isVisible = false;
    return (body.handprint = mesh);
  }

  function makeRig(body) {
    const inst = body.container.instantiateModelsToScene(n => n, false, { doNotInstantiate: true });
    const top = inst.rootNodes[0];
    const nodes = new Map(top.getChildTransformNodes(false).map(n => [n.name, n]));
    const mesh = top.getChildMeshes(false).find(m => m.skeleton);
    mesh.material = studio.skinned; mesh.isPickable = false;
    const root = new B.TransformNode('passenger', scene), figure = new B.TransformNode('figure', scene); figure.parent = root;
    top.parent = figure; top.position.z = -body.geo.centerZ; // centre the body on the root
    const J = JOINTS.map(n => { const node = nodes.get(n); if (!node.rotationQuaternion) node.rotationQuaternion = new Q(); return node; });
    const r = { body, root, figure, top, mesh, J, skeleton: inst.skeletons[0], W: JOINTS.map(() => new Q()), id: null, outfit: -1, t: Math.random() * 10, seed: Math.random() * 100, yaw: 0, walk: 0, phase: 0, last: null,
      hitT: -1, fixT: -1, fixKind: null, wasSlapped: false, wasCorrected: false, turnAmt: 0, glareT: 0, scale: 1, acc: 0, slot: made++ };
    // Accessory holders: legacy-frame (+x right, +y up, +z forward, unscaled model units) at a joint, following that part's C.
    const holder = (joint, chain) => {
      const i = JOINTS.indexOf(joint), rest = body.rest[joint], k = 1 / rest.s;
      const h = new B.TransformNode('hold ' + joint, scene); h.parent = J[i];
      h.scaling.set(-k, k, k); // undo the armature scale and the loader's mirror
      const base = chain ? body.H[chain].multiply(rest.W) : rest.W.clone(); h.rotationQuaternion = Q.Inverse(base);
      return h;
    };
    const inst2 = (src, label, parent, x = 0, y = 0, z = 0) => { const m = src.createInstance(label); m.isPickable = false; m.parent = parent; m.position.set(x, y, z); return m; };
    r.head = holder('Head'); r.chest = holder('Chest'); r.handL = holder('Hand.L', 'L'); r.handR = holder('Hand.R', 'R');
    r.bag = inst2(S.backpack, 'backpack', r.chest);
    // in the left palm (holder frame: fingers -y, thumb +z, palm +x); face = palm normal, top turned GRIP.PHI from the fingers to the thumb
    r.phone = inst2(S.phone, 'phone', r.handL, GRIP.out, -GRIP.along, GRIP.thumb);
    { const c = Math.cos(GRIP.PHI), s = Math.sin(GRIP.PHI); r.phone.rotationQuaternion = quatFromBasis(0, s, c, 0, -c, s, 1, 0, 0, new Q()); }
    r.screenVideo = inst2(S.screenVideo, 'screen', r.phone, 0, 0, .007); r.screenVideo.rotation.y = Math.PI;
    r.screenDim = inst2(S.screenDim, 'screen', r.phone, 0, 0, .007); r.screenDim.rotation.y = Math.PI;
    r.glow = inst2(S.glow, 'glow', r.phone, 0, 0, .02); r.glow.billboardMode = B.Mesh.BILLBOARDMODE_ALL;
    r.buds = [-1, 1].map(k => inst2(S.earbud, 'earbud', r.head, k * .079, .085, .02));
    const mouth = mouthFor(body, r);
    r.mouth = inst2(mouth.mesh, 'mouth', r.head, mouth.at.x, mouth.at.y, mouth.at.z); r.mouth.rotation.x = mouth.tilt;
    r.dots = inst2(S.dots, 'dots', root, 0, 1.96, 0); r.dots.billboardMode = B.Mesh.BILLBOARDMODE_ALL;
    r.what = inst2(S.what, 'what', r.head, .14, .3, 0); r.what.billboardMode = B.Mesh.BILLBOARDMODE_ALL;
    r.stars = [0, 1, 2].map(() => { const m = inst2(S.star, 'star', r.head, 0, .32, 0); m.billboardMode = B.Mesh.BILLBOARDMODE_ALL; return m; });
    r.hand = inst2(handprintFor(body, r), 'handprint', r.head); // draped on the right cheek (+x)
    r.tissue = inst2(S.tissue, 'tissue', r.handR, -.035, -.085, .015); // in the right palm (palm -x here)
    // 鹹酥雞：開著的紙袋托在左手掌上（掌心 +x → 袋口朝掌心方向）；封好的紙袋另外一個 instance（拎著／收起來）；竹籤夾在右手指間
    r.snack = inst2(S.snack, 'snack', r.chest, SNACK_AT.x, SNACK_AT.y, SNACK_AT.z); // 直立在肚子前（掛在胸口骨頭上，袋口永遠朝上），左手在下面托著
    r.snackClosed = inst2(S.snackClosed, 'snack closed', r.handL, 0, -.27, 0);
    r.skewer = inst2(S.skewer, 'skewer', r.handR, -.03, -.06, .025); r.skewer.rotation.x = -.35;
    r.steam = [0, 1].map(() => { const m = inst2(S.steam, 'steam', r.snack, 0, .3, 0); m.billboardMode = B.Mesh.BILLBOARDMODE_ALL; return m; });
    r.proxy = S.proxy.createInstance('pick'); r.proxy.parent = root; r.proxy.isVisible = false; // Babylon warns but it does hide the instance
    r.proxy.isPickable = true; r.proxy.metadata = { person: r };
    // the bind-pose box misses seated knees and raised arms; one generous box per person keeps culling right.
    // It is given in the skinned mesh's own space (under the armature's ×100 scale and the loader's mirror), so map a
    // passenger-space box (m) through the mesh → figure chain, sized for the smallest figure scale.
    if (!body.box) {
      let M = B.Matrix.Identity();
      for (let n = mesh; n && n !== figure; n = n.parent) M = M.multiply(B.Matrix.Compose(n.scaling, n.rotationQuaternion || B.Quaternion.FromEulerVector(n.rotation), n.position));
      const inv = M.invert(), k = 1 / (MODEL_SCALE * .93), lo = new B.Vector3(Infinity, Infinity, Infinity), hi = lo.scale(-1);
      for (const x of [-1, 1]) for (const y of [-.05, 2.05]) for (const z of [-.8, 1]) {
        const v = B.Vector3.TransformCoordinates(new B.Vector3(x * k, y * k, z * k), inv); lo.minimizeInPlace(v); hi.maximizeInPlace(v);
      }
      body.box = [lo, hi];
    }
    r.box = new B.BoundingInfo(body.box[0], body.box[1]);
    root.setEnabled(false);
    return r;
  }
  const setParent = (m, p) => { if (m.parent !== p) m.parent = p; };
  const show = (m, on) => { if (m.isEnabled(false) !== on) m.setEnabled(on); }; // 只看自己的旗標：rig 回收時 root 是關的，isEnabled() 會因祖先而回 false，藏不掉配件
  // 保全的帽子與字牌：只有當上保全的那個 rig 才建（不在預先建好的 72 個人身上各放一份）；rig 回收給一般乘客時藏起來
  function guardKit(r, on) {
    if (!on) { if (r.kit) for (const m of r.kit) show(m, false); return; }
    if (!r.kit) {
      const add = (src, parent, x, y, z) => { const m = src.createInstance('guard kit'); m.isPickable = false; m.parent = parent; m.position.set(x, y, z); return m; };
      const cap = add(S.guardCap, r.head, 0, 0, 0);
      // 胸前的字牌轉 180° 面向 +z，背後的面向 -z（雙面材質；holder 的 x 鏡像與平面預設的正面剛好抵銷，字是正的）
      const front = add(S.guardBadge, r.chest, 0, GUARD_BADGE.fy, GUARD_BADGE.fz); front.rotation.y = Math.PI;
      const back = add(S.guardBadge, r.chest, 0, GUARD_BADGE.by, GUARD_BADGE.bz); back.scaling.set(1.35, 1.35, 1);
      r.kit = [cap, front, back];
    }
    for (const m of r.kit) show(m, true);
  }

  // ---- pose: legacy-style part rotations → bone rotations ----
  const E = () => ({ x: 0, y: 0, z: 0 });
  // twist: forearm roll about its own axis (applied innermost; + turns the left palm from facing in to facing back)
  // ik: per arm, null or a hold (see HOLD) that replaces arm/fore/twist with a solved pose; ikDrop lowers that hold (m)
  const P = { pelvis: E(), torso: E(), head: E(), arm: { L: E(), R: E() }, fore: { L: E(), R: E() }, twist: { L: 0, R: 0 }, leg: { L: E(), R: E() }, shin: { L: E(), R: E() },
    ik: { L: null, R: null }, ikDrop: { L: 0, R: 0 } };
  const set = (e, x, y, z) => { e.x = x; e.y = y; e.z = z; };
  const tmpE = { x: 0, y: 0, z: 0 };
  // Babylon euler (legacy frame) → glTF scene-space quaternion (mirror x: negate y and z of the rotation axis)
  const rot = (e, k, out) => { Q.RotationYawPitchRollToRef(e.y * k, e.x * k, e.z * k, out); out.y = -out.y; out.z = -out.z; return out; };
  const C = { pelvis: new Q(), spine: [new Q(), new Q(), new Q()], neck: new Q(), head: new Q(), arm: { L: new Q(), R: new Q() }, fore: { L: new Q(), R: new Q() }, hand: { L: new Q(), R: new Q() }, leg: { L: new Q(), R: new Q() }, shin: { L: new Q(), R: new Q() } };

  // ---- held-object arm poses: two-bone IK in rest scene space (+x = the figure's left, +y up, +z forward) ----
  // The object (phone) centre goes to a point in front of the chest; its face (= the palm normal) turns to the eyes, its top points
  // away and up. The hand frame follows from that, the wrist from the hand frame, the elbow from IK with a down-back-out pole.
  // The forearm carries the roll (pronation), so the wrist only bends. Results are pre-multiplied by the chest rotation.
  // A hanging arm (after H) has its thumb forward (+z) and its palm towards the body: palm = -sg·x, thumb = sg·(palm × along).
  // x is towards the arm's own side (mirrored for the right arm), y is from the shoulder, z from the chest joint.
  const HOLD = {
    // at: phone centre (its face tilts up to the owner, see GRIP.face). tilt: head pitch to look at it
    phone: { at: [.05, -.17, .27], tilt: .62 },
    phoneSeated: { at: [.05, -.14, .29], tilt: .6 },
    loud: { at: [.05, -.11, .31], tilt: .42 },
    overBag: { at: [.06, -.1, .42], tilt: .5 }, // a backpack worn in front fills the usual spot (chest z .15–.34)
    mouth: { wrist: [.085, .12, .175], palm: [-.25, 0, -1], fingers: [-1, .45, 0], pole: [.6, -1, -.1] }, // tissue over the mouth (MOUTH.y)
    tapPhone: { wrist: [-.06, -.04, .27], palm: [-.2, -1, 0], fingers: [-.5, 0, 1], pole: [.6, -1, -.3] }, // over the other hand's phone
    // wrist: wrist position; palm: palm normal; fingers: finger direction (made ⟂ palm); pole: where the elbow points
    // 抱胸：兩條前臂水平疊在胸前（左前臂在外、右前臂在內稍低），手掌塞進對側上臂下面、手指往對側後方
    crossL: { wrist: [-.12, -.145, .21], palm: [-.8, 0, -.6], fingers: [-.3, -.1, -1], pole: [.8, -.8, -.1] },
    crossR: { wrist: [-.11, -.185, .165], palm: [-.8, .2, -.5], fingers: [-.3, 0, -1], pole: [.8, -.8, -.1] },
    // 吃鹹酥雞：左手掌心朝上托著紙袋在肚子前；右手拿竹籤在袋口（pick）、送到嘴邊（bite）、拿著嚼（rest）之間循環，pose() 內插到 bite
    snackL: { wrist: [.0, -.31, .25], palm: [.05, 1, .1], fingers: [-.45, 0, 1], pole: [.6, -1, -.3] },
    snackSeatL: { wrist: [.02, -.19, .33], palm: [.05, 1, .1], fingers: [-.45, 0, 1], pole: [.6, -1, -.3] },
    pick: { wrist: [-.03, -.14, .33], palm: [-1, .1, .1], fingers: [-.3, -1, .1], pole: [.6, -1, -.3] },
    bite: { wrist: [.04, .03, .29], palm: [-1, .2, -.1], fingers: [-.35, .75, -.55], pole: [.6, -1, -.2] },
    chewRest: { wrist: [.09, -.2, .25], palm: [-.6, .5, 0], fingers: [-.1, .2, 1], pole: [.6, -1, -.3] },
    eat: { wrist: [0, 0, 0], palm: [0, 0, 0], fingers: [0, 0, 0], pole: [.6, -1, -.25] }, // 每幀由上面三個內插
    // talking: the right hand loose in front of the waist, palm half up and turned in; pose() animates wrist/palm/fingers in place
    talk: { wrist: [.05, -.28, .22], palm: [-.5, .8, .1], fingers: [.15, .1, 1], pole: [.55, -1, -.35] },
    strap: { wrist: [.13, .05, .17], palm: [-.15, -1, -.1], fingers: [0, -.1, -1], pole: [.5, -1, .3] }, // hand over the shoulder on the backpack strap
    // 讓座俠：右手伸向前下方、指著坐在優先席的人（pose() 讓它一下一下地戳）；左手握拳叉在腰後
    point: { wrist: [.06, -.1, .46], palm: [-.2, -1, .1], fingers: [-.15, -.35, 1], pole: [.6, -1, -.2] },
    backFist: { wrist: [.16, -.42, -.12], palm: [-1, 0, .2], fingers: [0, -1, 0], pole: [.4, -.4, -1] },
    // 嗆「不爽打我啊」：右手伸到胸前偏外、掌心朝上，手指一勾一勾「來啊」（pose() 動 fingers）
    beckon: { wrist: [.1, -.1, .36], palm: [-.1, 1, .1], fingers: [-.1, .2, 1], pole: [.6, -1, -.3] },
    // 保全吹哨：左手把哨子湊到嘴邊（用 mouth），右手伸直指著玩家（pose() 讓它抖一下）
    aim: { wrist: [.03, -.03, .53], palm: [-.3, -1, 0], fingers: [-.05, .06, 1], pole: [.6, -1, -.2] },
  };
  // the object in the hand: centre = along·a + out·n + thumb·t (model units, wrist origin); its top turns PHI from the fingers towards the thumb
  // face: elevation of the screen normal (rad); 50° up = the phone tilted ~40° from vertical towards the eyes
  const GRIP = { along: .085, out: .032, thumb: 0, PHI: 55 * Math.PI / 180, face: 50 * Math.PI / 180 };
  const V3 = () => new B.Vector3();
  const ik = { T: V3(), D: V3(), p: V3(), E: V3(), Wp: V3(), aU: V3(), aF: V3(), aH: V3(), tH: V3(), tF: V3(), tU: V3(), n: V3(), u: V3(), x: V3(), pole: V3(), q: new Q() };
  function quatFromBasis(ax, ay, az, bx, by, bz, cx, cy, cz, out) { // columns of a rotation matrix → quaternion (q v q* = R v)
    const t = ax + by + cz;
    if (t > 0) { const k = .5 / Math.sqrt(t + 1); out.set((bz - cy) * k, (cx - az) * k, (ay - bx) * k, .25 / k); }
    else if (ax > by && ax > cz) { const k = 2 * Math.sqrt(1 + ax - by - cz); out.set(.25 * k, (bx + ay) / k, (cx + az) / k, (bz - cy) / k); }
    else if (by > cz) { const k = 2 * Math.sqrt(1 + by - ax - cz); out.set((bx + ay) / k, .25 * k, (cy + bz) / k, (cx - az) / k); }
    else { const k = 2 * Math.sqrt(1 + cz - ax - by); out.set((cx + az) / k, (cy + bz) / k, .25 * k, (ay - bx) / k); }
    return out.normalize();
  }
  // rotation taking (a0, z⟂a0) to (a, t); a0, a, t unit and t ⟂ a
  function frameTo(a0, a, t, out) {
    let tx = -a0.z * a0.x, ty = -a0.z * a0.y, tz = 1 - a0.z * a0.z; const l = Math.hypot(tx, ty, tz); tx /= l; ty /= l; tz /= l;
    const bx = a0.y * tz - a0.z * ty, by = a0.z * tx - a0.x * tz, bz = a0.x * ty - a0.y * tx; // b0 = a0 × t0
    const cx = a.y * t.z - a.z * t.y, cy = a.z * t.x - a.x * t.z, cz = a.x * t.y - a.y * t.x; // b = a × t
    // R = a a0ᵀ + t t0ᵀ + b b0ᵀ
    const m = [a.x, a.y, a.z, t.x, t.y, t.z, cx, cy, cz], n = [a0.x, a0.y, a0.z, tx, ty, tz, bx, by, bz];
    const r = (i, j) => m[i] * n[j] + m[3 + i] * n[3 + j] + m[6 + i] * n[6 + j];
    return quatFromBasis(r(0, 0), r(1, 0), r(2, 0), r(0, 1), r(1, 1), r(2, 1), r(0, 2), r(1, 2), r(2, 2), out);
  }
  const orthoTo = (v, axis) => { axis.scaleAndAddToRef(-B.Vector3.Dot(v, axis), v); return v.normalize(); };
  function solveHold(b, s, hold, drop) {
    const A = b.arm[s], rest = b.rest, sg = s === 'L' ? 1 : -1, o = ik;
    const at = hold.at || hold.wrist, side = (v, out) => out.set(sg * v[0], v[1], v[2]);
    o.x.set(sg * at[0], A.S.y + at[1] - drop, rest.Chest.p0.z + at[2]);
    if (hold.wrist) { // hand placed directly
      o.T.copyFrom(o.x); side(hold.palm, o.n).normalize(); side(hold.fingers, o.aH); orthoTo(o.aH, o.n);
      B.Vector3.CrossToRef(o.n, o.aH, o.tH); o.tH.scaleInPlace(sg).normalize(); side(hold.pole, o.pole);
    } else holdObject(sg, o);
    solveArm(b, s, A, o);
  }
  function holdObject(sg, o) {
    // the object centre is in o.x; its face (= palm normal) tilts up towards the owner
    // face: up and back towards the owner at GRIP.face above horizontal, a touch towards the body's midline (aiming
    // straight at the eyes from chest height lays the phone almost flat; people hold it at ~45–55°)
    o.n.set(-sg * .12, Math.sin(GRIP.face), -Math.cos(GRIP.face)).normalize();
    o.u.set(-sg * .15, 0, 1); orthoTo(o.u, o.n); // top → away from the body
    // hand: fingers = top turned back by PHI about the face normal; thumb = sg · (n × a)
    B.Vector3.CrossToRef(o.n, o.u, o.aH); // n × u
    o.aH.scaleInPlace(-sg * Math.sin(GRIP.PHI)); o.u.scaleAndAddToRef(Math.cos(GRIP.PHI), o.aH); o.aH.normalize();
    B.Vector3.CrossToRef(o.n, o.aH, o.tH); o.tH.scaleInPlace(sg).normalize();
    // wrist target = centre − grip offset
    o.T.copyFrom(o.x); o.aH.scaleAndAddToRef(-GRIP.along, o.T); o.n.scaleAndAddToRef(-GRIP.out, o.T); o.tH.scaleAndAddToRef(-GRIP.thumb, o.T);
    o.pole.set(sg * .35, -1, -.35);
  }
  function solveArm(b, s, A, o) { // wrist o.T, hand frame (o.aH, o.tH), elbow hint o.pole → C.arm/fore/hand
    // two-bone IK
    o.T.subtractToRef(A.S, o.D); let d = o.D.length(); o.D.scaleInPlace(1 / d);
    d = clamp(d, Math.abs(A.L1 - A.L2) + 1e-3, A.L1 + A.L2 - 1e-3);
    const along = (A.L1 * A.L1 - A.L2 * A.L2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, A.L1 * A.L1 - along * along));
    orthoTo(o.pole, o.D);
    o.E.copyFrom(A.S); o.D.scaleAndAddToRef(along, o.E); o.pole.scaleAndAddToRef(h, o.E);
    o.Wp.copyFrom(A.S); o.D.scaleAndAddToRef(d, o.Wp);
    o.E.subtractToRef(A.S, o.aU).normalize(); o.Wp.subtractToRef(o.E, o.aF).normalize();
    o.tF.copyFrom(o.tH); orthoTo(o.tF, o.aF);
    o.tU.copyFrom(o.aF); o.aU.scaleAndAddToRef(-B.Vector3.Dot(o.aF, o.aU), o.tU);
    if (o.tU.lengthSquared() < 1e-6) o.tU.copyFrom(o.tF); orthoTo(o.tU, o.aU);
    C.spine[2].multiplyToRef(frameTo(A.u0, o.aU, o.tU, o.q), C.arm[s]);
    C.spine[2].multiplyToRef(frameTo(A.f0, o.aF, o.tF, o.q), C.fore[s]);
    C.spine[2].multiplyToRef(frameTo(A.f0, o.aH, o.tH, o.q), C.hand[s]);
  }

  function applyPose(r, hipLift, hipBack) {
    const b = r.body, rest = b.rest;
    rot(P.pelvis, 1, C.pelvis);
    [.35, .7, 1].forEach((k, i) => C.pelvis.multiplyToRef(rot(P.torso, k, tmpQ), C.spine[i]));
    C.spine[2].multiplyToRef(rot(P.head, .35, tmpQ), C.neck); C.spine[2].multiplyToRef(rot(P.head, 1, tmpQ), C.head);
    for (const s of ['L', 'R']) {
      C.spine[2].multiplyToRef(rot(P.arm[s], 1, tmpQ), C.arm[s]); C.arm[s].multiplyToRef(rot(P.fore[s], 1, tmpQ), C.fore[s]);
      if (P.twist[s]) { tmpE.y = P.twist[s]; C.fore[s].multiplyToRef(rot(tmpE, 1, tmpQ), C.fore[s]); }
      C.pelvis.multiplyToRef(rot(P.leg[s], 1, tmpQ), C.leg[s]); C.leg[s].multiplyToRef(rot(P.shin[s], 1, tmpQ), C.shin[s]);
      C.hand[s].copyFrom(C.fore[s]);
      if (P.ik[s]) solveHold(b, s, P.ik[s], P.ikDrop[s]);
    }
    const cOf = [null, C.pelvis, C.spine[0], C.spine[1], C.spine[2], C.neck, C.head,
      C.spine[2], C.arm.L, C.fore.L, C.hand.L, C.spine[2], C.arm.R, C.fore.R, C.hand.R,
      C.leg.L, C.shin.L, C.shin.L, C.leg.R, C.shin.R, C.shin.R];
    for (let i = 0; i < JOINTS.length; i++) {
      const name = JOINTS[i], R = rest[name], W = r.W[i], node = r.J[i];
      const c = cOf[i];
      if (!c) W.copyFrom(R.W);
      else {
        const side = i >= 7 && i <= 10 ? 'L' : i >= 11 && i <= 14 ? 'R' : null;
        if (side && i !== 7 && i !== 11) { c.multiplyToRef(b.H[side], tmpQ2); tmpQ2.multiplyToRef(R.W, W); } else c.multiplyToRef(R.W, W);
      }
      const parentW = R.pi < 0 ? rest.Root.parentW : r.W[R.pi];
      Q.InverseToRef(parentW, tmpQ); tmpQ.multiplyToRef(W, node.rotationQuaternion);
    }
    // pelvis translation (scene-space delta → Root-local) for every child of Root: Hips, and in the women's rig also the thighs
    tmpV.set(0, hipLift, hipBack);
    Q.InverseToRef(r.W[0], tmpQ); tmpV.rotateByQuaternionToRef(tmpQ, tmpV);
    const k = 1 / rest.Root.s;
    for (const i of b.pelvisKids) { const t = rest[JOINTS[i]].t; r.J[i].position.set(t.x + tmpV.x * k, t.y + tmpV.y * k, t.z + tmpV.z * k); }
  }

  function pose(r, p, dt, player) {
    const look = p.look || {}, seated = !!p.seated, g = r.body.geo;
    r.t += dt;
    const t = r.t;
    const breath = Math.sin(t * 1.8 + r.seed), w = r.walk, sw = Math.sin(r.phase);
    set(P.pelvis, 0, 0, 0); set(P.torso, .015 * breath, 0, 0);
    let hipLift = 0, hipBack = 0;
    if (seated) {
      // hip socket at SEAT_HIP (world), thigh tilted so the knee sits one shin length above the floor, shin vertical
      const fs = r.scale * MODEL_SCALE, hipY = Math.max(SEAT_HIP / fs, g.knee + .01);
      const a = Math.acos(clamp((hipY - g.knee) / g.thigh, 0, 1));
      hipLift = hipY - (r.body.rest.Hips.p0.y + g.socketOffset.y); hipBack = -SEAT_BACK / fs;
      for (const s of ['L', 'R']) { const k = s === 'L' ? -1 : 1; set(P.leg[s], -a, 0, k * .05); set(P.shin[s], a, 0, 0); }
      set(P.torso, .015 * breath - .06, 0, 0);
    } else {
      hipLift = -w * .012 * Math.abs(Math.cos(r.phase));
      for (const s of ['L', 'R']) { const k = s === 'L' ? -1 : 1, sg = k < 0 ? sw : -sw;
        const stride = look.elder ? .24 : .42; // 長輩步幅小
        set(P.leg[s], -w * stride * sg, 0, k * .03); set(P.shin[s], w * stride * 1.3 * Math.max(0, -sg) + .02, 0, 0); }
    }
    for (const s of ['L', 'R']) {
      const k = s === 'L' ? -1 : 1;
      P.twist[s] = 0; P.ik[s] = null; P.ikDrop[s] = 0;
      if (seated) { set(P.arm[s], -.22, 0, k * .08); set(P.fore[s], -.8, 0, -k * .12); P.twist[s] = -k * 1.3; } // hands resting palm-down on the thighs
      else { const sg = k < 0 ? -sw : sw; set(P.arm[s], w * .35 * sg, 0, k * .09); set(P.fore[s], -.15 - w * .2, 0, 0); }
    }
    let headPitch = 0, headYaw = 0, headRoll = 0, jaw = 0;

    // 長輩：駝背、膝蓋微彎，抬頭看前面；碎念時再往前彎、低頭瞪著坐著的人，右手指著他戳、左手叉在腰後
    if (look.elder && !seated) {
      P.torso.x += .16; headPitch -= .12;
      for (const s of ['L', 'R']) { P.leg[s].x -= .07; P.shin[s].x += .12; }
      if (look.nagging) {
        const jab = Math.max(0, Math.sin(t * 6.5 + r.seed)), g = HOLD.point;
        g.wrist[1] = -.1 - .05 * jab; g.wrist[2] = .46 + .05 * jab; g.wrist[0] = .06 + .02 * Math.sin(t * 1.3);
        P.ik.R = g; P.ik.L = HOLD.backFist;
        P.torso.x += .12; headPitch += .3; headYaw += .14 * Math.sin(t * 4.1 + r.seed);
      }
    }
    // 被讓座俠碎念的人：低頭滑手機、把頭轉開裝沒聽到
    if (look.nagged) { headYaw += .3 * Math.sign(Math.sin(r.seed) || 1); headPitch += .1; }

    // 門神：抱胸、雙腳張開、挺胸抬下巴（守門時、以及被抱怨過之後一直這樣）
    if ((look.blockingDoor || look.crossArms) && !seated && !(w > .3)) {
      P.ik.L = HOLD.crossL; P.ik.R = HOLD.crossR;
      for (const s of ['L', 'R']) set(P.leg[s], 0, 0, (s === 'L' ? -1 : 1) * .13);
      set(P.torso, .015 * breath - .09, 0, 0); headPitch = -.16; headYaw += .1 * Math.sin(t * .5 + r.seed);
    }
    // 回嗆「乾你屁事」：頭一甩轉向抱怨的人、下巴往前頂一下，之後一直瞪著他
    const say = look.say;
    if (say && say.set === 'retort') {
      if (r.retortKey !== say.t0) { r.retortKey = say.t0; r.retortT = 0; }
      r.retortT += dt;
      const k = r.retortT, jerk = k < .12 ? k / .12 : Math.exp(-(k - .12) * 5);
      if (say.to) { const want = wrap(Math.atan2(say.to.x - p.pos.x, say.to.z - p.pos.z) - r.yaw); headYaw = mix(headYaw, clamp(want, -1.1, 1.1), Math.min(1, k / .12)); }
      headPitch -= .22 * jerk; P.torso.x += .1 * jerk;
    }

    // phone in the left hand, held up in front of the face
    const phone = look.phone || null;
    show(r.phone, !!phone); show(r.screenVideo, phone === 'loud' || phone === 'buds'); show(r.screenDim, phone === 'quiet');
    show(r.glow, phone === 'loud');
    if (phone === 'loud') r.glow.scaling.setAll(.85 + .25 * Math.abs(Math.sin(t * 5.3) * Math.sin(t * 2.1 + r.seed)));
    if (phone && !look.snack) { P.ik.L = look.bag === 'front' ? HOLD.overBag : phone === 'loud' ? HOLD.loud : seated ? HOLD.phoneSeated : HOLD.phone; headPitch = P.ik.L.tilt; }
    for (const bud of r.buds) show(bud, phone === 'buds' || look.buds === true);

    // backpack: back, front, or hanging from the right hand
    // core moves a corrected backpack to the hand at once; it stays on the back while the hand goes up to the strap
    // (the bag-holding hand points up then) and drops into the hand when the gesture ends
    const strapping = r.fixT >= 0 ? r.fixKind === 'backpack' : p.corrected && !r.wasCorrected && p.vtype === 'backpack';
    const bag = strapping && look.bag === 'hand' ? 'back' : look.bag || null;
    show(r.bag, !!bag);
    if (bag === 'back') { setParent(r.bag, r.chest); r.bag.position.set(0, -.17, -.2); r.bag.rotation.set(0, 0, 0); }
    else if (bag === 'front') { setParent(r.bag, r.chest); r.bag.position.set(0, -.2, .23); r.bag.rotation.set(0, 0, 0); }
    else if (bag === 'hand') {
      // the grab handle (bag y .2–.245) sits in the curled fingers, about 11 cm below the wrist; the bag hangs clear of the leg
      if (!seated) { setParent(r.bag, r.handR); r.bag.position.set(.015, -.35, 0); r.bag.rotation.set(0, Math.PI / 2, 0); set(P.arm.R, 0, 0, .16); set(P.fore.R, -.08, 0, 0); }
      else { setParent(r.bag, r.chest); r.bag.position.set(0, -.55, .32); r.bag.rotation.set(0, 0, 0); }
    }

    // 吃鹹酥雞：左手托著開口紙袋，右手用竹籤一塊一塊送進嘴裡（EAT_CYCLE 秒一口），咬下去之後嚼；紙袋冒香味線
    // 拎著（合法：干擾者、還沒打開、被打對後收好）：封好的紙袋掛在左手（坐著時放在腿上）
    // correction: a short scripted gesture, then the look fields from core take over (detected here: the snack fold needs it)
    if (p.corrected && !r.wasCorrected) { r.fixT = 0; r.fixKind = p.vtype || (look.snack ? 'gum' : 'backpack'); }
    r.wasCorrected = !!p.corrected;
    const snack = look.snack || null, folding = r.fixT >= 0 && r.fixKind === 'gum';
    const eating = snack === 'eat' || (folding && r.fixT < .9);
    let slide = 0, pucker = 0, chewing = false;
    if (eating) {
      P.ik.L = seated ? HOLD.snackSeatL : HOLD.snackL;
      r.snack.position.set(SNACK_AT.x, seated ? SNACK_AT.ys : SNACK_AT.y, seated ? SNACK_AT.zs : SNACK_AT.z);
      const c = (t + r.seed) % EAT_CYCLE, e = HOLD.eat; // 0–.7 夾、.7–1.2 送到嘴邊、1.2–1.6 咬、1.6–2.2 放下、之後拿著嚼
      let a, b, f;
      if (c < .7) { a = HOLD.chewRest; b = HOLD.pick; f = Math.min(1, c / .35); }
      else if (c < 1.2) { a = HOLD.pick; b = HOLD.bite; f = (c - .7) / .5; }
      else if (c < 1.6) { a = HOLD.bite; b = HOLD.bite; f = 0; }
      else if (c < 2.2) { a = HOLD.bite; b = HOLD.chewRest; f = (c - 1.6) / .6; }
      else { a = HOLD.chewRest; b = HOLD.chewRest; f = 0; }
      if (folding) { a = HOLD.pick; b = HOLD.pick; f = 0; } // 折袋子：右手在袋口
      f = f * f * (3 - 2 * f);
      for (const k of ['wrist', 'palm', 'fingers']) for (let i = 0; i < 3; i++) e[k][i] = mix(a[k][i], b[k][i], f);
      P.ik.R = e; if (seated) P.ikDrop.R = -.08; // 坐著時軀幹往後靠，右手的位置抬高一點，竹籤不會垂到膝蓋
      const atMouth = c >= 1.1 && c < 1.7 && !folding;
      headPitch += atMouth ? -.05 : c < .8 ? .28 : .1; // 低頭看袋子挑一塊，送到嘴邊時抬頭
      chewing = !folding && c >= 1.4;
      if (atMouth) jaw = .16;
    }
    show(r.snack, eating && !(folding && r.fixT > .45)); show(r.skewer, eating && !(folding && r.fixT > .6));
    const steamOn = snack === 'eat' && !folding;
    // 香味線隨鏡頭距離縮放：近看（打巴掌的距離）縮小不擋臉，4–6 m 放大到看得出來
    const steamK = Math.min(1.6, Math.max(.5, .5 + .25 * ((r.camD ?? 3) - 1)));
    for (let i = 0; i < r.steam.length; i++) {
      const m = r.steam[i]; show(m, steamOn);
      if (steamOn) { const f = ((t * .6 + i * .5 + r.seed) % 1); m.position.set(-.13 + .04 * Math.sin(t * 2 + i * 3), .25 + .8 * f, 0); m.scaling.setAll(Math.min(1, 4 * Math.sin(Math.PI * f)) * (.85 + .45 * f) * steamK); }
    }
    const closed = (snack === 'carry' && !eating) || (folding && r.fixT > .45);
    show(r.snackClosed, closed);
    if (closed) {
      if (folding && r.fixT < .9) { setParent(r.snackClosed, r.chest); r.snackClosed.position.copyFrom(r.snack.position); r.snackClosed.rotation.set(0, 0, 0); }
      else if (seated) { setParent(r.snackClosed, r.chest); r.snackClosed.position.set(-.12, -.52, .3); r.snackClosed.rotation.set(0, 0, 0); }
      else { setParent(r.snackClosed, r.handL); r.snackClosed.position.set(.01, -.27, 0); r.snackClosed.rotation.set(0, 0, 0); }
    }
    if (chewing) {
      const c = t * Math.PI * 2 * 1.5, bite = .5 + .5 * Math.sin(c);
      jaw = .02 + .1 * bite; slide = .0028 * Math.cos(c); pucker = .12 * (1 - bite); // the jaw grinds sideways as it closes
      headPitch += (jaw - .07) * 1.2; headRoll += .05 * Math.sin(c); // the head works with the jaw: readable from a few metres
    } else if (look.talking) {
      const n = Math.sin(t * 7.3 + r.seed) + .7 * Math.sin(t * 12.9 + r.seed * 2) + .5 * Math.sin(t * 4.1);
      const gate = Math.sin(t * .8 + r.seed) > -.35 ? 1 : 0;
      jaw = gate * clamp(.06 + .07 * n, 0, .2);
      headYaw += .12 * Math.sin(t * .9 + r.seed); headPitch += .05 * Math.sin(t * 1.7) + .3 * jaw; // a small nod on each syllable
    }
    if (look.gesturing && !(bag === 'hand' && !seated)) { // a loose conversational hand, palm half up, drifting and beating time
      const g = HOLD.talk, a = t * 1.9 + r.seed, beat = Math.sin(t * 3.7 + r.seed * 1.3);
      g.wrist[0] = .05 + .04 * Math.sin(a * .7); g.wrist[1] = -.28 + .05 * Math.sin(a) + .02 * beat; g.wrist[2] = .22 + .04 * Math.sin(a * 1.3 + 1);
      g.palm[0] = -.5 + .25 * Math.sin(a * .8); g.fingers[0] = .15 + .15 * Math.sin(a * .6); g.fingers[1] = .1 + .1 * beat;
      P.ik.R = g;
    }
    show(r.dots, !!look.dots);

    // 嗆聲或「蛤？」時轉過來面向玩家（core 的 p.turned）
    r.turnAmt = mix(r.turnAmt, p.turned ? 1 : 0, ease(dt, 9));
    if (r.turnAmt > .01 && player) {
      const want = wrap(Math.atan2(player.x - p.pos.x, player.z - p.pos.z) - r.yaw);
      const torsoTurn = clamp(want * .45, -.7, .7), headTurn = clamp(want - torsoTurn, -1.1, 1.1);
      P.torso.y = torsoTurn * r.turnAmt; headYaw = mix(headYaw, headTurn, r.turnAmt); headPitch = mix(headPitch, -.05, r.turnAmt);
    }
    if (r.glareT > 0 && player && !p.turned) {
      r.glareT -= dt; const k = Math.min(1, r.glareT / .3, (2 - r.glareT) / .25 + .2);
      const want = wrap(Math.atan2(player.x - p.pos.x, player.z - p.pos.z) - r.yaw);
      headYaw = mix(headYaw, clamp(want, -1.3, 1.3), Math.max(0, k)); headPitch = mix(headPitch, -.12, Math.max(0, k));
    }
    // 嗆「不爽打我啊」：挺胸、下巴抬高、頭歪一邊，臉湊過來給你打；手空著就伸出右手勾手指「來啊」（抱胸的門神維持抱胸）
    if (look.taunt && r.hitT < 0) {
      const bob = Math.sin(t * 5.2 + r.seed);
      P.torso.x -= .1; headPitch -= .2 + .04 * bob; headRoll += .2; headYaw += .06 * bob;
      if (!seated && !look.crossArms && !look.nagging && look.snack !== 'eat' && !(bag === 'hand')) {
        const g = HOLD.beckon, c = .5 + .5 * Math.sin(t * 9 + r.seed);
        g.fingers[1] = .2 + .9 * c; g.fingers[2] = 1 - .8 * c;
        P.ik.R = g; P.ikDrop.R = 0;
      }
    }
    // 「蛤？」：頭往後一縮、歪頭，頭上冒問號
    if (look.huh && r.hitT < 0) { headPitch -= .08; headRoll -= .18; P.torso.x -= .04; }
    show(r.what, !!look.huh && r.hitT < 0);

    // ---- 《捷運搗蛋鬼》----
    // 被撞過的人之後一直瞪著玩家（頭轉過來；脖子轉不到的角度就算了）。不走 glareT／busy，遠處的人照樣降頻擺姿勢
    if (look.glare && player && !p.turned) {
      const want = wrap(Math.atan2(player.x - p.pos.x, player.z - p.pos.z) - r.yaw);
      r.glareAmt = mix(r.glareAmt || 0, Math.abs(want) < 2 ? 1 : 0, ease(dt, 6));
      headYaw = mix(headYaw, clamp(want, -1.25, 1.25), r.glareAmt); headPitch = mix(headPitch, -.06, r.glareAmt);
    } else r.glareAmt = 0;
    // 被撞的那一下：往遠離玩家的方向踉蹌一步再站回來（坐著的人只有上身晃一下）
    if (look.stagger) { if (!r.stagOn) { r.stagOn = true; r.stagT = 0; } r.stagT += dt; } else r.stagOn = false;
    if (r.stagOn) {
      const k = Math.min(1, r.stagT / .6), snap = Math.sin(Math.PI * Math.min(1, k * 1.2)) * (1 - .35 * k);
      const f = p.bumpFrom, dx = f ? p.pos.x - f.x : 0, dz = f ? p.pos.z - f.z : 1, l = Math.hypot(dx, dz) || 1, c = Math.cos(r.yaw), s = Math.sin(r.yaw);
      const lx = (dx * c - dz * s) / l, lz = (dx * s + dz * c) / l; // 推的方向換到他自己的座標（+z 前、+x 右）
      if (!seated) r.figure.position.set(lx * .14 * snap, 0, lz * .14 * snap);
      P.torso.x += lz * .24 * snap; P.torso.z -= lx * .22 * snap; headPitch -= lz * .18 * snap; headRoll += lx * .15 * snap;
      r.lurched = true;
    } else if (r.lurched) { r.figure.position.set(0, 0, 0); r.lurched = false; }
    // 保全吹哨：哨子湊到嘴邊、另一手指著玩家（core 同時設 p.turned，上面已經把身體和頭轉向玩家）
    if (look.whistle) {
      const g = HOLD.aim; g.wrist[1] = -.03 + .02 * Math.sin(t * 11); g.wrist[0] = .03 + .01 * Math.sin(t * 7);
      P.ik.L = HOLD.mouth; P.ik.R = g; P.ikDrop.L = P.ikDrop.R = 0; P.torso.x += .06; headPitch -= .04;
    }

    // hit: head snaps sideways, the upper body rocks, a red handprint stays, stars circle for a moment
    if (p.slapped && !r.wasSlapped) r.hitT = 0;
    r.wasSlapped = !!p.slapped;
    if (r.hitT >= 0) {
      r.hitT += dt; const k = r.hitT;
      const snap = k < .12 ? k / .12 : Math.exp(-(k - .12) * 2.2);
      headRoll += .45 * snap; headYaw += -.6 * snap; P.torso.z += .12 * snap; P.torso.y -= .15 * snap;
      r.stars.forEach((s, i) => { show(s, k < 2.2); const a = k * 5 + i * 2.1; s.position.set(Math.cos(a) * .13, .32 + .02 * Math.sin(a * 2), Math.sin(a) * .13); });
      show(r.hand, k < 6); if (k > 6) r.hitT = -1;
    } else { for (const s of r.stars) show(s, false); show(r.hand, false); }

    // correction: a short scripted gesture, then the look fields from core take over
    show(r.tissue, false);
    if (r.fixT >= 0) {
      r.fixT += dt; const k = r.fixT, up = Math.min(1, k / .35) * Math.min(1, Math.max(0, (1.4 - k) / .35));
      // 鹹酥雞：右手到袋口把袋子折起來（上面的 eating 區塊處理 .9 s 前的手勢），之後封好的袋子垂到左手邊拎著；或右手到手機上切成耳機
      if (r.fixKind === 'gum') { if (k < .9) headPitch += .3; else if (k < 1.3) { P.ik.L = HOLD.snackL; P.ikDrop.L = .35 * (k - .9) / .4; } }
      else if (r.fixKind === 'drama') { P.ikDrop.L = .12 * up; if (up > .05) { P.ik.R = HOLD.tapPhone; P.ikDrop.R = .4 * (1 - up) + .12 * up; } }
      else if (r.fixKind === 'backpack' && up > .05) { P.ik.R = HOLD.strap; P.ikDrop.R = .4 * (1 - up); } // reach for the strap to slip it off
      if (k > 1.5) r.fixT = -1;
    }

    set(P.head, headPitch, headYaw, headRoll);
    // a closed slit stays on while they talk or chew, so pauses don't make the mouth blink out
    const talk = !!(look.talking || chewing) || jaw > .02;
    show(r.mouth, talk);
    if (talk) { r.mouth.scaling.set(1 - pucker, 1 + jaw * MOUTH.open, 1); r.mouth.position.x = r.body.mouth.at.x + slide; }
    applyPose(r, hipLift, hipBack);
  }

  function place(r, p, dt, seated) {
    const moved = r.last ? Math.hypot(p.pos.x - r.last.x, p.pos.z - r.last.z) : 0;
    if (!r.last) r.last = { x: 0, z: 0 };
    r.last.x = p.pos.x; r.last.z = p.pos.z;
    const moving = !seated && moved > .0005 && moved < .5;
    r.walk = mix(r.walk, moving ? 1 : 0, ease(dt, 8));
    r.phase = (r.phase + moved * Math.PI * 2 / (p.look?.elder ? .8 : 1.3)) % (Math.PI * 2); // 長輩小碎步：步幅短、步頻高
    r.root.position.set(p.pos.x, 0, p.pos.z);
    const heading = p.heading ?? 0;
    r.yaw = dt > 0 && Math.abs(wrap(heading - r.yaw)) < 2.5 ? r.yaw + wrap(heading - r.yaw) * ease(dt, 10) : heading;
    r.root.rotation.y = r.yaw;
    r.figure.scaling.setAll(r.scale * MODEL_SCALE);
    if (seated) { r.proxy.scaling.set(.5, 1.25, .62); r.proxy.position.set(0, .66, .05); }
    else { r.proxy.scaling.set(.44, 1.72 * r.scale, .32); r.proxy.position.set(0, .86 * r.scale, 0); }
  }

  function acquire(p) {
    const elder = p.look?.elder, men = p.kind === 'violator', guard = !!p.look?.guard; // 讓座俠是阿伯（台詞是阿伯口吻）；長輩干擾者男女都有
    const index = guard ? GUARD : elder ? (men ? ELDER_MEN : ELDER_ALL)[hash(p.id) % (men ? ELDER_MEN : ELDER_ALL).length] : (Number.isFinite(p.outfit) ? p.outfit : hash(p.id)) % BASE_OUTFITS, body = bodies[OUTFITS[index].body];
    const r = body.free.pop() || makeRig(body);
    if (r.outfit !== index) { geometryFor(body, index).applyToMesh(r.mesh); r.mesh.setBoundingInfo(r.box); r.outfit = index; }
    guardKit(r, guard);
    return r;
  }

  const cam = { pos: new B.Vector3(), dir: new B.Vector3() };
  const ready = loadBodies(B, scene).then(b => {
    if (disposed) { for (const x of Object.values(b)) x.container.dispose(); throw new Error('disposed'); }
    bodies = b;
    // pre-build a pool while the title screen is up so the first crowded frames don't stall. Outfits come from id hashes, so one
    // body type can take well over its 1/6 share of a full car (~50 people): POOL_PER_BODY each (6 × 12 = 72) keeps makeRig out of play.
    for (const body of Object.values(bodies)) {
      const outfits = OUTFITS.map((o, i) => i).filter(i => OUTFITS[i].body === body.id);
      for (let k = 0; k < POOL_PER_BODY; k++) { const index = outfits[k % outfits.length], r = makeRig(body); geometryFor(body, index).applyToMesh(r.mesh); r.mesh.setBoundingInfo(r.box); r.outfit = index; body.free.push(r); }
    }
    return 'gltf';
  });

  return {
    ready,
    /** passengers: array of ARCHITECTURE passenger objects; ids not present are hidden and their rigs recycled. */
    sync(passengers, dt, player) {
      if (!bodies) return;
      frame++;
      const camera = scene.activeCamera;
      if (camera) { cam.pos.copyFrom(camera.globalPosition); camera.getDirectionToRef(B.Axis.Z, cam.dir); }
      const seen = new Set();
      for (const p of passengers) {
        seen.add(p.id);
        let r = rigs.get(p.id);
        if (!r) {
          r = acquire(p);
          r.id = p.id; r.last = null; r.hitT = r.fixT = -1; r.retortKey = null; r.retortT = 0; r.glareT = 0; r.turnAmt = 0; r.walk = 0; r.wasSlapped = !!p.slapped; r.wasCorrected = !!p.corrected;
          r.yaw = p.heading ?? 0; r.scale = p.look?.guard ? 1 : .93 + (hash(p.id) % 8) / 100; r.proxy.metadata.id = p.id; r.acc = 0;
          r.stagOn = false; r.glareAmt = 0; if (r.lurched) { r.figure.position.set(0, 0, 0); r.lurched = false; }
          r.root.setEnabled(true); rigs.set(p.id, r); r.fresh = true;
        }
        const seated = !!p.seated;
        place(r, p, dt, seated);
        // Far or behind-the-camera people re-pose at a third of the frame rate (root placement still every frame).
        r.acc += dt;
        const dx = p.pos.x - cam.pos.x, dz = p.pos.z - cam.pos.z, d = Math.hypot(dx, dz);
        r.camD = Math.hypot(d, 1.6 - (p.seated ? 1.2 : 1.5));
        const behind = d > 1.5 && (dx * cam.dir.x + dz * cam.dir.z) < -.2 * d;
        const busy = p.turned || p.slapped && r.hitT >= 0 || r.fixT >= 0 || r.glareT > 0 || p.look?.stagger; // p.turned 涵蓋嗆聲與「蛤？」；踉蹌只有 0.6 s
        const lk = p.look || {}, key = (seated ? 1 : 0) | (lk.blockingDoor ? 2 : 0) | (lk.snack === 'eat' ? 4 : lk.snack ? 8192 : 0) | (lk.crossArms ? 4096 : 0) | (lk.gesturing ? 8 : 0)
          | (PHONE_KEY[lk.phone] || 0) << 4 | (BAG_KEY[lk.bag] || 0) << 7 | (lk.nagging ? 512 : 0) | (lk.nagged ? 1024 : 0) | (lk.say ? 2048 : 0)
          | (lk.taunt ? 16384 : 0) | (lk.huh ? 32768 : 0) | (lk.glare ? 65536 : 0) | (lk.whistle ? 131072 : 0);
        if (key !== r.key) { r.key = key; r.fresh = true; } // a new stance never waits for a throttled frame
        if (r.fresh || busy || dt === 0 || !((d > 7 || behind) && (frame + r.slot) % 3)) { pose(r, p, r.acc, player); r.acc = 0; r.fresh = false; }
      }
      for (const [id, r] of rigs) if (!seen.has(id)) { r.root.setEnabled(false); rigs.delete(id); r.body.free.push(r); }
    },
    hit(id) { const r = rigs.get(id); if (r) r.hitT = 0; },
    glare(id, sec = 2) { const r = rigs.get(id); if (r) r.glareT = sec; },
    pickPredicate: m => m.metadata?.person?.id != null && m.isEnabled(),
    rigOf: id => rigs.get(id),
    stats: () => {
      let tris = 0; for (const r of rigs.values()) tris += (r.mesh.getTotalIndices() || r.mesh.getTotalVertices()) / 3;
      return { kind: 'gltf', active: rigs.size, pooled: bodies ? Object.values(bodies).reduce((s, b) => s + b.free.length, 0) : 0, outfits: OUTFITS.length, bones: rigs.size * JOINTS.length, tris };
    },
    dispose() {
      disposed = true;
      const drop = r => { r.root.dispose(); r.skeleton?.dispose(); };
      for (const r of rigs.values()) drop(r);
      if (bodies) for (const b of Object.values(bodies)) {
        b.free.forEach(drop); for (const g of b.geometries.values()) g.dispose(); b.container.dispose();
        b.mouth?.mesh.dispose(); b.handprint?.dispose();
      }
      studio.mouth.dispose();
      for (const m of Object.values(S)) { if (m.material && m.material !== studio.material) m.material.dispose(true, true); m.dispose(); }
      studio.material.dispose(); studio.skinned.dispose();
      rigs.clear();
    },
  };
}
