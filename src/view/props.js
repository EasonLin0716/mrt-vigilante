// 《捷運搗蛋鬼》的第一人稱道具（docs/PRANKSTER-SPEC.md §2.6）：畫面右下拿著一盒鹹酥雞的手。背包肩帶是 HUD 的 CSS（hud.js），不佔 draw call。
// 整隻手加紙盒、塑膠袋、炸物、竹籤合併成一個頂點色 mesh、一個材質＝多 1 個 draw call（約 1,270 個三角形）；掛在相機底下、renderingGroupId 1（畫在車廂之後、深度重清），所以不會插進乘客身體裡。
// export createProps(B, scene, camera, { touch }) → { setVisible(b), eat(), bump(), update(dt, moving 0..1), mesh }
// 位置依相機的水平固定視角與目前長寬比算（手機橫向比較扁，紙盒要跟著下緣走）；手機上往中間靠，避開右下角的兩顆按鈕。

import { sculptor } from './person-models.js';

const EAT = 1.5; // 吃的動作秒數（與 CONFIG.prank.eatDuration 相同；這裡只是演出）

// 夜市鹹酥雞：開口白紙盒（微斜、薄邊）裝在皺皺的薄塑膠袋裡，上面堆滿鹽酥雞塊、米血糕、魷魚圈、炸菇、甜不辣、洋蔥絲、九層塔、四季豆，插兩三支竹籤。
// 全部低多邊形、面面平塗（flat shading），每一面顏色小幅抖動＝炸衣的顆粒感；亂數固定種子，每次長得一樣。
function friedChicken(B, scene, material) {
  const positions = [], normals = [], colors = [], indices = [];
  let seed = 20261222;
  const rnd = () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const R = (a, b) => a + (b - a) * rnd(), pick = a => a[Math.floor(rnd() * a.length)];
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  // 一個平塗三角形；ref＝面要背對的點（toward 時改成朝向它），自動決定繞向
  const tri = (p, q, r, color, ref, toward = false, jitter = .06) => {
    let n = cross(sub(q, p), sub(r, p));
    if (ref) { const c = mul(add(add(p, q), r), 1 / 3), d = dot(n, sub(c, ref)); if (toward ? d > 0 : d < 0) { [q, r] = [r, q]; n = mul(n, -1); } }
    const l = Math.hypot(...n) || 1, k = 1 + R(-jitter, jitter), c = (Array.isArray(color) ? color : hex(color)).map(v => Math.min(1, v * k)), i = positions.length / 3;
    for (const v of [p, q, r]) { positions.push(...v); normals.push(n[0] / l, n[1] / l, n[2] / l); colors.push(...c, 1); }
    indices.push(i, i + 2, i + 1);
  };
  const quad = (a, b, c, d, color, ref, toward, jitter) => { tri(a, b, c, color, ref, toward, jitter); tri(a, c, d, color, ref, toward, jitter); };
  const rot = ([x, y, z], [rx, ry, rz]) => { // 依序繞 x、y、z
    let c = Math.cos(rx), s = Math.sin(rx); [y, z] = [y * c - z * s, y * s + z * c];
    c = Math.cos(ry); s = Math.sin(ry); [x, z] = [x * c + z * s, -x * s + z * c];
    c = Math.cos(rz); s = Math.sin(rz); [x, y] = [x * c - y * s, x * s + y * c];
    return [x, y, z];
  };

  // —— 紙盒：底 .104×.072、口 .136×.096、高 .09，紙厚 .003 ——
  const H = .09, T = .003, PAPER = '#f8f5ee', INSIDE = '#e3dccb';
  const corner = (y, inset = 0) => { const k = y / H, ax = .052 + .016 * k - inset, az = .036 + .012 * k - inset; return [[-ax, y, -az], [ax, y, -az], [ax, y, az], [-ax, y, az]]; };
  const b0 = corner(0), t0 = corner(H), b1 = corner(.006, T), t1 = corner(H, T), mid = [0, H / 2, 0];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    quad(b0[i], b0[j], t0[j], t0[i], PAPER, mid, false, .02); // 外壁
    quad(b1[i], b1[j], t1[j], t1[i], INSIDE, mid, true, .02); // 內壁（朝盒心）
    quad(t0[i], t0[j], t1[j], t1[i], '#fffdf7', [0, 0, 0], false, 0); // 盒口薄邊
  }
  quad(b0[0], b0[1], b0[2], b0[3], PAPER, [0, 1, 0]);
  tri(add(b0[0], [.012, .03, -.0005]), add(b0[0], [.036, .022, -.0005]), add(b0[0], [.022, .052, -.0005]), '#efe2bd', mid, false, 0); // 外壁上的一小塊油漬

  // —— 塑膠袋：比紙盒大一圈，包住下半截；上緣皺成鋸齒、往外翻 ——
  const N = 20, BAG = ['#e4eaee', '#d7dfe4', '#eef2f4', '#cdd6dc'];
  const ring = (y, grow, wobble) => Array.from({ length: N }, (_, i) => {
    const a = i / N * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), k = Math.min(1, y / H);
    const ax = .052 + .016 * k + grow, az = .036 + .012 * k + grow, e = .35; // 超橢圓＝圓角方形
    const g = wobble ? R(-wobble, wobble) : 0;
    return [Math.sign(c) * Math.abs(c) ** e * (ax + g), y + (wobble ? R(-.012, .01) : 0), Math.sign(s) * Math.abs(s) ** e * (az + g)];
  });
  const rings = [ring(-.004, -.006, 0), ring(.012, .004, .0015), ring(.045, .006, .002), ring(.068, .011, .004)];
  for (let r = 1; r < rings.length; r++) for (let i = 0; i < N; i++) {
    const j = (i + 1) % N, a = rings[r - 1][i], b = rings[r - 1][j], c = rings[r][j], d = rings[r][i], ref = [0, (a[1] + d[1]) / 2, 0];
    quad(a, b, c, d, pick(BAG), ref, false, .05);
    if (r === rings.length - 1) quad(a, b, c, d, '#c4ccd2', ref, true, .05); // 翻開的袋緣看得到內側
  }
  for (let i = 0; i < N; i++) tri(rings[0][i], rings[0][(i + 1) % N], [0, -.006, 0], BAG[1], [0, 1, 0]);

  // —— 炸物 ——
  const ICO = (() => { const t = (1 + Math.sqrt(5)) / 2, v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(p => mul(p, 1 / Math.hypot(...p)));
    const f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    return { v, f }; })();
  const blob = (c, s, palette, rough = .25) => { // 凹凸的炸塊（打亂半徑的二十面體）
    const e = [R(-.6, .6), R(0, 6.3), R(-.6, .6)], v = ICO.v.map(p => add(c, rot([p[0] * s[0] * R(1 - rough, 1 + rough), p[1] * s[1] * R(1 - rough, 1 + rough), p[2] * s[2] * R(1 - rough, 1 + rough)], e)));
    for (const [a, b, d] of ICO.f) tri(v[a], v[b], v[d], pick(palette), c, false, .08);
  };
  const slab = (c, s, e, palette, speck) => { // 方塊再切 2×2、頂點抖動（米血糕、甜不辣）
    const key = (i, j, k) => i * 9 + j * 3 + k, J = {};
    const P = (i, j, k) => { const id = key(i, j, k); if (!J[id]) J[id] = add(c, rot([(i - 1) * s[0] * R(.85, 1.1), (j - 1) * s[1] * R(.8, 1.15), (k - 1) * s[2] * R(.85, 1.1)], e)); return J[id]; };
    const face = (f) => { for (let u = 0; u < 2; u++) for (let w = 0; w < 2; w++) {
      const g = [f(u, w), f(u + 1, w), f(u + 1, w + 1), f(u, w + 1)].map(a => P(...a));
      for (const t of [[0, 1, 2], [0, 2, 3]]) tri(g[t[0]], g[t[1]], g[t[2]], speck && rnd() < speck ? pick(['#8d8781', '#a19a92', '#6f6964']) : pick(palette), c, false, .1);
    } };
    for (const side of [0, 2]) { face((u, w) => [side, u, w]); face((u, w) => [u, side, w]); face((u, w) => [u, w, side]); }
  };
  const tube = (pts, r, sides, palette, cap = 'flat') => { // 沿折線的細管（洋蔥絲、四季豆、竹籤）
    const ringAt = (i) => { const p = pts[i], d = sub(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]), l = Math.hypot(...d), t = mul(d, 1 / l);
      const up = Math.abs(t[1]) > .9 ? [1, 0, 0] : [0, 1, 0], a = cross(t, up), al = Math.hypot(...a), u = mul(a, 1 / al), w = cross(t, u);
      return Array.from({ length: sides }, (_, k) => { const g = k / sides * Math.PI * 2; return add(p, add(mul(u, Math.cos(g) * r), mul(w, Math.sin(g) * r))); }); };
    const rs = pts.map((_, i) => ringAt(i)), col = pick(palette);
    for (let i = 1; i < pts.length; i++) for (let k = 0; k < sides; k++) { const m = (k + 1) % sides; quad(rs[i - 1][k], rs[i - 1][m], rs[i][m], rs[i][k], col, mul(add(pts[i - 1], pts[i]), .5), false, .06); }
    if (cap) for (const [i, nb] of [[0, 1], [pts.length - 1, pts.length - 2]]) { // 兩端封口；point＝削尖
      const d = sub(pts[i], pts[nb]), tip = add(pts[i], mul(d, cap === 'point' ? r * 4 / Math.hypot(...d) : 0));
      for (let k = 0; k < sides; k++) tri(rs[i][k], rs[i][(k + 1) % sides], tip, col, pts[nb], false, .02);
    }
  };
  const torus = (c, R0, r0, e, palette) => { // 魷魚圈
    const S = 6, K = 4, at = (i, k) => { const a = i / S * Math.PI * 2, b = k / K * Math.PI * 2, rr = R0 + Math.cos(b) * r0; return add(c, rot([Math.cos(a) * rr, Math.sin(b) * r0, Math.sin(a) * rr], e)); };
    for (let i = 0; i < S; i++) for (let k = 0; k < K; k++) { const a = i / S * Math.PI * 2 + Math.PI / S, ctr = add(c, rot([Math.cos(a) * R0, 0, Math.sin(a) * R0], e)); quad(at(i, k), at(i + 1, k), at(i + 1, k + 1), at(i, k + 1), pick(palette), ctr, false, .1); }
  };
  const leaf = (c, yaw, len, wid, palette) => { // 九層塔：菱形葉片、中肋微微隆起，兩面都畫
    const d = rot([len / 2, 0, 0], [0, yaw, R(-.5, .5)]), sd = rot([0, 0, wid / 2], [0, yaw, 0]), base = sub(c, d), tip = add(c, d), rib = add(c, [0, .003, 0]);
    const L = add(sub(c, sd), [0, -.002, 0]), Rr = add(add(c, sd), [0, -.002, 0]), col = pick(palette);
    for (const [p, q] of [[base, L], [L, tip], [tip, Rr], [Rr, base]]) { tri(p, q, rib, col, sub(c, [0, .02, 0]), false, .05); tri(p, q, rib, col, add(c, [0, .02, 0]), false, .05); }
  };

  const CHICKEN = ['#e2ad58', '#d49a46', '#ecc475', '#c98b3a', '#f3d390'], BLOOD = ['#3a3434', '#2e2a2b', '#423b3a'], SQUID = ['#c8772f', '#b5652a', '#d98d40'];
  const SHROOM = ['#c88a34', '#e2ad55', '#a96a28', '#d79c45'], TEMPURA = ['#ddc28c', '#cfb075', '#e8d3a4'], ONION = ['#f3ecda', '#e8dcbd'], BASIL = ['#2f9e35', '#238329', '#44b546'], BEAN = ['#5fa034', '#4b8a28'];
  const AX = .058, AZ = .039, top = (x, z) => H - .006 + .055 * Math.max(0, 1 - (x / AX) ** 2 - (z / AZ) ** 2) ** .8; // 堆起來的弧頂
  // 金角螺旋撒在盒口，依序指定種類，讓每種都分散在表面
  const kinds = 'CCBCSCMCTCCBCSCMCCTCBSCC';
  for (let i = 0; i < kinds.length; i++) {
    const r = Math.sqrt((i + .5) / kinds.length) * .95, a = i * 2.39996 + .4, x = Math.cos(a) * r * AX, z = Math.sin(a) * r * AZ, y = top(x, z) + R(-.003, .003), k = kinds[i];
    if (k === 'C') { const s = R(.0135, .018); blob([x, y, z], [s * R(1, 1.25), s * R(.8, 1), s], CHICKEN, .28); }
    else if (k === 'B') slab([x, y, z], [.02, .0075, .012], [R(-.4, .4), R(0, 6), R(-.4, .4)], BLOOD, .26);
    else if (k === 'S') torus([x, y + .002, z], .0115, .0045, [R(-1.1, -.5), R(0, 6), R(-.4, .4)], SQUID);
    else if (k === 'M') blob([x, y, z], [.017, .009, .014], SHROOM, .45);
    else if (k === 'T') slab([x, y, z], [.0135, .006, .0135], [R(-.4, .4), R(0, 6), R(-.4, .4)], TEMPURA);
  }
  for (const [x, z, yaw] of [[-.025, .004, .6], [.02, -.012, -.9], [.004, .022, 2.1]]) { // 洋蔥絲：彎彎的白條
    const y = top(x, z) + .008, d = rot([.014, 0, 0], [0, yaw, 0]), n = rot([0, 0, .006], [0, yaw, 0]);
    tube([sub(sub([x, y, z], d), n), add([x, y + .004, z], n), add(add([x, y, z], d), mul(n, -.5))], .0022, 3, ONION, false);
  }
  for (const [x, z, yaw] of [[-.032, -.018, .4], [.006, -.004, 1.7], [.034, .012, -.6], [-.012, .02, 2.6], [.026, -.026, 1.1], [-.04, .016, -1.2], [.044, -.008, .2]]) leaf([x, top(x, z) + .009, z], yaw, R(.024, .03), R(.01, .013), BASIL);
  for (const [x, z, yaw] of [[.012, .012, .3], [-.036, -.004, -1], [.03, -.02, 2]]) { const y = top(x, z) + .006, d = rot([.017, 0, 0], [0, yaw, R(-.3, .3)]); tube([sub([x, y, z], d), add([x, y, z], d)], .0034, 5, BEAN); }
  for (const [x, z, lx, lz, h] of [[-.018, -.004, -.05, .01, .13], [.012, .008, .03, .03, .12], [.028, -.014, .07, -.01, .1]]) // 竹籤：斜插、高出炸物一大截
    tube([[x, H - .01, z], [x + lx, H - .01 + h, z + lz]], .0022, 4, ['#dcc28a', '#cfb17a'], 'point');

  const mesh = new B.Mesh('prank food', scene), data = new B.VertexData();
  Object.assign(data, { positions, normals, colors, indices }); data.applyToMesh(mesh);
  mesh.material = material; return mesh;
}

