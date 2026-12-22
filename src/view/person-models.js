// 第一人稱近距離用的低多邊形程序人偶（真人尺寸 1.65–1.8 m），部位依服裝共用 mesh 以 instance 繪製，48 人約 140 draw calls。
// export createPeople(B, scene) → { sync(passengers, dt, player{x,z}), hit(id), glare(id, sec), pickPredicate(mesh), rigOf(id), stats() }
// passengers 採 ARCHITECTURE 的乘客物件；heading 為 Babylon rotation.y：0 面向 +z（淡水），π/2 面向 +x（右側）。

const SEAT_HIP = .50, HIP_H = .86, THIGH = .43, SHIN = .43, ARM_U = .29, ARM_F = .27, SHOULDER = .2;
// seated thigh angle from vertical: knee height SEAT_HIP - THIGH·cos(a) = SHIN  →  a = acos((SEAT_HIP - SHIN) / THIGH) ≈ 1.407
const SEAT_THIGH = Math.acos((SEAT_HIP - SHIN) / THIGH);

const OUTFITS = [
  { skin: '#e2bd9a', hair: '#2b2422', style: 'short', top: '#3d5a80', sleeves: 'long', legs: '#2f3540', shoes: '#ececec' },
  { skin: '#d9ae8a', hair: '#3a2c26', style: 'long', top: '#c96f6f', sleeves: 'short', legs: '#3b4a63', shoes: '#2d2a2a' },
  { skin: '#c89474', hair: '#1f1c1c', style: 'cap', cap: '#e0b24a', top: '#6b7d5e', sleeves: 'short', legs: '#c2b49a', shoes: '#f0f0f0' },
  { skin: '#ecc8a6', hair: '#4b3328', style: 'bun', top: '#e7dfd2', sleeves: 'long', legs: '#5a6f86', shoes: '#9a6e69' },
  { skin: '#d6a985', hair: '#8f8b85', style: 'short', top: '#585d63', sleeves: 'long', legs: '#45494f', shoes: '#40362f' },
  { skin: '#b98262', hair: '#221d1d', style: 'short', top: '#f2f2ee', sleeves: 'short', legs: '#24282f', shoes: '#d8d0bf' },
  { skin: '#e8c3a0', hair: '#6a4a36', style: 'long', top: '#8c7a93', sleeves: 'long', legs: '#2c2c33', shoes: '#cfc8b8' },
  { skin: '#d2a07c', hair: '#2a2321', style: 'cap', cap: '#2e3a4f', top: '#d9893f', sleeves: 'short', legs: '#3a3f47', shoes: '#ececec' },
  { skin: '#e0b896', hair: '#141212', style: 'bun', top: '#2f6f6a', sleeves: 'long', legs: '#b7a88f', shoes: '#3c3734' },
  { skin: '#cf9d7a', hair: '#3b302b', style: 'short', top: '#a33a46', sleeves: 'long', legs: '#3d414b', shoes: '#cfc8b8' },
  // 長輩（look.elder）：白髮、毛衣背心；只給長輩用，一般乘客的 made % BASE_OUTFITS 抽不到
  { skin: '#d0a07e', hair: '#ecebe6', style: 'short', top: '#7d6a55', sleeves: 'long', legs: '#b9ad94', shoes: '#3a322c' },
  // 保全（《捷運搗蛋鬼》，look.guard）：深藍制服、帽子、螢光黃背心（做在軀幹 mesh 裡）
  { skin: '#d6a985', hair: '#17171a', style: 'cap', cap: '#1c2a4d', top: '#1c2a4d', sleeves: 'long', legs: '#172038', shoes: '#141416', vest: '#d4ec22' },
];

const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

// Closed, smooth-shaded shapes with vertex colours (one material for every person).
export function sculptor() {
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
    // rings: [y, rx, rz, zOffset, xOffset], ascending y, capped at both ends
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
    block(x0, x1, y0, y1, z0, z1, color) { // axis-aligned box
      const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
      const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]];
      for (const q of quads) { // separate vertices per face for flat shading
        const pts = q.map(i => p[i]); add(pts, [[0, 2, 1], [0, 3, 2]], color);
      }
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

