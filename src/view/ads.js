// 車窗上方廣告燈箱的 4 檔戲仿廣告（全部程序繪製，不用外部圖片）。品牌名、logo、角色都是自創，只借用配色與版式的感覺：
//   0 TWOBOY 兔寶衣（平價休閒服）· 1 爛番薯 Rotten Potatoes（電影評分）· 2 Oops Eats 歐噗外送 · 3 九天堂 Ninjendo（掌機）
// export drawAdAtlas(B, scene, aspect) → DynamicTexture 2048×2048：4 列各 2048×512，第 i 列是第 i 檔廣告。
// 每列以「邏輯座標」2048 × (2048 / aspect) 繪製再縱向拉伸到 512 px，貼到 aspect 寬高比的面板上時圖形不變形。
// 一張貼圖、一個材質：所有廣告面板合併成一個 mesh，不增加 draw call。用 adRowUV(row) 換算面板的 v 範圍。

export const AD_ROWS = 4;
const ROW_PX = 512, TEX_W = 2048;
const FONT = '"PingFang TC","Noto Sans TC","Microsoft JhengHei","Heiti TC","Helvetica Neue",Arial,sans-serif';

/** v range [v0, v1] of atlas row `row` (row 0 is the top of the canvas; DynamicTexture puts canvas top at v = 1). */
export function adRowUV(row) { return [1 - (row + 1) / AD_ROWS, 1 - row / AD_ROWS]; }

export function drawAdAtlas(B, scene, aspect) {
  const tex = new B.DynamicTexture('ad campaigns', { width: TEX_W, height: ROW_PX * AD_ROWS }, scene, true);
  tex.anisotropicFilteringLevel = 8;
  tex.wrapU = tex.wrapV = B.Texture.CLAMP_ADDRESSMODE;
  const c = tex.getContext(), W = TEX_W, H = Math.round(TEX_W / aspect);
  [drawTwoboy, drawPotatoes, drawOops, drawNinjendo].forEach((draw, row) => {
    c.save();
    c.setTransform(1, 0, 0, ROW_PX / H, 0, row * ROW_PX);
    c.beginPath(); c.rect(0, 0, W, H); c.clip();
    draw(c, W, H);
    printFinish(c, W, H);
    c.restore();
  });
  tex.update(); return tex;
}

// ---------- shared helpers ----------

const font = (weight, size) => `${weight} ${size}px ${FONT}`;
/** Largest size ≤ max at which `text` (plus a stroke of `pad` px on each side) fits w × h. Sets c.font. */
function fit(c, text, weight, max, w, h, pad = 0) {
  let size = max, m;
  for (; size > 8; size -= 2) {
    c.font = font(weight, size); m = c.measureText(text);
    if (m.width + 2 * pad * size / max <= w && m.actualBoundingBoxAscent + m.actualBoundingBoxDescent + 2 * pad * size / max <= h) break;
  }
  c.font = font(weight, size); m = c.measureText(text);
  return { size, w: m.width, asc: m.actualBoundingBoxAscent, desc: m.actualBoundingBoxDescent };
}
/**
 * Text fitted to a w × h box whose top-left is (x, y), optionally rotated by `angle` about that corner and slanted by
 * `skew`. `fat` adds a same-colour round-joined stroke (PingFang has no Black weight). Returns the box's used width.
 */
function text(c, str, x, y, w, h, { weight = '900', max = 200, color = '#fff', fat = 0, angle = 0, skew = 0, align = 'left',
  outline = null, outlineW = 0, shadow = null, gradient = null } = {}) {
  const pad = fat / 2 + outlineW / 2;
  const f = fit(c, str, weight, max, w - Math.abs(skew) * h, h, pad);
  const k = f.size / max;
  c.save();
  c.translate(x, y); if (angle) c.rotate(angle); if (skew) c.transform(1, 0, -skew, 1, 0, 0);
  const ax = align === 'center' ? w / 2 : align === 'right' ? w - pad * k : pad * k;
  const by = (h - f.asc - f.desc) / 2 + f.asc;
  c.textAlign = align; c.textBaseline = 'alphabetic'; c.lineJoin = 'round'; c.miterLimit = 2;
  if (shadow) { c.shadowColor = shadow[0]; c.shadowBlur = shadow[1]; c.shadowOffsetX = shadow[2]; c.shadowOffsetY = shadow[3]; }
  if (outline) { c.strokeStyle = outline; c.lineWidth = (outlineW + fat) * k; c.strokeText(str, ax, by); c.shadowColor = 'transparent'; }
  let fill = color;
  if (gradient) { fill = c.createLinearGradient(0, by - f.asc, 0, by + f.desc); gradient.forEach(([t, col]) => fill.addColorStop(t, col)); }
  c.fillStyle = fill;
  if (fat) { c.strokeStyle = fill; c.lineWidth = fat * k; c.strokeText(str, ax, by); c.shadowColor = 'transparent'; }
  c.fillText(str, ax, by);
  c.restore();
  return f.w;
}
const poly = (c, pts, fill) => { c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.fillStyle = fill; c.fill(); };
const lin = (c, x0, y0, x1, y1, stops) => { const g = c.createLinearGradient(x0, y0, x1, y1); stops.forEach(([t, col]) => g.addColorStop(t, col)); return g; };
const rad = (c, x, y, r0, r1, stops, x1 = x, y1 = y) => { const g = c.createRadialGradient(x, y, r0, x1, y1, r1); stops.forEach(([t, col]) => g.addColorStop(t, col)); return g; };
function rr(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
const ell = (c, x, y, rx, ry, fill, rot = 0) => { c.beginPath(); c.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2); c.fillStyle = fill; c.fill(); };