export function createProps(B, scene, camera, { touch = false } = {}) {
  const material = new B.StandardMaterial('props', scene);
  material.specularColor.set(0, 0, 0); material.emissiveColor.set(.42, .42, .42);

  // 相機座標：x 右、y 上、z 往前。紙盒底部在原點，開口朝上；手從右下方伸進畫面握住紙盒下半截。
  const SKIN = '#e2b490', SLEEVE = '#3d5aa8', CUFF = '#2c4380', s = sculptor();
  s.block(.03, .078, .018, .09, -.05, .05, SKIN); // 手掌（紙盒右側）
  for (let i = 0; i < 4; i++) s.block(-.022, .05, .016 + i * .017, .031 + i * .017, -.07, -.054, SKIN); // 四根手指扣在朝自己的這一面
  s.block(-.02, .04, .05, .066, .05, .066, SKIN); // 拇指在另一面
  // 前臂：從手腕往右下、往自己這邊斜出畫面
  s.stack([[-.34, .05, .05, -.25, .21], [-.12, .044, .044, -.1, .12], [-.02, .037, .037, -.03, .075]], SLEEVE, 9);
  s.stack([[-.03, .04, .04, -.036, .078], [.012, .039, .039, -.008, .062]], CUFF, 9);
  const mesh = B.Mesh.MergeMeshes([s.mesh(B, scene, 'prank hand part', material), friedChicken(B, scene, material)], true, true);
  mesh.name = 'prank hand';
  const hold = new B.TransformNode('prank hold', scene);
  hold.parent = camera; mesh.parent = hold;
  mesh.renderingGroupId = 1; mesh.alwaysSelectAsActiveMesh = true; mesh.isPickable = false;
  mesh.setEnabled(false);

  let visible = false, eatT = -1, bumpT = -1, walk = 0, sway = 0;
  const smooth = k => k * k * (3 - 2 * k);

  function update(dt, moving = 0) {
    if (!visible) return;
    const engine = scene.getEngine(), aspect = engine.getAspectRatio(camera), tanH = Math.tan(camera.fov / 2), tanV = tanH / aspect;
    const Z = .62, halfW = Z * tanH, halfH = Z * tanV, scale = Math.min(1, halfH / .3) * .92; // 矮螢幕把道具縮小一點
    let x = halfW * (touch ? .24 : .6), y = -halfH + .058 * scale, z = Z, rx = -.3, rz = -.08, ry = -.3;
    walk += (moving - walk) * Math.min(1, dt * 8); sway += dt * 9 * walk;
    y += Math.sin(sway) * .006 * walk; x += Math.cos(sway * .5) * .004 * walk;
    if (eatT >= 0) {
      eatT += dt;
      if (eatT >= EAT) eatT = -1;
      else {
        const k = eatT < .28 ? smooth(eatT / .28) : eatT > EAT - .3 ? smooth((EAT - eatT) / .3) : 1;
        const chew = k === 1 ? Math.sin((eatT - .28) * 13) * .008 : 0;
        x += (halfW * .16 - x) * k; y += (halfH * .34 + chew) * k; z -= .1 * k; rx -= .42 * k; rz += .06 * k;
      }
    }
    if (bumpT >= 0) {
      bumpT += dt;
      if (bumpT >= .3) bumpT = -1; else { const k = Math.sin(bumpT / .3 * Math.PI); x -= .035 * k; y -= .02 * k; rz += .16 * k; }
    }
    hold.position.set(x, y, z); hold.rotation.set(rx, ry, rz); hold.scaling.setAll(scale);
  }

  return {
    mesh,
    setVisible(b) { visible = !!b; mesh.setEnabled(visible); if (!visible) { eatT = bumpT = -1; } },
    eat() { eatT = 0; },
    bump() { bumpT = 0; },
    update,
  };
}