// Parts are modelled around their joint, in metres.
const PARTS = {
  pelvis: o => sculptor().stack([[-.09, .15, .11], [.02, .175, .12], [.10, .165, .115]], o.legs),
  torso: o => {
    const s = sculptor(), sh = o.sleeves === 'short';
    s.stack([[0, .155, .105], [.16, .16, .11], [.32, .185, .118], [.44, .2, .115], [.5, .15, .1], [.53, .07, .06]], o.top, 12);
    s.stack([[.48, .05, .05], [.60, .048, .05]], o.skin, 8); // neck
    if (!sh) s.ball(0, .52, -.02, .12, .03, .08, o.top);
    if (o.vest) { // 背心套在軀幹外面一圈，腰和胸各一條銀色反光帶
      s.stack([[.0, .166, .116], [.16, .171, .121], [.32, .196, .129], [.43, .209, .124], [.475, .16, .108]], o.vest, 12);
      s.stack([[.1, .172, .122], [.14, .174, .124]], '#dfe4e8', 12); s.stack([[.27, .19, .129], [.31, .198, .132]], '#dfe4e8', 12);
    }
    return s;
  },
  head: o => {
    const s = sculptor();
    s.stack([[.035, .06, .07, .015], [.09, .082, .092, .01], [.15, .088, .1], [.21, .085, .097, -.005], [.255, .062, .072, -.008], [.275, .02, .025, -.01]], o.skin, 12);
    s.ball(0, .125, .1, .016, .022, .02, o.skin, 6); // nose
    for (const k of [-1, 1]) {
      s.ball(k * .034, .155, .088, .013, .009, .01, '#1b1518', 6); // eyes
      s.ball(k * .034, .172, .09, .02, .005, .008, o.hair, 6); // brows
      s.ball(k * .089, .14, 0, .012, .025, .018, o.skin, 6); // ears
    }
    s.ball(0, .087, .074, .03, .012, .02, '#5a1f22', 6); // mouth interior, shows when the jaw drops
    if (o.style === 'cap') {
      s.stack([[.17, .095, .105, -.005], [.24, .09, .1, -.01], [.29, .05, .06, -.01]], o.cap, 12);
      s.block(-.075, .075, .175, .19, .06, .17, o.cap);
      s.stack([[.07, .08, .05, -.06], [.18, .092, .07, -.05]], o.hair, 10);
    } else {
      s.stack([[.07, .08, .05, -.065], [.14, .094, .08, -.04], [.22, .095, .1, -.01], [.27, .072, .08, -.01], [.292, .02, .03, -.015]], o.hair, 12);
      s.stack([[.17, .07, .02, .085], [.23, .075, .03, .07]], o.hair, 8); // fringe
      if (o.style === 'long') s.stack([[-.08, .075, .035, -.075], [.04, .09, .05, -.07], [.16, .095, .06, -.05]], o.hair, 10);
      if (o.style === 'bun') s.ball(0, .25, -.085, .05, .05, .05, o.hair);
    }
    return s;
  },
  jaw: o => sculptor().stack([[-.075, .03, .03, .045], [-.06, .055, .055, .04], [-.03, .07, .07, .025], [0, .078, .075, .01]], o.skin, 10)
    .ball(0, -.003, .075, .03, .006, .015, '#a85b5b', 6), // lower lip
  upperArm: o => { const sh = o.sleeves === 'short';
    const s = sculptor().stack([[-ARM_U, .04], [-ARM_U * .5, .045], [-.02, .052], [.04, .03]], sh ? o.skin : o.top, 8);
    return sh ? s.stack([[-.13, .056], [-.02, .057], [.045, .035]], o.top, 8) : s; },
  forearm: o => sculptor().stack([[-ARM_F, .03], [-.12, .04], [0, .043]], o.sleeves === 'short' ? o.skin : o.top, 8)
    .ball(0, -ARM_F - .045, .005, .027, .05, .04, o.skin, 6),
  thigh: o => sculptor().stack([[-THIGH, .055, .06], [-THIGH * .5, .07, .075], [-.02, .08, .085], [.04, .06, .065]], o.legs, 8),
  shin: o => sculptor().stack([[-SHIN + .05, .045, .05], [-.2, .055, .06, -.008], [0, .055, .06]], o.legs, 8)
    .stack([[-SHIN, .05, .11, .045], [-SHIN + .055, .052, .11, .04], [-SHIN + .08, .04, .05, 0]], o.shoes, 8),
};