/** Renders `paint(ctx)` on an offscreen layer, adds a rim light on its silhouette, then composites it with a soft drop shadow. */
function cutout(c, w, h, x, y, paint, { rim = 'rgba(255,255,255,.75)', rimDx = -7, rimDy = 5, shadow = 'rgba(0,0,0,.4)', blur = 26, sx = 10, sy = 6 } = {}) {
  const make = () => { const k = document.createElement('canvas'); k.width = w; k.height = h; return k; };
  const layer = make(), l = layer.getContext('2d'); paint(l);
  if (rim) { // the silhouette minus itself shifted = a crescent on the lit edge
    const edge = make(), e = edge.getContext('2d');
    e.drawImage(layer, 0, 0); e.globalCompositeOperation = 'source-in'; e.fillStyle = rim; e.fillRect(0, 0, w, h);
    e.globalCompositeOperation = 'destination-out'; e.drawImage(layer, rimDx, rimDy);
    e.globalCompositeOperation = 'source-over';
    l.save(); l.globalCompositeOperation = 'source-atop'; l.filter = 'blur(1.5px)'; l.drawImage(edge, 0, 0); l.restore();
  }
  c.save(); c.shadowColor = shadow; c.shadowBlur = blur; c.shadowOffsetX = sx; c.shadowOffsetY = sy;
  c.drawImage(layer, x, y); c.restore();
}

/**
 * A smiling, shoulders-up model in unit space: neck base at (0, 0), head centre at (0, -125), shoulders ±150 wide.
 * Draw with ctx already translated/scaled. o: { skin, hair, style: 'short'|'bob'|'pony', top, top2, collar: 'hood'|'crew'|'knit',
 * wave: true (raised right hand), tilt }.
 */
function model(c, o) {
  const skin = o.skin || '#f1c7a5', skinD = o.skinD || '#d99c78', hair = o.hair || '#1d1612';
  c.save(); c.rotate(o.tilt || 0);
  // torso
  c.beginPath(); c.moveTo(-175, 330); c.bezierCurveTo(-178, 150, -165, 70, -120, 40); c.bezierCurveTo(-80, 18, -45, 10, 0, 10);
  c.bezierCurveTo(45, 10, 80, 18, 120, 40); c.bezierCurveTo(165, 70, 178, 150, 175, 330); c.closePath();
  c.fillStyle = lin(c, -170, 0, 170, 300, [[0, o.top2 || o.top], [.55, o.top], [1, shade(o.top, -.35)]]); c.fill();
  // fabric folds
  c.strokeStyle = 'rgba(0,0,0,.14)'; c.lineWidth = 8; c.lineCap = 'round';
  for (const [x0, y0, x1, y1] of [[-110, 120, -95, 300], [95, 110, 120, 300], [-30, 170, -10, 300]]) { c.beginPath(); c.moveTo(x0, y0); c.quadraticCurveTo((x0 + x1) / 2 + 14, (y0 + y1) / 2, x1, y1); c.stroke(); }
  if (o.print) { c.save(); c.translate(-5, 175); c.rotate(-.05); text(c, o.print, -80, -30, 160, 60, { color: o.printColor || '#fff', max: 60 }); c.restore(); }
  // neck
  c.fillStyle = lin(c, 0, -50, 0, 20, [[0, skinD], [1, skin]]); rr(c, -30, -60, 60, 80, 22); c.fill();
  // collar
  if (o.collar === 'hood') {
    c.beginPath(); c.moveTo(-95, 30); c.bezierCurveTo(-90, -30, 90, -30, 95, 30); c.bezierCurveTo(60, 60, -60, 60, -95, 30); c.closePath();
    c.fillStyle = shade(o.top, -.18); c.fill();
    c.strokeStyle = '#f5f5f0'; c.lineWidth = 7; for (const s of [-1, 1]) { c.beginPath(); c.moveTo(s * 26, 48); c.lineTo(s * 30, 125); c.stroke(); }
  } else if (o.collar === 'knit') {
    c.beginPath(); c.moveTo(-62, 18); c.quadraticCurveTo(0, 74, 62, 18); c.lineWidth = 22; c.strokeStyle = shade(o.top, -.12); c.stroke();
  } else { c.beginPath(); c.moveTo(-50, 14); c.quadraticCurveTo(0, 50, 50, 14); c.lineWidth = 14; c.strokeStyle = shade(o.top, -.2); c.stroke(); }
  // back hair (behind the head)
  if (o.style === 'bob') { c.beginPath(); c.moveTo(-92, -120); c.bezierCurveTo(-110, -40, -100, -10, -70, -8); c.lineTo(70, -8); c.bezierCurveTo(100, -10, 110, -40, 92, -120); c.closePath(); c.fillStyle = hair; c.fill(); }
  if (o.style === 'pony') { ell(c, 92, -150, 34, 70, hair, .5); }
  // ears + head
  for (const s of [-1, 1]) ell(c, s * 74, -118, 15, 22, skinD);
  c.beginPath(); c.moveTo(0, -215); c.bezierCurveTo(52, -215, 78, -180, 76, -128); c.bezierCurveTo(74, -70, 40, -38, 0, -38);
  c.bezierCurveTo(-40, -38, -74, -70, -76, -128); c.bezierCurveTo(-78, -180, -52, -215, 0, -215); c.closePath();
  c.fillStyle = rad(c, -24, -150, 10, 120, [[0, shade(skin, .1)], [.6, skin], [1, skinD]]); c.fill();
  // front hair
  c.fillStyle = hair; c.beginPath();
  if (o.style === 'short') {
    c.moveTo(-80, -125); c.bezierCurveTo(-92, -205, -40, -240, 10, -236); c.bezierCurveTo(70, -232, 96, -190, 80, -122);
    c.bezierCurveTo(70, -160, 50, -176, 20, -178); c.bezierCurveTo(0, -165, -40, -166, -66, -160); c.closePath();
  } else {
    c.moveTo(-84, -110); c.bezierCurveTo(-96, -210, -30, -240, 12, -236); c.bezierCurveTo(78, -230, 100, -180, 84, -110);
    c.bezierCurveTo(70, -150, 48, -172, 10, -176); c.bezierCurveTo(-20, -150, -54, -150, -74, -140); c.closePath();
  }
  c.fill();
  c.fillStyle = 'rgba(255,255,255,.18)'; c.beginPath(); c.ellipse(-20, -212, 40, 10, -.2, 0, Math.PI * 2); c.fill(); // hair sheen
  // face: brows, smiling eyes, blush, nose, open smile
  c.strokeStyle = shade(hair, .1); c.lineWidth = 7; c.lineCap = 'round';
  for (const s of [-1, 1]) { c.beginPath(); c.moveTo(s * 18, -158); c.quadraticCurveTo(s * 34, -168, s * 50, -160); c.stroke(); }
  c.strokeStyle = '#2a1b14'; c.lineWidth = 7;
  for (const s of [-1, 1]) { c.beginPath(); c.moveTo(s * 18, -130); c.quadraticCurveTo(s * 33, -146, s * 48, -130); c.stroke(); }
  for (const s of [-1, 1]) ell(c, s * 48, -100, 18, 10, 'rgba(240,110,110,.35)');
  c.strokeStyle = skinD; c.lineWidth = 5; c.beginPath(); c.moveTo(-4, -116); c.quadraticCurveTo(8, -100, -4, -94); c.stroke();
  c.beginPath(); c.moveTo(-34, -82); c.quadraticCurveTo(0, -80, 34, -82); c.quadraticCurveTo(26, -48, 0, -46); c.quadraticCurveTo(-26, -48, -34, -82); c.closePath();
  c.fillStyle = '#8c2b2b'; c.fill();
  c.save(); c.clip(); c.fillStyle = '#fff'; c.fillRect(-34, -84, 68, 12); ell(c, 0, -46, 16, 9, '#e0706a'); c.restore();
  // raised waving hand
  if (o.wave) {
    c.lineCap = 'round'; c.strokeStyle = shade(o.top, -.1); c.lineWidth = 70;
    c.beginPath(); c.moveTo(140, 90); c.quadraticCurveTo(205, 40, 215, -40); c.stroke();
    c.strokeStyle = skin; c.lineWidth = 46; c.beginPath(); c.moveTo(214, -40); c.lineTo(222, -110); c.stroke();
    ell(c, 224, -140, 38, 44, skin);
    c.strokeStyle = skin; c.lineWidth = 18;
    for (const [dx, dy] of [[-26, -40], [-8, -56], [12, -56], [30, -44]]) { c.beginPath(); c.moveTo(224 + dx * .5, -150); c.lineTo(224 + dx, -150 + dy); c.stroke(); }
    c.lineWidth = 16; c.beginPath(); c.moveTo(196, -130); c.lineTo(178, -158); c.stroke();
  }
  c.restore();
}
function shade(hex, k) { // k > 0 lightens, k < 0 darkens
  const n = parseInt(hex.slice(1), 16), ch = [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k)));
  return '#' + ch.map(v => v.toString(16).padStart(2, '0')).join('');
}

/** Print finish over every campaign: a soft diagonal gloss band, a top-edge sheen, and the dark aluminium frame. */
function printFinish(c, W, H) {
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.fillStyle = lin(c, W * .35, 0, W * .55, H, [[0, 'rgba(255,255,255,0)'], [.45, 'rgba(255,255,255,.07)'], [.55, 'rgba(255,255,255,.1)'], [1, 'rgba(255,255,255,0)']]);
  c.fillRect(0, 0, W, H);
  c.fillStyle = lin(c, 0, 0, 0, H * .22, [[0, 'rgba(255,255,255,.08)'], [1, 'rgba(255,255,255,0)']]); c.fillRect(0, 0, W, H * .22);
  c.restore();
  c.lineWidth = 14; c.strokeStyle = '#5d6166'; c.strokeRect(0, 0, W, H);
  c.lineWidth = 3; c.strokeStyle = '#a9adb2'; c.strokeRect(9, 9, W - 18, H - 18);
}

// ---------- 0 · TWOBOY 兔寶衣：紅底、斜切深藍色塊、兩位微笑模特、超大白色斜體標題 ----------
function drawTwoboy(c, W, H) {
  c.fillStyle = lin(c, 0, 0, W, H, [[0, '#e3262e'], [1, '#b8141c']]); c.fillRect(0, 0, W, H);
  // halftone dots on the red for print texture
  c.fillStyle = 'rgba(255,255,255,.06)';
  for (let y = 10; y < H; y += 22) for (let x = 900 + (y / 22 % 2) * 11; x < W; x += 22) { c.beginPath(); c.arc(x, y, 3 + (x - 900) / W * 4, 0, 7); c.fill(); }
  // navy diagonal block with a white stripe along its edge
  poly(c, [[0, 0], [860, 0], [640, H], [0, H]], lin(c, 0, 0, 800, H, [[0, '#1d2f6b'], [1, '#101b45']]));
  poly(c, [[860, 0], [898, 0], [678, H], [640, H]], '#ffffff');
  poly(c, [[930, 0], [946, 0], [726, H], [710, H]], 'rgba(255,255,255,.5)');
  // models
  const s = H / 420;
  cutout(c, 820, H, 40, 0, l => {
    l.save(); l.translate(250, H * .62); l.scale(s * 1.02, s * 1.02);
    model(l, { style: 'bob', hair: '#2b1a12', top: '#f3ead8', top2: '#fffaf0', collar: 'knit', skin: '#f4cdb0', tilt: -.05 });
    l.restore();
    l.save(); l.translate(520, H * .6); l.scale(s * 1.1, s * 1.1);
    model(l, { style: 'short', hair: '#14100d', top: '#e3262e', top2: '#ff5a5a', collar: 'hood', wave: true, skin: '#eebd98', skinD: '#cf9470', print: '2B', tilt: .04 });
    l.restore();
  });
  // headline
  const ang = -.05;
  text(c, '年終出清', 960, 56, 720, H * .36, { fat: 10, angle: ang, skew: .18, shadow: ['rgba(80,0,0,.45)', 0, 6, 6] });
  c.save(); c.translate(1000, H * .5); c.rotate(ang); c.transform(1, 0, -.18, 1, 0, 0);
  text(c, '全面', 0, 30, 150, 92, { fat: 6, max: 120 });
  text(c, '5', 150, -14, 130, 150, { fat: 10, max: 260, color: '#ffd400', shadow: ['rgba(80,0,0,.45)', 0, 6, 6] });
  text(c, '折起', 280, 30, 170, 92, { fat: 6, max: 120 });
  c.restore();
  text(c, '穿起來，就像有在努力的樣子。', 990, H * .87, 560, H * .09, { weight: '600', color: '#ffe9e9', skew: .1 });
  // logo + tagline corner
  c.fillStyle = '#ffffff'; rr(c, W - 310, 34, 262, 116, 10); c.fill();
  text(c, 'TWOBOY', W - 300, 42, 242, 64, { color: '#1d2f6b', max: 64 });
  c.fillStyle = '#e3262e'; c.fillRect(W - 290, 112, 222, 4);
  text(c, '兔 寶 衣', W - 300, 118, 242, 28, { weight: '600', color: '#1d2f6b', align: 'center', max: 28 });
  text(c, '12/20–1/5 全台門市・官網同步', W - 420, H - 74, 370, 34, { weight: '600', color: '#fff', align: 'right', max: 34 });
  text(c, '* 部分商品除外，2 件以上才像兩個男孩', W - 420, H - 38, 370, 22, { weight: '400', color: 'rgba(255,255,255,.75)', align: 'right', max: 22 });
}

// ---------- 1 · 爛番薯 Rotten Potatoes：電影《復仇聯盟：末日要遲到了》＋評分 ----------
function drawPotatoes(c, W, H) {
  c.fillStyle = lin(c, 0, 0, 0, H, [[0, '#120a22'], [1, '#040307']]); c.fillRect(0, 0, W, H);
  c.fillStyle = rad(c, 520, H * .55, 10, 700, [[0, 'rgba(255,170,60,.95)'], [.25, 'rgba(240,80,30,.6)'], [.6, 'rgba(120,20,60,.25)'], [1, 'rgba(0,0,0,0)']]); c.fillRect(0, 0, 1300, H);
  // debris streaks and embers
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 70; i++) { const x = rnd() * 1300, y = rnd() * H, r = 1 + rnd() * 4; ell(c, x, y, r, r, `rgba(255,${150 + rnd() * 90 | 0},80,${.3 + rnd() * .6})`); }
  c.strokeStyle = 'rgba(255,200,120,.25)'; c.lineWidth = 3;
  for (let i = 0; i < 16; i++) { const a = rnd() * Math.PI * 2, r0 = 60 + rnd() * 60; c.beginPath(); c.moveTo(520 + Math.cos(a) * r0, H * .55 + Math.sin(a) * r0 * .6); c.lineTo(520 + Math.cos(a) * (r0 + 240), H * .55 + Math.sin(a) * (r0 + 240) * .6); c.stroke(); }
  // ground ridge
  poly(c, [[0, H], [0, H * .86], [300, H * .8], [700, H * .84], [1100, H * .9], [1300, H], [0, H]], '#07050b');
  // three original heroes, backlit silhouettes: caped one, a bulky one, one hurrying with a briefcase and coffee
  cutout(c, 1100, H, 0, 0, l => {
    const sil = '#0b0810';
    l.fillStyle = sil;
    const hero = (x, y, k, extra) => { // simple standing silhouette at feet (x, y), height ~ 300k
      l.save(); l.translate(x, y); l.scale(k, k);
      extra && extra('back');
      l.fillStyle = sil;
      l.beginPath(); l.arc(0, -262, 30, 0, 7); l.fill();
      l.beginPath(); l.moveTo(-58, -222); l.lineTo(58, -222); l.lineTo(44, -110); l.lineTo(34, 0); l.lineTo(8, 0); l.lineTo(0, -95); l.lineTo(-8, 0); l.lineTo(-34, 0); l.lineTo(-44, -110); l.closePath(); l.fill();
      extra && extra('front');
      l.restore();
    };
    const k = H * .7 / 300;
    hero(240, H * .92, k, p => { if (p === 'back') poly(l, [[-50, -225], [50, -225], [96, -8], [-104, -2]], '#2a0a12');
      else { l.lineWidth = 24; l.strokeStyle = sil; l.lineCap = 'round'; l.beginPath(); l.moveTo(-50, -212); l.lineTo(-84, -290); l.stroke(); ell(l, -88, -300, 20, 20, sil); } });
    hero(450, H * .95, k * 1.12, p => { if (p === 'front') { ell(l, 0, -196, 96, 44, sil); for (const sx of [-1, 1]) { rr(l, sx * 92 - 20, -206, 40, 150, 20); l.fill(); } } });
    hero(660, H * .92, k * .95, p => { if (p === 'front') { l.fillStyle = sil; rr(l, 52, -100, 74, 54, 6); l.fill(); l.fillRect(78, -114, 22, 16);
      l.lineWidth = 18; l.strokeStyle = sil; l.lineCap = 'round'; l.beginPath(); l.moveTo(48, -210); l.lineTo(70, -110); l.stroke();
      l.beginPath(); l.moveTo(-50, -210); l.lineTo(-74, -262); l.stroke(); rr(l, -94, -306, 34, 46, 6); l.fill(); } });
  }, { rim: 'rgba(255,170,80,.95)', rimDx: 6, rimDy: 4, shadow: 'rgba(0,0,0,0)', blur: 0, sx: 0, sy: 0 });
  // title block
  const chrome = [[0, '#fff6dc'], [.45, '#f2c36b'], [.55, '#b8762c'], [1, '#ffe2a0']];
  text(c, '復仇聯盟', 960, H * .05, 420, H * .26, { fat: 6, gradient: chrome, outline: '#2a1206', outlineW: 6, shadow: ['rgba(255,120,40,.6)', 24, 0, 0] });
  text(c, '末日要遲到了', 900, H * .3, 560, H * .3, { fat: 8, gradient: chrome, outline: '#2a1206', outlineW: 6, shadow: ['rgba(255,120,40,.6)', 24, 0, 0] });
  text(c, 'THE REVENGERS: DOOMS-DAY-OFF', 905, H * .63, 550, H * .08, { weight: '700', color: '#e9d8b8', max: 36 });
  text(c, '12.25 全台戲院 請好假上映', 905, H * .74, 550, H * .12, { weight: '900', color: '#ffffff', max: 48, fat: 2 });
  text(c, '「看完直接想請特休。」——某不具名影評', 905, H * .88, 550, H * .07, { weight: '400', color: 'rgba(255,255,255,.7)', max: 26 });
  // score card
  const x0 = 1500, cw = W - x0 - 36;
  c.fillStyle = 'rgba(255,255,255,.95)'; rr(c, x0, 30, cw, H - 60, 18); c.fill();
  c.fillStyle = '#c8331e'; rr(c, x0, 30, cw, 74, 18); c.fill(); c.fillRect(x0, 80, cw, 24);
  potato(c, x0 + 46, 67, .42, true);
  text(c, '爛番薯 Rotten Potatoes', x0 + 84, 42, cw - 100, 50, { weight: '900', max: 40 });
  const colW = (cw - 40) / 2;
  potato(c, x0 + 30 + colW * .5, 160, .9, false); // 38% < 60% → rotten: no sprout
  text(c, '38%', x0 + 20, 196, colW, 86, { color: '#c8331e', align: 'center', max: 100, fat: 4 });
  text(c, '爛番薯指數', x0 + 20, 282, colW, 30, { weight: '600', color: '#333', align: 'center', max: 28 });
  popcorn(c, x0 + 20 + colW * 1.5, 160, .9);
  text(c, '85%', x0 + 20 + colW, 196, colW, 86, { color: '#d88a10', align: 'center', max: 100, fat: 4 });
  text(c, '觀眾爆米花', x0 + 20 + colW, 282, colW, 30, { weight: '600', color: '#333', align: 'center', max: 28 });
  c.fillStyle = '#ddd'; c.fillRect(x0 + 20 + colW, 130, 2, 180);
}
function potato(c, x, y, k, fresh) { // lumpy brown oval with eyes and (when fresh) a two-leaf sprout
  c.save(); c.translate(x, y); c.scale(k, k);
  c.beginPath(); c.moveTo(-44, -6); c.bezierCurveTo(-46, -34, -10, -40, 10, -34); c.bezierCurveTo(40, -30, 52, -8, 46, 12);
  c.bezierCurveTo(40, 36, 6, 38, -16, 34); c.bezierCurveTo(-40, 30, -42, 14, -44, -6); c.closePath();
  c.fillStyle = rad(c, -12, -16, 4, 56, [[0, '#e0b27a'], [.7, '#b7803f'], [1, '#875424']]); c.fill();
  c.lineWidth = 3; c.strokeStyle = '#5c3614'; c.stroke();
  for (const [ex, ey] of [[-20, 4], [12, -14], [22, 16], [-4, 22]]) ell(c, ex, ey, 3.5, 2.5, '#6d4218');
  if (fresh) { ell(c, -10, -44, 14, 7, '#3fae3a', -.6); ell(c, 10, -46, 14, 7, '#56c64a', .6); c.strokeStyle = '#2e7f2a'; c.lineWidth = 3; c.beginPath(); c.moveTo(0, -36); c.lineTo(0, -48); c.stroke(); }
  c.restore();
}
function popcorn(c, x, y, k) { // striped bucket with popped kernels
  c.save(); c.translate(x, y); c.scale(k, k);
  for (const [px, py, r] of [[-26, -28, 16], [-6, -36, 18], [16, -32, 17], [30, -22, 13], [-34, -16, 12], [4, -22, 15]]) { ell(c, px, py, r, r * .9, '#fff3cf'); c.strokeStyle = '#e7c66d'; c.lineWidth = 2; c.stroke(); }
  c.beginPath(); c.moveTo(-40, -18); c.lineTo(40, -18); c.lineTo(30, 40); c.lineTo(-30, 40); c.closePath(); c.save(); c.clip();
  for (let i = -5; i < 6; i++) { c.fillStyle = i % 2 ? '#fff' : '#e2a21b'; c.fillRect(i * 12, -20, 12, 62); }
  c.restore(); c.lineWidth = 3; c.strokeStyle = '#9b6a07'; c.stroke();
  c.restore();
}

// ---------- 2 · Oops Eats 歐噗外送：黑底綠斜帶、首單外送費 $0、漢堡＋珍奶 ----------
function drawOops(c, W, H) {
  const G = '#1fd37a';
  c.fillStyle = lin(c, 0, 0, 0, H, [[0, '#161616'], [1, '#050505']]); c.fillRect(0, 0, W, H);
  poly(c, [[1300, 0], [W, 0], [W, H], [1120, H]], G);
  poly(c, [[1230, 0], [1270, 0], [1090, H], [1050, H]], 'rgba(31,211,122,.55)');
  // logo: scooter bubble + lowercase wordmark (single weight)
  c.fillStyle = G; c.beginPath(); c.arc(92, 82, 46, 0, 7); c.fill();
  scooter(c, 92, 86, .62, '#0b0b0b');
  text(c, 'oops eats', 152, 40, 300, 62, { weight: '700', color: '#fff', max: 60 });
  text(c, '歐噗外送', 156, 104, 220, 34, { weight: '600', color: G, max: 32 });
  // headline
  text(c, '首單外送費', 64, H * .4, 520, H * .22, { fat: 6, skew: .12 });
  text(c, '$0', 580, H * .3, 420, H * .5, { fat: 10, color: G, skew: .12, max: 260, shadow: ['rgba(31,211,122,.35)', 30, 0, 0] });
  text(c, '餓到下一站之前，就送到你家。', 66, H * .73, 640, H * .1, { weight: '600', color: '#d6d6d6' });
  c.fillStyle = '#fff'; rr(c, 66, H * .86, 330, H * .1, H * .05); c.fill();
  text(c, '輸入代碼  OOPS0', 66, H * .86, 330, H * .1, { weight: '900', color: '#0b0b0b', align: 'center', max: 30 });
  text(c, '限新用戶・最低消費 $199・沒送到不是我們的錯（大概）', 420, H * .875, 600, H * .07, { weight: '400', color: 'rgba(255,255,255,.55)', max: 22 });
  // food
  cutout(c, 900, H, 1080, 0, l => { burger(l, 330, H * .56, H / 350); bubbleTea(l, 700, H * .55, H / 360); }, { rim: 'rgba(255,255,255,.55)', shadow: 'rgba(0,0,0,.45)', blur: 34, sx: -10, sy: 14 });
  // promo burst
  c.save(); c.translate(1850, 72); c.rotate(.18);
  c.fillStyle = '#0b0b0b'; c.beginPath(); for (let i = 0; i < 24; i++) { const r = i % 2 ? 56 : 68, a = i / 24 * Math.PI * 2; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); } c.closePath(); c.fill();
  text(c, '免運', -46, -38, 92, 40, { color: G, align: 'center', max: 40 });
  text(c, '首單', -46, 4, 92, 30, { weight: '700', color: '#fff', align: 'center', max: 28 });
  c.restore();
}
function scooter(c, x, y, k, ink) {
  c.save(); c.translate(x, y); c.scale(k, k); c.fillStyle = ink; c.strokeStyle = ink; c.lineWidth = 7; c.lineCap = 'round';
  c.beginPath(); c.arc(-28, 22, 13, 0, 7); c.stroke(); c.beginPath(); c.arc(30, 22, 13, 0, 7); c.stroke();
  c.beginPath(); c.moveTo(-28, 22); c.lineTo(-6, 6); c.lineTo(22, 6); c.lineTo(30, 22); c.stroke();
  c.beginPath(); c.moveTo(22, 6); c.lineTo(14, -24); c.lineTo(26, -24); c.stroke();
  rr(c, -40, -22, 34, 26, 4); c.fill();
  c.restore();
}
function burger(c, x, y, k) {
  c.save(); c.translate(x, y); c.scale(k, k);
  const bun = lin(c, 0, -170, 0, -40, [[0, '#f4b25a'], [.6, '#d98a2b'], [1, '#b8681c']]);
  // bottom bun
  c.beginPath(); c.moveTo(-200, 60); c.quadraticCurveTo(0, 150, 200, 60); c.lineTo(200, 40); c.lineTo(-200, 40); c.closePath(); c.fillStyle = '#d68a35'; c.fill();
  // patty
  rr(c, -215, -10, 430, 62, 30); c.fillStyle = lin(c, 0, -10, 0, 52, [[0, '#6b3a1e'], [.5, '#4a2410'], [1, '#2e160a']]); c.fill();
  c.fillStyle = 'rgba(255,200,150,.15)'; for (let i = 0; i < 26; i++) c.fillRect(-200 + i * 16, 0 + (i % 3) * 12, 6, 3);
  // cheese drip
  c.beginPath(); c.moveTo(-210, -16); c.lineTo(210, -16); c.lineTo(200, 8); c.lineTo(120, 8); c.lineTo(100, 50); c.lineTo(80, 8); c.lineTo(-40, 8); c.lineTo(-60, 40); c.lineTo(-80, 8); c.lineTo(-210, 8); c.closePath();
  c.fillStyle = '#ffc21e'; c.fill();
  // tomato + lettuce
  rr(c, -190, -40, 380, 28, 14); c.fillStyle = '#e2392e'; c.fill();
  c.beginPath(); c.moveTo(-225, -36); for (let i = 0; i <= 18; i++) c.lineTo(-225 + i * 25, -36 + (i % 2 ? 22 : 0)); c.lineTo(225, -52); c.lineTo(-225, -52); c.closePath(); c.fillStyle = '#58c23a'; c.fill();
  // top bun with sesame
  c.beginPath(); c.moveTo(-215, -46); c.bezierCurveTo(-215, -200, 215, -200, 215, -46); c.closePath(); c.fillStyle = bun; c.fill();
  ell(c, -70, -140, 70, 22, 'rgba(255,255,255,.28)', -.2);
  for (const [sx, sy] of [[-120, -100], [-60, -130], [0, -150], [60, -128], [120, -100], [-20, -98], [90, -80], [-150, -70], [30, -110]]) ell(c, sx, sy, 9, 5, '#fff7df', sx / 300);
  c.restore();
}
function bubbleTea(c, x, y, k) {
  c.save(); c.translate(x, y); c.scale(k, k);
  // straw
  c.fillStyle = '#ff6f61'; c.save(); c.translate(30, -170); c.rotate(.18); c.fillRect(-11, -90, 22, 230); c.restore();
  // cup
  c.beginPath(); c.moveTo(-95, -130); c.lineTo(95, -130); c.lineTo(76, 140); c.lineTo(-76, 140); c.closePath();
  c.save(); c.clip();
  c.fillStyle = lin(c, -95, 0, 95, 0, [[0, '#b98352'], [.4, '#e2b98a'], [1, '#a5713f']]); c.fillRect(-100, -110, 200, 260);
  for (let i = 0; i < 26; i++) { const px = -66 + (i % 7) * 22 + (i % 2) * 6, py = 120 - Math.floor(i / 7) * 20; ell(c, px, py, 11, 11, rad(c, px - 3, py - 3, 1, 12, [[0, '#6a4a3a'], [1, '#1a0f0a']])); }
  c.fillStyle = 'rgba(255,255,255,.22)'; c.fillRect(-70, -110, 18, 240);
  c.restore();
  c.lineWidth = 4; c.strokeStyle = 'rgba(255,255,255,.6)'; c.stroke();
  // sealed lid
  rr(c, -102, -146, 204, 22, 8); c.fillStyle = '#f3f3f3'; c.fill();
  rr(c, -60, -40, 120, 60, 10); c.fillStyle = '#1fd37a'; c.fill();
  text(c, '珍奶', -60, -40, 120, 60, { color: '#0b0b0b', align: 'center', max: 40 });
  c.restore();
}

// ---------- 3 · 九天堂 Ninjendo：白底紅斜塊、原創掌機、小籠包勇者 ----------
function drawNinjendo(c, W, H) {
  const R = '#e4002b';
  c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, H);
  c.fillStyle = 'rgba(228,0,43,.06)'; for (let x = -H; x < W; x += 44) { c.beginPath(); c.moveTo(x, H); c.lineTo(x + H, 0); c.lineTo(x + H + 16, 0); c.lineTo(x + 16, H); c.fill(); }
  poly(c, [[0, 0], [980, 0], [800, H], [0, H]], lin(c, 0, 0, 900, H, [[0, '#f2163b'], [1, '#c4001f']]));
  poly(c, [[1000, 0], [1016, 0], [836, H], [820, H]], R);
  // console (original design: cream slab, round pad, four round buttons, centre screen showing the game)
  cutout(c, 980, H, 0, 0, l => {
    l.save(); l.translate(430, H * .53); l.rotate(-.1); const k = H / 380; l.scale(k, k);
    rr(l, -330, -130, 660, 260, 120); l.fillStyle = lin(l, 0, -130, 0, 130, [[0, '#fbf6ea'], [1, '#d9d1bf']]); l.fill();
    l.lineWidth = 6; l.strokeStyle = '#bdb39d'; l.stroke();
    rr(l, -190, -100, 380, 200, 16); l.fillStyle = '#26262b'; l.fill();
    rr(l, -176, -88, 352, 176, 8); l.fillStyle = lin(l, 0, -88, 0, 88, [[0, '#7fd3ff'], [.7, '#bff0ff'], [.7, '#69c25a'], [1, '#3f9a36']]); l.fill();
    l.save(); rr(l, -176, -88, 352, 176, 8); l.clip();
    ell(l, 120, -54, 30, 14, '#fff'); ell(l, 96, -50, 20, 11, '#fff');
    for (const bx of [-130, -40]) { l.fillStyle = '#d9822b'; l.fillRect(bx, -10, 40, 40); l.strokeStyle = '#8a4a12'; l.lineWidth = 3; l.strokeRect(bx, -10, 40, 40); }
    dumpling(l, 40, 20, .55); l.restore();
    // round pad + buttons
    ell(l, -262, -10, 46, 46, '#3a3a40'); ell(l, -262, -10, 30, 30, '#55555d');
    for (const [dx, dy, col] of [[0, -32, '#ff7a3d'], [32, 0, '#ffc232'], [0, 32, '#ff7a3d'], [-32, 0, '#ffc232']]) ell(l, 262 + dx, -10 + dy, 17, 17, col);
    for (const sx of [-1, 1]) { rr(l, sx * 240 - 24, 70, 48, 14, 7); l.fillStyle = '#b8ae97'; l.fill(); }
    l.restore();
    // jumping dumpling hero + cat sidekick bursting out of the frame
    dumpling(l, 760, H * .42, H / 300);
    l.save(); l.translate(130, H * .34); l.scale(H / 500, H / 500); cat(l); l.restore();
  }, { rim: 'rgba(255,255,255,.8)' });
  // headline
  text(c, '通勤 40 分鐘', 1040, H * .06, 620, H * .3, { color: R, fat: 8, angle: -.04, skew: .12, max: 200 });
  text(c, '剛好破一關', 1040, H * .34, 680, H * .32, { color: '#1a1a1a', fat: 8, angle: -.04, skew: .12, max: 220 });
  text(c, '新作《小籠包大冒險》12.24 發售・PLAY-GO 掌機同捆組', 1048, H * .72, 760, H * .09, { weight: '700', color: '#333', max: 36 });
  text(c, '下一站，記得先存檔。', 1048, H * .84, 500, H * .09, { weight: '600', color: R, max: 34 });
  // logo: plain red block, own lettering
  c.fillStyle = R; c.fillRect(W - 300, 36, 252, 108);
  text(c, '九天堂', W - 300, 40, 252, 66, { color: '#fff', align: 'center', max: 64 });
  text(c, 'NINJENDO', W - 300, 106, 252, 30, { weight: '700', color: '#ffe0e6', align: 'center', max: 28 });
  c.fillStyle = '#2a9a3c'; rr(c, W - 160, H - 66, 112, 36, 6); c.fill();
  text(c, '普遍級', W - 160, H - 66, 112, 36, { weight: '700', color: '#fff', align: 'center', max: 26 });
}
function dumpling(c, x, y, k) { // 小籠包勇者: pleated bun with a red headband and a determined smile
  c.save(); c.translate(x, y); c.scale(k, k);
  c.beginPath(); c.moveTo(-110, 40); c.bezierCurveTo(-120, -40, -60, -90, 0, -110); c.bezierCurveTo(60, -90, 120, -40, 110, 40);
  c.bezierCurveTo(90, 80, -90, 80, -110, 40); c.closePath();
  c.fillStyle = rad(c, -30, -40, 10, 140, [[0, '#ffffff'], [.7, '#f4eddc'], [1, '#d8ccb0']]); c.fill();
  c.strokeStyle = '#cdbf9f'; c.lineWidth = 5;
  for (const a of [-.9, -.45, 0, .45, .9]) { c.beginPath(); c.moveTo(0, -108); c.quadraticCurveTo(a * 60, -60, a * 90, -20); c.stroke(); }
  c.fillStyle = '#e4002b'; c.beginPath(); c.moveTo(-108, -8); c.quadraticCurveTo(0, -36, 108, -8); c.lineTo(110, 12); c.quadraticCurveTo(0, -14, -110, 12); c.closePath(); c.fill();
  c.beginPath(); c.moveTo(100, 0); c.lineTo(160, -30); c.lineTo(150, 4); c.lineTo(170, 20); c.closePath(); c.fill();
  ell(c, -32, 20, 10, 14, '#1a1a1a'); ell(c, 32, 20, 10, 14, '#1a1a1a'); ell(c, -29, 15, 4, 5, '#fff'); ell(c, 35, 15, 4, 5, '#fff');
  c.beginPath(); c.moveTo(-18, 44); c.quadraticCurveTo(0, 60, 18, 44); c.lineWidth = 6; c.strokeStyle = '#1a1a1a'; c.stroke();
  ell(c, -62, 42, 14, 8, 'rgba(255,120,120,.5)'); ell(c, 62, 42, 14, 8, 'rgba(255,120,120,.5)');
  c.fillStyle = '#d8ccb0'; ell(c, -70, 86, 26, 14, '#e9dfc8'); ell(c, 70, 86, 26, 14, '#e9dfc8');
  c.restore();
}
function cat(c) { // round orange cat face giving a thumbs-up paw
  ell(c, 0, 0, 120, 100, rad(c, -30, -30, 10, 150, [[0, '#ffb35c'], [1, '#e07818']]));
  for (const s of [-1, 1]) poly(c, [[s * 100, -40], [s * 110, -140], [s * 40, -90]], '#e07818');
  for (const s of [-1, 1]) poly(c, [[s * 92, -56], [s * 98, -116], [s * 56, -86]], '#ffd2c2');
  c.strokeStyle = '#c45e0c'; c.lineWidth = 10; for (const y of [-70, -50]) { c.beginPath(); c.moveTo(-14, y); c.lineTo(14, y); c.stroke(); }
  for (const s of [-1, 1]) { ell(c, s * 42, -6, 13, 18, '#1a1a1a'); ell(c, s * 42 + 4, -12, 5, 6, '#fff'); }
  ell(c, 0, 22, 10, 7, '#ff7a8a');
  c.strokeStyle = '#1a1a1a'; c.lineWidth = 5; c.beginPath(); c.moveTo(-18, 38); c.quadraticCurveTo(-9, 48, 0, 34); c.quadraticCurveTo(9, 48, 18, 38); c.stroke();
  c.lineWidth = 3; for (const s of [-1, 1]) for (const dy of [16, 30]) { c.beginPath(); c.moveTo(s * 60, dy); c.lineTo(s * 120, dy + (dy - 23) * 1.2); c.stroke(); }
}