const ACCESSORIES = {
  backpack: () => sculptor().block(-.15, .15, -.2, .2, -.08, .08, '#2b3a55').block(-.12, .12, -.16, .02, .08, .11, '#24324a')
    .block(-.11, -.07, .14, .22, -.03, .03, '#1d2538').block(.07, .11, .14, .22, -.03, .03, '#1d2538'),
  phone: () => sculptor().block(-.036, .036, -.075, .075, -.006, .006, '#151516'),
  earbud: () => sculptor().ball(0, 0, 0, .011, .016, .011, '#f7f7f7', 6).stack([[-.035, .004], [0, .005]], '#f7f7f7', 5),
  tissue: () => sculptor().ball(0, 0, 0, .035, .03, .03, '#fafafa', 6),
  // 鹹酥雞紙袋（與 glTF 版同一款）：白紙袋、紅色印字帶、油漬、袋口冒出炸物與九層塔；封好的袋子；插一塊的竹籤（沿 -y）
  snack: () => snackBag(sculptor())
    .ball(-.025, .18, .005, .03, .026, .026, '#c97a24', 6).ball(.022, .185, -.008, .028, .024, .024, '#dc9534', 6)
    .ball(.0, .195, .012, .026, .022, .022, '#b8661e', 6).ball(.03, .175, .018, .022, .02, .02, '#e0a040', 6)
    .ball(-.03, .19, -.015, .018, .006, .014, '#3f8f3a', 5),
  snackClosed: () => snackBag(sculptor()).block(-.058, .058, .155, .185, -.022, .022, '#e9e1cf').block(-.058, .058, .165, .175, -.024, .024, '#c62a2a'),
  skewer: () => sculptor().block(-.0025, .0025, -.15, 0, -.0025, .0025, '#d8c088').ball(0, -.14, 0, .02, .018, .018, '#cf8428', 6),
};
export function snackBag(s) {
  return s.block(-.06, .06, 0, .17, -.035, .035, '#f4efe2').block(-.0605, .0605, .1, .125, -.0355, .0355, '#c62a2a')
    .ball(-.025, .06, .036, .016, .012, .002, '#d4ab68', 6).ball(.03, .035, .036, .012, .01, .002, '#d9b373', 6).ball(.012, .14, .036, .01, .008, .002, '#d4ab68', 6)
    .ball(.032, .075, -.036, .014, .011, .002, '#d4ab68', 6);
}
const EAT_CYCLE = 3.6;

const ease = (dt, rate) => 1 - Math.exp(-rate * dt), mix = (a, b, t) => a + (b - a) * t;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function buildStudio(B, scene) {
  const material = new B.StandardMaterial('people', scene);
  material.specularColor.set(0, 0, 0);
  const unlit = (name, color, alpha) => { const m = new B.StandardMaterial(name, scene); m.disableLighting = true; m.emissiveColor = B.Color3.FromHexString(color); m.specularColor.set(0, 0, 0); if (alpha) m.alpha = alpha; return m; };
  const screenVideo = unlit('screen video', '#ffb3e0'), screenDim = unlit('screen dim', '#7fb2d9');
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
  };
  sources.glow = sprite('screen glow', .34, .34, c => { const g = c.createRadialGradient(128, 128, 4, 128, 128, 126); g.addColorStop(0, 'rgba(255,190,235,.95)'); g.addColorStop(.35, 'rgba(200,140,255,.45)'); g.addColorStop(1, 'rgba(120,80,255,0)'); c.fillStyle = g; c.fillRect(0, 0, 256, 256); });
  sources.steam = sprite('snack steam', .22, .32, c => {
    c.lineCap = 'round';
    for (const [w, col] of [[22, 'rgba(120,90,60,.55)'], [11, 'rgba(255,250,240,.98)']]) {
      c.lineWidth = w; c.strokeStyle = col;
      for (const x0 of [70, 128, 186]) { c.beginPath(); for (let y = 236; y >= 24; y -= 4) { const x = x0 + 16 * Math.sin((236 - y) / 34 + x0); y === 236 ? c.moveTo(x, y) : c.lineTo(x, y); } c.stroke(); }
    }
  });
  const screenGeo = (name, m) => { const p = B.MeshBuilder.CreatePlane(name, { width: .062, height: .132 }, scene); p.material = m; p.isVisible = false; p.isPickable = false; return p; };
  sources.screenVideo = screenGeo('screen video', screenVideo); sources.screenDim = screenGeo('screen dim', screenDim);
  for (const [k, f] of Object.entries(ACCESSORIES)) { const m = f().mesh(B, scene, 'acc ' + k, material); m.isVisible = false; sources[k] = m; }
  const proxy = B.MeshBuilder.CreateBox('pick proxy', { size: 1 }, scene); proxy.isVisible = false; proxy.isPickable = false;
  sources.proxy = proxy;
  sources.guardBadge = guardBadge(B, scene);
  const cache = new Map();
  return {
    material, sources,
    part(name, outfitIndex) { const key = name + outfitIndex;
      if (!cache.has(key)) { const m = PARTS[name](OUTFITS[outfitIndex]).mesh(B, scene, 'person ' + key, material); m.isVisible = false; cache.set(key, m); }
      return cache.get(key); },
  };
}
function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }

export function createPeople(B, scene) {
  const studio = buildStudio(B, scene), S = studio.sources;
  const rigs = new Map(), free = [], freeElder = [], freeGuard = [];
  const poolOf = outfit => (outfit === GUARD ? freeGuard : outfit === ELDER ? freeElder : free);
  let made = 0;

  function makeRig(outfit) {
    const inst = (src, label, parent, x = 0, y = 0, z = 0) => { const m = src.createInstance(label); m.isPickable = false; m.parent = parent; m.position.set(x, y, z); return m; };
    const part = (name, parent, x, y, z) => inst(studio.part(name, outfit), name, parent, x, y, z);
    const root = new B.TransformNode('passenger', scene);
    const figure = new B.TransformNode('figure', scene); figure.parent = root;
    const pelvis = part('pelvis', figure, 0, HIP_H, 0), torso = part('torso', pelvis, 0, .08, 0);
    const head = part('head', torso, 0, .58, .01), jaw = part('jaw', head, 0, .1, -.01);
    const r = { root, figure, pelvis, torso, head, jaw, outfit, id: null, t: Math.random() * 10, seed: Math.random() * 100, yaw: 0, headYaw: 0, walk: 0, phase: 0, last: null,
      hitT: -1, fixT: -1, fixKind: null, wasSlapped: false, wasCorrected: false, turnAmt: 0 };
    for (const [side, s] of [['left', -1], ['right', 1]]) {
      const arm = part('upperArm', torso, s * SHOULDER, .44, 0), forearm = part('forearm', arm, 0, -ARM_U, 0);
      const leg = part('thigh', pelvis, s * .09, 0, 0), shin = part('shin', leg, 0, -THIGH, 0);
      r[side] = { s, arm, forearm, leg, shin };
    }
    // accessories (all hidden until a passenger's look calls for them)
    r.bag = inst(S.backpack, 'backpack', torso, 0, .3, -.19);
    r.phone = inst(S.phone, 'phone', r.left.forearm, 0, -ARM_F - .06, .045);
    r.screenVideo = inst(S.screenVideo, 'screen', r.phone, 0, 0, .009); r.screenVideo.rotation.y = Math.PI;
    r.screenDim = inst(S.screenDim, 'screen', r.phone, 0, 0, .009); r.screenDim.rotation.y = Math.PI;
    r.glow = inst(S.glow, 'glow', r.phone, 0, 0, .02); r.glow.billboardMode = B.Mesh.BILLBOARDMODE_ALL;
    r.buds = [-1, 1].map(k => inst(S.earbud, 'earbud', head, k * .093, .13, .01));
    r.dots = inst(S.dots, 'dots', root, 0, 1.96, 0); r.dots.billboardMode = B.Mesh.BILLBOARDMODE_ALL;
    r.what = inst(S.what, 'what', head, .13, .3, 0); r.what.billboardMode = B.Mesh.BILLBOARDMODE_ALL;
    r.stars = [0, 1, 2].map(() => { const m = inst(S.star, 'star', head, 0, .32, 0); m.billboardMode = B.Mesh.BILLBOARDMODE_ALL; return m; });
    r.hand = inst(S.hand, 'handprint', head, .068, .1, .074); r.hand.rotation.y = .64;
    r.tissue = inst(S.tissue, 'tissue', r.right.forearm, 0, -ARM_F - .07, .03);
    r.snack = inst(S.snack, 'snack', torso, -.05, -.02, .27); // 托在肚子前
    r.snackClosed = inst(S.snackClosed, 'snack closed', r.left.forearm, 0, -ARM_F - .27, 0);
    r.skewer = inst(S.skewer, 'skewer', r.right.forearm, 0, -ARM_F - .05, .03);
    r.steam = [0, 1].map(() => { const m = inst(S.steam, 'steam', r.snack, 0, .3, 0); m.billboardMode = B.Mesh.BILLBOARDMODE_ALL; return m; });
    r.proxy = S.proxy.createInstance('pick'); r.proxy.parent = root; r.proxy.isVisible = false;
    r.proxy.isPickable = true; r.proxy.metadata = { person: r };
    if (outfit === GUARD) { // 「保全」字牌：胸前與背後
      inst(S.guardBadge, 'guard badge', torso, 0, .37, .128).rotation.y = Math.PI;
      inst(S.guardBadge, 'guard badge', torso, 0, .36, -.128).scaling.setAll(1.3);
    }
    root.setEnabled(false);
    return r;
  }
  const setParent = (m, p) => { if (m.parent !== p) m.parent = p; };
  const show = (m, on) => { if (m.isEnabled(false) !== on) m.setEnabled(on); }; // 只看自己的旗標：rig 回收時 root 是關的，isEnabled() 會因祖先而回 false，藏不掉配件

  function pose(r, p, dt, player) {
    const look = p.look || {}, seated = !!p.seated;
    r.t += dt;
    const t = r.t;
    // placement and walking
    const moved = r.last ? Math.hypot(p.pos.x - r.last.x, p.pos.z - r.last.z) : 0;
    r.last = { x: p.pos.x, z: p.pos.z };
    const moving = !seated && moved > .0005 && moved < .5;
    r.walk = mix(r.walk, moving ? 1 : 0, ease(dt, 8));
    r.phase = (r.phase + moved * Math.PI * 2 / 1.3) % (Math.PI * 2);
    r.root.position.set(p.pos.x, 0, p.pos.z);
    const heading = p.heading ?? 0;
    r.yaw = dt > 0 && Math.abs(wrap(heading - r.yaw)) < 2.5 ? r.yaw + wrap(heading - r.yaw) * ease(dt, 10) : heading;
    r.root.rotation.y = r.yaw;
    r.figure.scaling.setAll(r.scale);

    // proxy follows posture
    if (seated) { r.proxy.scaling.set(.5, 1.25, .62); r.proxy.position.set(0, .66, .05); }
    else { r.proxy.scaling.set(.44, 1.72 * r.scale, .32); r.proxy.position.set(0, .86 * r.scale, 0); }

    const breath = Math.sin(t * 1.8 + r.seed), w = r.walk, sw = Math.sin(r.phase);
    // legs and pelvis
    if (seated) {
      // Thigh tilted SEAT_THIGH below horizontal so the knee sits exactly one shin length (sole included) above the floor,
      // then the shin hangs vertical: thighs rest on the cushion and soles touch the floor (all in figure units, which the
      // per-person scale multiplies together with the floor-relative root, so it holds for every body size).
      r.pelvis.position.set(0, SEAT_HIP, -.06);
      for (const L of [r.left, r.right]) { L.leg.rotation.set(-SEAT_THIGH, 0, L.s * .06); L.shin.rotation.set(SEAT_THIGH, 0, 0); }
    } else {
      r.pelvis.position.set(0, HIP_H - w * .01 * Math.abs(Math.cos(r.phase)), 0);
      for (const L of [r.left, r.right]) { const sg = L.s < 0 ? sw : -sw;
        L.leg.rotation.set(-w * .45 * sg, 0, L.s * .03); L.shin.rotation.set(w * .5 * Math.max(0, -sg) + .02, 0, 0); }
    }
    r.torso.rotation.set(.015 * breath, 0, 0);
    r.pelvis.rotation.set(0, 0, 0);

    // arms: idle, walking swing, sitting on lap
    for (const L of [r.left, r.right]) {
      if (seated) { L.arm.rotation.set(-.3, 0, L.s * .08); L.forearm.rotation.set(-.85, 0, -L.s * .2); } // hands resting on the thighs
      else { const sg = L.s < 0 ? -sw : sw; L.arm.rotation.set(w * .35 * sg, 0, L.s * .1); L.forearm.rotation.set(-.15 - w * .2, 0, 0); }
    }
    let headPitch = 0, headYaw = 0, headRoll = 0, jaw = 0;

    // 長輩：駝背、膝蓋微彎；碎念時再往前彎、低頭瞪人，右手往前下方一下一下地指，左手背在後面
    if (look.elder && !seated) {
      r.torso.rotation.x += .18; headPitch -= .12;
      for (const L of [r.left, r.right]) { L.leg.rotation.x -= .06; L.shin.rotation.x += .1; }
      if (look.nagging) {
        const jab = Math.max(0, Math.sin(t * 6.5 + r.seed));
        r.torso.rotation.x += .14; headPitch += .32; headYaw += .14 * Math.sin(t * 4.1 + r.seed);
        r.right.arm.rotation.set(-1.15 - .12 * jab, 0, -.12); r.right.forearm.rotation.set(-.25 + .2 * jab, 0, 0);
        r.left.arm.rotation.set(.45, 0, .12); r.left.forearm.rotation.set(-1.1, 0, 0);
      }
    }
    if (look.nagged) headYaw += .3 * Math.sign(Math.sin(r.seed) || 1);

    // 門神：抱胸（兩條前臂橫在胸前交疊，左前臂在外）、雙腳張開、挺胸抬下巴
    if ((look.blockingDoor || look.crossArms) && !seated && !(w > .3)) {
      for (const L of [r.left, r.right]) {
        const front = L.s < 0;
        L.arm.rotation.set(front ? -.7 : -.55, 0, -L.s * .22); L.forearm.rotation.set(-1.65, -L.s * (front ? 1.45 : 1.3), 0);
        L.leg.rotation.z = L.s * .12;
      }
      r.torso.rotation.x -= .08; headPitch -= .16;
    }
    // 回嗆「乾你屁事」：頭一甩轉向抱怨的人、下巴往前頂
    if (look.say?.set === 'retort') {
      const say = look.say;
      if (r.retortKey !== say.t0) { r.retortKey = say.t0; r.retortT = 0; }
      r.retortT += dt;
      const k = r.retortT, jerk = k < .12 ? k / .12 : Math.exp(-(k - .12) * 5);
      if (say.to) { const want = wrap(Math.atan2(say.to.x - p.pos.x, say.to.z - p.pos.z) - r.yaw); headYaw = mix(headYaw, clamp(want, -1.1, 1.1), Math.min(1, k / .12)); }
      headPitch -= .22 * jerk; r.torso.rotation.x += .1 * jerk;
    }

    // phone in the left hand, held up in front of the face
    const phone = look.phone || null;
    show(r.phone, !!phone); show(r.screenVideo, phone === 'loud' || phone === 'buds'); show(r.screenDim, phone === 'quiet');
    show(r.glow, phone === 'loud');
    if (phone === 'loud') r.glow.scaling.setAll(.85 + .25 * Math.abs(Math.sin(t * 5.3) * Math.sin(t * 2.1 + r.seed)));
    if (phone && !look.snack) {
      r.left.arm.rotation.set(-.35, 0, 0); r.left.forearm.rotation.set(-1.75, 0, 0);
      r.phone.rotation.set(-1.4, 0, 0); headPitch = .38;
          }
    for (const b of r.buds) show(b, phone === 'buds' || look.buds === true);

    // backpack: back, front, or hanging from the right hand
    const bag = look.bag || null;
    show(r.bag, !!bag);
    if (bag === 'back') { setParent(r.bag, r.torso); r.bag.position.set(0, .3, -.19); r.bag.rotation.set(0, 0, 0); }
    else if (bag === 'front') { setParent(r.bag, r.torso); r.bag.position.set(0, .26, .19); r.bag.rotation.set(0, 0, 0); }
    else if (bag === 'hand') {
      setParent(r.bag, r.right.forearm); r.bag.position.set(0, -ARM_F - .26, 0); r.bag.rotation.set(0, Math.PI / 2, 0);
      if (!seated) { r.right.arm.rotation.set(0, 0, .14); r.right.forearm.rotation.set(-.05, 0, 0); }
      else { setParent(r.bag, r.torso); r.bag.position.set(0, -.12, .3); r.bag.rotation.set(0, 0, 0); }
    }

    // correction detected first: the 鹹酥雞 fold gesture below needs it
    if (p.corrected && !r.wasCorrected) { r.fixT = 0; r.fixKind = p.vtype || (look.snack ? 'gum' : 'backpack'); }
    r.wasCorrected = !!p.corrected;
    // 吃鹹酥雞：左手托著紙袋在肚子前，右手用竹籤夾一塊送到嘴邊、咬、放下嚼（EAT_CYCLE 秒一口）；拎著＝封好的袋子掛在左手
    const snack = look.snack || null, folding = r.fixT >= 0 && r.fixKind === 'gum';
    const eating = snack === 'eat' || (folding && r.fixT < .9);
    let chewing = false;
    if (eating) {
      r.left.arm.rotation.set(-.3, 0, -.08); r.left.forearm.rotation.set(-1.35, .7, 0);
      const c = (t + r.seed) % EAT_CYCLE;
      // pick（袋口）↔ bite（嘴邊）↔ rest（拿著嚼）：上臂 x、前臂 x／y
      const PICK = [-.4, -1.45, -.75], BITE = [-1.35, -2.45, -.35], REST = [-.3, -1.3, -.2];
      let a, b, f;
      if (folding) { a = b = PICK; f = 0; }
      else if (c < .7) { a = REST; b = PICK; f = Math.min(1, c / .35); }
      else if (c < 1.2) { a = PICK; b = BITE; f = (c - .7) / .5; }
      else if (c < 1.6) { a = b = BITE; f = 0; }
      else if (c < 2.2) { a = BITE; b = REST; f = (c - 1.6) / .6; }
      else { a = b = REST; f = 0; }
      f = f * f * (3 - 2 * f);
      r.right.arm.rotation.set(mix(a[0], b[0], f), 0, .05); r.right.forearm.rotation.set(mix(a[1], b[1], f), mix(a[2], b[2], f), 0);
      headPitch += !folding && c >= 1.1 && c < 1.7 ? -.05 : c < .8 || folding ? .3 : .1;
      chewing = !folding && c >= 1.4;
      if (!folding && c >= 1.1 && c < 1.7) jaw = .16;
    }
    show(r.snack, eating && !(folding && r.fixT > .45)); show(r.skewer, eating && !(folding && r.fixT > .6));
    if (eating) r.snack.position.set(-.05, seated ? .02 : -.02, seated ? .3 : .27);
    const steamOn = snack === 'eat' && !folding;
    // 香味線隨鏡頭距離縮放：近看（打巴掌的距離）縮小不擋臉，4–6 m 放大到看得出來
    const steamK = Math.min(1.6, Math.max(.5, .5 + .25 * ((r.camD ?? 3) - 1)));
    r.steam.forEach((m, i) => {
      show(m, steamOn);
      if (steamOn) { const f = (t * .6 + i * .5 + r.seed) % 1; m.position.set(-.13 + .04 * Math.sin(t * 2 + i * 3), .25 + .8 * f, 0); m.scaling.setAll(Math.min(1, 4 * Math.sin(Math.PI * f)) * (.85 + .45 * f) * steamK); }
    });
    const closed = (snack === 'carry' && !eating) || (folding && r.fixT > .45);
    show(r.snackClosed, closed);
    if (closed) {
      if (folding && r.fixT < .9) { setParent(r.snackClosed, r.torso); r.snackClosed.position.copyFrom(r.snack.position); }
      else if (seated) { setParent(r.snackClosed, r.torso); r.snackClosed.position.set(-.12, -.1, .3); }
      else { setParent(r.snackClosed, r.left.forearm); r.snackClosed.position.set(0, -ARM_F - .27, 0); }
    }
    // mouth: chewing is regular; talking is irregular with hand gestures
    if (chewing) {
      jaw = .05 + .09 * (.5 + .5 * Math.sin(t * Math.PI * 2 * 1.5));
    } else if (look.talking) {
      const n = Math.sin(t * 7.3 + r.seed) + .7 * Math.sin(t * 12.9 + r.seed * 2) + .5 * Math.sin(t * 4.1);
      const gate = Math.sin(t * .8 + r.seed) > -.35 ? 1 : 0;
      jaw = gate * clamp(.06 + .07 * n, 0, .2);
      headYaw += .12 * Math.sin(t * .9 + r.seed); headPitch += .05 * Math.sin(t * 1.7);
    }
    if (look.gesturing) {
      const R = r.right; R.arm.rotation.set(-.55 + .25 * Math.sin(t * 2.3 + r.seed), .2, .25 + .15 * Math.sin(t * 3.1));
      R.forearm.rotation.set(-1.2 + .45 * Math.sin(t * 4.3 + r.seed), 0, -.3);
    }
    show(r.dots, !!look.dots);

    // 嗆聲或「蛤？」時轉過來面向玩家（core 的 p.turned）
    r.turnAmt = mix(r.turnAmt, p.turned ? 1 : 0, ease(dt, 9));
    if (r.turnAmt > .01 && player) {
      const want = wrap(Math.atan2(player.x - p.pos.x, player.z - p.pos.z) - r.yaw);
      const torsoTurn = clamp(want * .45, -.7, .7), headTurn = clamp(want - torsoTurn, -1.1, 1.1);
      r.torso.rotation.y = torsoTurn * r.turnAmt; headYaw = mix(headYaw, headTurn, r.turnAmt); headPitch = mix(headPitch, -.05, r.turnAmt);
    }
    // glare (view-only): bystanders turn their head toward the player for a moment after a wrong slap
    if (r.glareT > 0 && player && !p.turned) {
      r.glareT -= dt; const k = Math.min(1, r.glareT / .3, (2 - r.glareT) / .25 + .2);
      const want = wrap(Math.atan2(player.x - p.pos.x, player.z - p.pos.z) - r.yaw);
      headYaw = mix(headYaw, clamp(want, -1.3, 1.3), Math.max(0, k)); headPitch = mix(headPitch, -.12, Math.max(0, k));
    }
    // 嗆「不爽打我啊」：挺胸、下巴抬高、頭歪一邊；手空著就伸出右手勾手指「來啊」
    if (look.taunt && r.hitT < 0) {
      const bob = Math.sin(t * 5.2 + r.seed);
      r.torso.rotation.x -= .08; headPitch -= .2 + .04 * bob; headRoll += .2; headYaw += .06 * bob;
      if (!seated && !look.crossArms && !look.nagging && look.snack !== 'eat' && bag !== 'hand') {
        const R = r.right, c = .5 + .5 * Math.sin(t * 9 + r.seed);
        R.arm.rotation.set(-.75, .15, .35); R.forearm.rotation.set(-.9 - .5 * c, 0, -.2);
      }
    }
    if (look.huh && r.hitT < 0) { headPitch -= .08; headRoll -= .18; }
    show(r.what, !!look.huh && r.hitT < 0);

    // ---- 《捷運搗蛋鬼》----
    // 被撞過的人之後一直瞪著玩家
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
      const lx = (dx * c - dz * s) / l, lz = (dx * s + dz * c) / l;
      if (!seated) r.figure.position.set(lx * .14 * snap, 0, lz * .14 * snap);
      r.torso.rotation.x += lz * .24 * snap; r.torso.rotation.z -= lx * .22 * snap; headPitch -= lz * .18 * snap; headRoll += lx * .15 * snap;
      r.lurched = true;
    } else if (r.lurched) { r.figure.position.set(0, 0, 0); r.torso.rotation.z = 0; r.lurched = false; }
    // 保全吹哨：左手把哨子湊到嘴邊，右手伸直指著玩家
    if (look.whistle) {
      r.left.arm.rotation.set(-1.0, 0, -.25); r.left.forearm.rotation.set(-2.2, .5, 0);
      r.right.arm.rotation.set(-1.45 + .04 * Math.sin(t * 11), 0, .05); r.right.forearm.rotation.set(-.08, 0, 0);
      r.torso.rotation.x += .06; headPitch -= .04;
    }

    // hit: head snaps sideways, red handprint stays, stars circle for a moment
    if (p.slapped && !r.wasSlapped) r.hitT = 0;
    r.wasSlapped = !!p.slapped;
    if (r.hitT >= 0) {
      r.hitT += dt; const k = r.hitT;
      const snap = k < .12 ? k / .12 : Math.exp(-(k - .12) * 2.2);
      headRoll += .45 * snap; headYaw += -.6 * snap;
      r.stars.forEach((s, i) => { show(s, k < 2.2); const a = k * 5 + i * 2.1; s.position.set(Math.cos(a) * .13, .32 + .02 * Math.sin(a * 2), Math.sin(a) * .13); });
      show(r.hand, k < 6); if (k > 6) r.hitT = -1;
    } else { for (const s of r.stars) show(s, false); show(r.hand, false); }

    // correction: a short scripted gesture, then the look fields from core take over
    show(r.tissue, false);
    if (r.fixT >= 0) {
      r.fixT += dt; const k = r.fixT, R = r.right, up = Math.min(1, k / .35) * Math.min(1, Math.max(0, (1.4 - k) / .35));
      if (r.fixKind === 'gum' && k >= .9 && k < 1.3) { const d = (k - .9) / .4; r.left.arm.rotation.set(-.35 * (1 - d), 0, .12); r.left.forearm.rotation.set(-1.25 * (1 - d), 0, 0); } // 折好的袋子垂到左手邊拎著
      else if (r.fixKind === 'drama') { const Lf = r.left; Lf.arm.rotation.set(-.6, 0, .1); R.arm.rotation.set(-.9 * up, 0, .2 * up); R.forearm.rotation.set(-1.7 * up, 0, -.2 * up); }
      else if (r.fixKind === 'backpack') { R.arm.rotation.set(-.7 * up, 0, .3 * up); R.forearm.rotation.set(-1.2 * up, 0, 0); }
      if (k > 1.5) r.fixT = -1;
    }

    r.head.rotation.set(headPitch, headYaw, headRoll);
    r.jaw.rotation.set(jaw, 0, 0);
  }

  return {
    /** passengers: array of ARCHITECTURE passenger objects; ids not present are hidden and their rigs recycled. */
    sync(passengers, dt, player) {
      const seen = new Set();
      for (const p of passengers) {
        seen.add(p.id);
        let r = rigs.get(p.id);
        if (!r) {
          const elder = !!p.look?.elder, guard = !!p.look?.guard, pool = guard ? freeGuard : elder ? freeElder : free;
          r = pool.pop() || makeRig(guard ? GUARD : elder ? ELDER : p.outfit ?? (made++ % BASE_OUTFITS));
          r.id = p.id; r.last = null; r.hitT = r.fixT = -1; r.retortKey = null; r.retortT = 0; r.glareT = 0; r.turnAmt = 0; r.walk = 0; r.wasSlapped = !!p.slapped; r.wasCorrected = !!p.corrected;
          r.stagOn = false; r.glareAmt = 0; if (r.lurched) { r.figure.position.set(0, 0, 0); r.torso.rotation.z = 0; r.lurched = false; }
          r.yaw = p.heading ?? 0; r.scale = guard ? 1 : .93 + (hash(p.id) % 8) / 100; r.proxy.metadata.id = p.id;
          r.root.setEnabled(true); rigs.set(p.id, r);
        }
        const cp = scene.activeCamera?.globalPosition; r.camD = cp ? Math.hypot(p.pos.x - cp.x, p.pos.z - cp.z) : 3;
        pose(r, p, dt, player);
      }
      for (const [id, r] of rigs) if (!seen.has(id)) { r.root.setEnabled(false); rigs.delete(id); poolOf(r.outfit).push(r); }
    },
    /** Play the slap reaction right now (also triggered automatically when passenger.slapped turns true). */
    hit(id) { const r = rigs.get(id); if (r) r.hitT = 0; },
    /** Bystander glare: head turns toward the player for `sec` seconds (no '?' marker). */
    glare(id, sec = 2) { const r = rigs.get(id); if (r) r.glareT = sec; },
    /** For scene.pickWithRay: matches the per-person pick proxies; mesh.metadata.id is the passenger id. */
    pickPredicate: m => m.metadata?.person?.id != null && m.isEnabled(),
    rigOf: id => rigs.get(id),
    stats: () => ({ active: rigs.size, pooled: free.length, outfits: OUTFITS.length }),
  };
}

const BASE_OUTFITS = 10, ELDER = 10, GUARD = 11;

// 保全背心上的「保全」字牌（與 glTF 版同一款）：螢光黃底、上下銀色反光帶、深藍字
function guardBadge(B, scene) {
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
function hash(v) { const s = String(v); let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }
