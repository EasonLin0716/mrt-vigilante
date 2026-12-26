// 一節紅線車廂（座標見 docs/ARCHITECTURE.md：+z 往淡水、x ∈ [-1.45,1.45]、門中心 z = ±2.5、±7.5）。
// export createCar(B, scene) → { colliders, seats, doorIds, setLed(text, side, en), setPlatform(side|null, station), setLight('g'|'y'|'o'|'r'), setDoors('L'|'R'|null, t 0..1),
//   setDoor(id, t), setScenery('tunnel'|'city'|'river'), setSpeed(m/s), setTally({caught,wrongSlaps,wrongCalls}), update(dt),
//   setMode('vigilante'|'prank') }
// setMode('prank')（《捷運搗蛋鬼》）：重畫同一批貼圖，不多任何 mesh——起點旁那張海報換成「車廂內禁止飲食」的規則提示、其餘海報的頁尾換成該模式的提醒，
//   觀察板改成四欄正字（撞人、卡門、吃雞、失誤；此時 setTally 收 { bumps, blocks, eats, fails }）。

// Interior modelled on the Taipei Metro high-capacity cars (C371/C381): turquoise longitudinal benches on a stainless base,
// navy priority seats (博愛座) in the end bays, glass windbreaks with yellow stanchions at every door-side bench end,
// overhead rails with hanging straps, cream walls with an ad cove above the windows (parody print campaigns, see ads.js), a central light strip flanked by
// light-blue vents, yellow 下車等候區 floor markings beside each door, and an open gangway onto a low-detail next car.
import { STATIONS } from '../core/stations.js';
import { CONFIG } from '../core/config.js';
import { BENCH_RUNS, BENCH_DEPTH, POLE_IN as BENCH_POLE_IN } from '../core/layout.js';
import { drawAdAtlas, adRowUV } from './ads.js';

export const CAR = { halfW: 1.45, halfL: 11, height: 2.2, doorZ: [-7.5, -2.5, 2.5, 7.5], doorW: 1.3, doorH: 1.86 };
const { halfW: W, halfL: L, height: H, doorZ: DOORS, doorW: DW, doorH: DH } = CAR;
const WIN_LO = .95, WIN_HI = 1.7, COVE_Y = 1.8, COVE_IN = .3, GANG_W = 1.3, GANG_H = 1.72;
// Long benches between the doors (and at both ends), 0.45 m deep against each wall. End bays are priority seats.
// Bench runs, depth and stanchion inset come from src/core/layout.js, which also routes passengers around them.
const SEAT_RUNS = BENCH_RUNS;
// Split a bench run into [z0, z1, isPriority] parts: only seats with |z| > CONFIG.priorityZ (the outer seat of each end bay) are navy.
const benchParts = (z0, z1) => {
  const cut = Math.sign(z0) * CONFIG.priorityZ;
  if (Math.abs(z0) <= 8) return [[z0, z1, false]];
  return z0 < 0 ? [[z0, cut, true], [cut, z1, false]] : [[z0, cut, false], [cut, z1, true]];
};
const SEAT_DEPTH = BENCH_DEPTH, SEAT_Y = .45;
const POLE_IN = BENCH_POLE_IN;  // stanchions stand just in front of the bench edge (|x| = W - POLE_IN)
const RAIL_X = .86, RAIL_Y = 1.96, STRAP_PITCH = .32;
const POSTERS = [ // side, z of poster centre, kind
  ['L', -5, 'backpack'], ['R', -5, 'drama'], ['L', 5, 'door'], ['R', 5, 'gum'],
  ['R', -9.45, 'yield'], // 後端優先席上方、玩家起點右手邊
];

const hex = (B, h) => B.Color3.FromHexString(h);

export function createCar(B, scene) {
  scene.clearColor = new B.Color4(.05, .04, .05, 1);
  const hemi = new B.HemisphericLight('car light', new B.Vector3(0, 1, 0), scene);
  hemi.intensity = .9; hemi.diffuse = hex(B, '#fffaf0'); hemi.groundColor = hex(B, '#6a6866'); hemi.specular.set(0, 0, 0);
  const fill = new B.DirectionalLight('car fill', new B.Vector3(.3, -1, .4), scene);
  fill.intensity = .3; fill.specular = hex(B, '#ffffff');

  const mats = {};
  const mat = (name, color, { emissive = 0, unlit = false, alpha = 1, spec = 0 } = {}) => {
    if (mats[name]) return mats[name];
    const m = new B.StandardMaterial('car ' + name, scene);
    m.diffuseColor = hex(B, color); m.specularColor.set(spec, spec, spec); m.specularPower = 48;
    if (unlit) { m.disableLighting = true; m.emissiveColor = hex(B, color); }
    else if (emissive) m.emissiveColor = hex(B, color).scale(emissive);
    if (alpha < 1) { m.alpha = alpha; m.backFaceCulling = false; }
    return (mats[name] = m);
  };
  const statics = new Map(); // material → meshes, merged at the end to keep draw calls low
  const keepStatic = (matName, m) => { m.material = mats[matName]; if (!statics.has(matName)) statics.set(matName, []); statics.get(matName).push(m); return m; };
  const box = (matName, x0, x1, y0, y1, z0, z1, keep = false) => {
    const m = B.MeshBuilder.CreateBox('car part', { width: x1 - x0, height: y1 - y0, depth: z1 - z0 }, scene);
    m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    m.material = mats[matName];
    if (!keep) keepStatic(matName, m);
    return m;
  };
  const rod = (matName, d, x0, y0, z0, x1, y1, z1) => { // cylinder between two points (axis-aligned use only)
    const len = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
    const c = B.MeshBuilder.CreateCylinder('car rod', { diameter: d, height: len, tessellation: 8 }, scene);
    c.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    if (Math.abs(z1 - z0) > 1e-6) c.rotation.x = Math.PI / 2; else if (Math.abs(x1 - x0) > 1e-6) c.rotation.z = Math.PI / 2;
    return keepStatic(matName, c);
  };
  // Plane on a wall facing into the car, with its texture reading left-to-right for someone facing that wall.
  const facing = { L: -Math.PI / 2, R: Math.PI / 2, F: 0, Bk: Math.PI };
  const panel = (name, w, h, x, y, z, face, material) => {
    const p = B.MeshBuilder.CreatePlane(name, { width: w, height: h }, scene);
    p.position.set(x, y, z); p.rotation.y = facing[face]; p.material = material; p.isPickable = false;
    return p;
  };
  const texMat = (name, tex, emissive = .5) => {
    const m = new B.StandardMaterial('car ' + name, scene);
    m.diffuseTexture = tex; m.emissiveColor.set(emissive, emissive, emissive); m.specularColor.set(0, 0, 0);
    m.zOffset = -1; // every texMat is a decal laid a few mm off a surface (ads, floor marks, signs): win the depth test
    return (mats[name] = m);
  };

  mat('wall', '#efe9d8', { emissive: .3 }); mat('pillar', '#e6e0cf', { emissive: .3 }); mat('floor', '#b7babb', { spec: .35 }); mat('ceiling', '#f3efe2', { emissive: .6 });
  mat('seat', '#62c3d3', { spec: .25 }); mat('seatBack', '#74cfdd', { spec: .25, emissive: .12 }); mat('priority', '#22407e', { spec: .25 }); mat('priorityBack', '#25448a', { spec: .25, emissive: .1 });
  mat('seam', '#3d8d9c'); mat('seamP', '#14244f'); mat('steel', '#cdd2d7', { spec: .6, emissive: .2 }); mat('poleY', '#f7c41f', { spec: .4, emissive: .35 });
  mat('door', '#c9ced3', { spec: .5, emissive: .25 }); mat('lamp', '#fffdf3', { unlit: true }); mat('vent', '#b9dcee', { emissive: .5 });
  mat('rubber', '#3a3b3e'); mat('header', '#24262a'); mat('gangway', '#6d6c6a'); mat('winRim', '#55585c');
  mat('frame', '#8d9196'); mat('glass', '#cfe6ee', { alpha: .22 }); mat('strap', '#f4f4f0'); mat('nextWin', '#20262c');

  // Floor and ceiling: flat centre with a continuous light strip flanked by light-blue vents.
  box('floor', -W - .04, W + .04, -.05, 0, -L - .05, L + .05); // ends inside the wall, where the platform floor (|x| ≥ W + .04, 2 mm lower) begins
  box('ceiling', -W - .05, W + .05, H, H + .05, -L - .05, L + .05);
  box('lamp', -.17, .17, H - .045, H, -L + .25, L - .25);
  for (const s of [-1, 1]) { box('ceiling', s < 0 ? -.2 : .17, s < 0 ? -.17 : .2, H - .06, H, -L + .2, L - .2); box('vent', s < 0 ? -.38 : .28, s < 0 ? -.28 : .38, H - .012, H, -L + .3, L - .3); }

  // Side walls: wainscot, a window band with slim pillars and dark rims, a strip above, then an ad cove up to the ceiling.
  const doorGaps = DOORS.map(z => [z - DW / 2, z + DW / 2]);
  const solid = [[-L, doorGaps[0][0]], [doorGaps[0][1], doorGaps[1][0]], [doorGaps[1][1], doorGaps[2][0]], [doorGaps[2][1], doorGaps[3][0]], [doorGaps[3][1], L]];
  const coveLen = Math.hypot(COVE_IN, H - COVE_Y), coveTilt = Math.asin(COVE_IN / coveLen);
  // One printed ad panel per bay, all the same physical size (fits the shorter end bays) so the artwork never stretches.
  // All 4 campaigns live in one atlas texture → one material → merged into one mesh (no extra draw calls).
  const AD_W = 2.6, AD_H = coveLen * .88, AD_BAYS = { [-1]: [1, 0, 2, 3, 1], [1]: [2, 3, 0, 1, 3] }; // campaign per bay, from -z; facing bays differ
  const adMat = texMat('ads', drawAdAtlas(B, scene, AD_W / AD_H), .62);
  adMat.specularColor.set(.22, .22, .22); adMat.specularPower = 40; // a hint of print gloss under the fill light
  for (const s of [-1, 1]) {
    let bay = 0;
    const xo = s * (W + .04), xi = s * W, x0 = Math.min(xo, xi), x1 = Math.max(xo, xi);
    for (const [z0, z1] of solid) {
      box('wall', x0, x1, 0, WIN_LO, z0, z1);
      box('wall', x0, x1, WIN_HI, COVE_Y + .02, z0, z1);
      // window panes ~1.25 m wide, separated by slim cream pillars and outlined by a dark rubber rim
      const n = Math.max(1, Math.round((z1 - z0) / 1.25));
      for (let i = 1; i < n; i++) { const z = z0 + (z1 - z0) * i / n; box('pillar', x0, x1, WIN_LO, WIN_HI, z - .05, z + .05); }
      box('wall', x0, x1, WIN_LO, WIN_HI, z0, z0 + .2); box('wall', x0, x1, WIN_LO, WIN_HI, z1 - .2, z1); // solid panels beside doors and car ends
      const rx0 = s < 0 ? xi : xi - .012, rx1 = s < 0 ? xi + .012 : xi;
      box('winRim', rx0, rx1, WIN_LO, WIN_LO + .025, z0, z1); box('winRim', rx0, rx1, WIN_HI - .025, WIN_HI, z0, z1);
      // ad cove: tilted cream panel from the top of the wall to the ceiling, carrying one printed ad panel
      const cove = B.MeshBuilder.CreateBox('car cove', { width: .02, height: coveLen, depth: z1 - z0 }, scene);
      cove.position.set(s * (W - COVE_IN / 2), (COVE_Y + H) / 2, (z0 + z1) / 2); cove.rotation.z = s * coveTilt; keepStatic('wall', cove);
      const ad = B.MeshBuilder.CreatePlane('car ads', { width: AD_W, height: AD_H }, scene);
      const [v0, v1] = adRowUV(AD_BAYS[s][bay++]), uv = ad.getVerticesData(B.VertexBuffer.UVKind);
      for (let i = 1; i < uv.length; i += 2) uv[i] = v0 + uv[i] * (v1 - v0);
      ad.setVerticesData(B.VertexBuffer.UVKind, uv);
      ad.position.set(s * (W - COVE_IN / 2 - .016), (COVE_Y + H) / 2 - .012, (z0 + z1) / 2);
      ad.rotation.set(-coveTilt, facing[s < 0 ? 'L' : 'R'], 0); keepStatic('ads', ad);
    }
    // Above each door: dark header that carries the LED marquee and the crowding bar; dark rubber door edges.
    for (const z of DOORS) {
      box('header', x0, x1, DH, H, z - DW / 2, z + DW / 2);
      // 4 mm into the gap so the edge's face doesn't share the wall's end plane (it z-fought into a dotted line)
      box('rubber', x0 - .01, x1 + .01, 0, DH, z - DW / 2 - .03, z - DW / 2 + .004);
      box('rubber', x0 - .01, x1 + .01, 0, DH, z + DW / 2 - .004, z + DW / 2 + .03);
      box('rubber', s < 0 ? -W : W - .12, s < 0 ? -W + .12 : W, 0, .004, z - DW / 2, z + DW / 2); // threshold plate
    }
  }

  // End walls with wide open gangways; beyond each one a low-detail copy of the next car recedes into the distance.
  for (const e of [-1, 1]) {
    const zi = e * L, zo = e * (L + .06), z0 = Math.min(zi, zo), z1 = Math.max(zi, zo);
    box('wall', -W, -GANG_W / 2, 0, H, z0, z1); box('wall', GANG_W / 2, W, 0, H, z0, z1);
    box('wall', -GANG_W / 2, GANG_W / 2, GANG_H, H, z0, z1);
    for (const sx of [-1, 1]) box('steel', sx < 0 ? -GANG_W / 2 - .04 : GANG_W / 2, sx < 0 ? -GANG_W / 2 : GANG_W / 2 + .04, 0, GANG_H, e > 0 ? zi - .02 : zi, e > 0 ? zi + .08 : zi + .02);
    const g0 = e > 0 ? L + .06 : -L - 1.0, g1 = e > 0 ? L + 1.0 : -L - .06; // bellows
    box('gangway', -GANG_W / 2 - .05, -GANG_W / 2, 0, GANG_H, g0, g1); box('gangway', GANG_W / 2, GANG_W / 2 + .05, 0, GANG_H, g0, g1);
    box('gangway', -GANG_W / 2, GANG_W / 2, GANG_H, GANG_H + .05, g0, g1); box('floor', -GANG_W / 2, GANG_W / 2, -.05, 0, g0, g1);
    nextCar(e * (2 * L + 1));
  }
  function nextCar(zc) { // a full-length but very simple car centred on zc, made from the shared materials (no extra draw calls)
    const a = zc - L, b = zc + L, far = zc > 0 ? b : a;
    box('floor', -W, W, -.05, 0, a, b); box('ceiling', -W, W, H, H + .05, a, b);
    box('lamp', -.17, .17, H - .045, H, a + .25, b - .25);
    for (const s of [-1, 1]) {
      const xo = s * (W + .04), x0 = Math.min(xo, s * W), x1 = Math.max(xo, s * W);
      box('wall', x0, x1, 0, WIN_LO, a, b); box('wall', x0, x1, WIN_HI, H, a, b);
      box('nextWin', s < 0 ? -W - .06 : W + .02, s < 0 ? -W - .02 : W + .06, WIN_LO, WIN_HI, a, b);
      box('vent', s < 0 ? -.38 : .28, s < 0 ? -.28 : .38, H - .012, H, a + .3, b - .3);
      rod('steel', .03, s * RAIL_X, RAIL_Y, a + .3, s * RAIL_X, RAIL_Y, b - .3);
      for (const [r0, r1] of SEAT_RUNS) {
        const za = zc + r0, zb = zc + r1;
        const xs0 = s < 0 ? -W : W - SEAT_DEPTH, xs1 = s < 0 ? -W + SEAT_DEPTH : W;
        for (const [p0, p1, pri] of benchParts(r0, r1)) {
          box(pri ? 'priority' : 'seat', xs0, xs1, SEAT_Y - .07, SEAT_Y, zc + p0, zc + p1);
          box(pri ? 'priorityBack' : 'seatBack', s < 0 ? -W : W - .09, s < 0 ? -W + .09 : W, SEAT_Y, .9, zc + p0, zc + p1);
        }
        box('steel', xs0 + .05, xs1 - .05, .06, SEAT_Y - .07, za + .05, zb - .05);
      }
      for (const dz of DOORS) { box('door', x0 - .01, x1 + .01, 0, DH, zc + dz - DW / 2, zc + dz + DW / 2); box('header', x0 - .015, x1 + .015, DH, H, zc + dz - DW / 2, zc + dz + DW / 2);
        for (const k of [-1, 1]) rod('poleY', .035, s * (W - POLE_IN), 0, zc + dz + k * .78, s * (W - POLE_IN), H, zc + dz + k * .78); }
    }
    box('wall', -W, W, 0, H, Math.min(far, far + Math.sign(zc) * .05), Math.max(far, far + Math.sign(zc) * .05));
  }

  // Benches on a stainless base, glass windbreaks with yellow stanchions at door-side ends, poles, rails and straps.
  const seats = [], circles = [], boxes = [], strapZ = [];
  const pole = (matName, x, z) => { rod(matName, .036, x, 0, z, x, H, z); circles.push({ x, z, r: .04 }); };
  for (const s of [-1, 1]) {
    const xw = s * W, xe = s * (W - SEAT_DEPTH), x0 = Math.min(xw, xe), x1 = Math.max(xw, xe), px = s * (W - POLE_IN);
    for (const [z0, z1] of SEAT_RUNS) {
      const pri = Math.abs(z0) > 8; // end bay: 2 seats, only the outer one is a priority seat
      for (const [p0, p1, p] of benchParts(z0, z1)) {
        const cushion = p ? 'priority' : 'seat', back = p ? 'priorityBack' : 'seatBack';
        box(cushion, s < 0 ? x0 : x0 + .01, s < 0 ? x1 - .01 : x1, SEAT_Y - .07, SEAT_Y, p0, p1); // front face hidden inside the lip
        box(cushion, s < 0 ? x1 - .03 : x0, s < 0 ? x1 : x0 + .03, SEAT_Y - .1, SEAT_Y + .01, p0, p1); // rounded front lip
        box(back, s < 0 ? xw : xw - .09, s < 0 ? xw + .09 : xw, SEAT_Y, .92, p0, p1);
      }
      box('steel', x0 + .06, x1 - .06, .06, SEAT_Y - .07, z0 + .05, z1 - .05);                          // raised base
      box('rubber', x0 + .06, x1 - .06, 0, .06, z0 + .05, z1 - .05);                                    // kick plate
      boxes.push({ minX: x0 - .02, maxX: x1 + .02, minZ: z0, maxZ: z1 });
      // seat positions match the crowd's seat spots in src/core/layout.js: 5 per middle bench at .7 m, 2 per end bay
      const mid = (z0 + z1) / 2, seatZ = pri ? [9.3, 10.1].map(z => z * Math.sign(z0)) : [-1.4, -.7, 0, .7, 1.4].map(o => mid + o);
      for (const z of seatZ) seats.push({ side: s < 0 ? 'L' : 'R', x: s * 1.15, z, heading: s < 0 ? Math.PI / 2 : -Math.PI / 2 });
      // moulded seat seams between those seats
      const seams = pri ? [z0 > 0 ? 9.7 : -9.7] : [-1.05, -.35, .35, 1.05].map(o => mid + o);
      const sm = pri ? 'seamP' : 'seam';
      for (const z of seams) { box(sm, x0 + .02, x1 - .02, SEAT_Y, SEAT_Y + .006, z - .012, z + .012); box(sm, s < 0 ? xw + .09 : xw - .095, s < 0 ? xw + .095 : xw - .09, SEAT_Y, .88, z - .012, z + .012); }
      for (let z = z0 + .16; z < z1 - .1; z += STRAP_PITCH) strapZ.push([s * RAIL_X, z]);
      // Windbreak + yellow stanchion at every bench end next to a door.
      for (const z of [z0, z1]) if (Math.abs(z) < 10) {
        // 3 cm thick on the bench side of the bench end (clear of the door standers); its door-side face stands 4 mm proud of
        // the bench end so it never shares a plane with the cushion, back or base ends (that z-fought into blue/white streaks)
        const out = z === z0 ? -1 : 1, za = z + out * .004, zb = z - out * .026, zw = z - out * .011,
        wz0 = Math.min(za, zb), wz1 = Math.max(za, zb);
        const wx0 = s < 0 ? xw : px, wx1 = s < 0 ? px : xw;
        box('steel', wx0, wx1, .1, .55, wz0, wz1);                         // lower stainless panel
        // glass inset on every side: its faces never coincide with the steel panel, rail, post or wall (it is drawn two-sided)
        box('glass', s < 0 ? xw + .015 : px, s < 0 ? px : xw - .015, .556, 1.714, wz0 + .008, wz1 - .008);
        box('steel', wx0, wx1, 1.72, 1.76, wz0, wz1);                      // top rail of the frame
        box('steel', s < 0 ? xw : xw - .03, s < 0 ? xw + .03 : xw, .1, 1.76, wz0, wz1);
        pole('poleY', px, zw);
        boxes.push({ minX: Math.min(wx0, wx1), maxX: Math.max(wx0, wx1), minZ: wz0, maxZ: wz1 });
      }
      // Stainless stanchion part-way along each middle bench, between two seats.
      if (!pri) pole('steel', px, mid + 1.05); // on a seat seam, clear of the poster at the bay centre
    }
    // Longitudinal grab rail, hung from the ceiling, and transverse rails across the aisle at every door.
    rod('steel', .03, s * RAIL_X, RAIL_Y, -L + .25, s * RAIL_X, RAIL_Y, L - .25);
    for (let z = -L + .6; z <= L - .5; z += 2.5) rod('steel', .02, s * RAIL_X, RAIL_Y, z, s * RAIL_X, H, z);
  }
  for (const z of DOORS) for (const k of [-1, 1]) rod('steel', .03, -RAIL_X, RAIL_Y, z + k * .78, RAIL_X, RAIL_Y, z + k * .78);
  for (const z of DOORS) for (const x of [-.55, -.2, .2, .55]) for (const k of [-1, 1]) strapZ.push([x, z + k * .78]);

  // Hand straps: one source mesh (strap + ring), drawn as thin instances so ~120 straps cost a single draw call.
  {
    const belt = B.MeshBuilder.CreateBox('strap belt', { width: .025, height: .17, depth: .006 }, scene); belt.position.y = -.085;
    const ring = B.MeshBuilder.CreateTorus('strap ring', { diameter: .095, thickness: .016, tessellation: 12 }, scene);
    ring.rotation.x = Math.PI / 2; ring.position.y = -.17 - .045;
    const strap = B.Mesh.MergeMeshes([belt, ring], true, true); strap.name = 'car straps'; strap.material = mats.strap; strap.isPickable = false;
    const bufs = new Float32Array(16 * strapZ.length), mtx = B.Matrix.Identity();
    strapZ.forEach(([x, z], i) => { B.Matrix.TranslationToRef(x, RAIL_Y - .015, z, mtx); mtx.copyToArray(bufs, i * 16); });
    strap.thinInstanceSetBuffer('matrix', bufs, 16, true);
  }

  // 下車等候區 floor markings at both sides of every door, plus small red safety signs.
  {
    const t = new B.DynamicTexture('alight mark', { width: 512, height: 512 }, scene, true), c = t.getContext();
    t.anisotropicFilteringLevel = 8; c.save(); c.scale(2, 2); // drawn in 256-unit coordinates at 2× resolution (floor, read at a grazing angle)
    c.fillStyle = '#f6c81a'; c.fillRect(0, 0, 256, 256); c.strokeStyle = '#2b2b2b'; c.lineWidth = 8; c.strokeRect(12, 12, 232, 232);
    c.fillStyle = '#2b2b2b'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = 'bold 40px "PingFang TC","Noto Sans TC",sans-serif'; c.fillText('下車', 128, 70); c.fillText('等候區', 128, 120);
    c.font = 'bold 22px sans-serif'; c.fillText('Alighting Area', 128, 172); c.fillText('Please Wait', 128, 202);
    c.restore(); t.update(); texMat('alight', t, .35);
    for (const s of [-1, 1]) for (const z of DOORS) for (const k of [-1, 1]) {
      const p = B.MeshBuilder.CreatePlane('car alight', { width: .52, height: .52 }, scene);
      // floor plane, text bottom toward the aisle so it reads when looking at the door
      p.position.set(s * (W - .4), .006, z + k * .36); p.rotation.set(Math.PI / 2, s < 0 ? -Math.PI / 2 : Math.PI / 2, 0); keepStatic('alight', p);
    }
    const st = new B.DynamicTexture('safety signs', { width: 256, height: 128 }, scene, true), sc = st.getContext();
    sc.fillStyle = '#d4161f'; sc.fillRect(0, 0, 256, 128); sc.fillStyle = '#fff'; sc.textAlign = 'center'; sc.textBaseline = 'middle';
    sc.font = 'bold 40px "PingFang TC","Noto Sans TC",sans-serif'; sc.fillText('滅火器', 128, 50); sc.font = 'bold 22px sans-serif'; sc.fillText('Fire Extinguisher', 128, 98);
    st.update(); texMat('safety', st, .7);
    for (const [s, z] of [[-1, -3.3], [1, 3.3], [-1, 6.7], [1, -6.7]]) { // on the bench base facing the aisle, near a door
      const p = panel('car safety', .3, .15, s * (W - SEAT_DEPTH + .052), .24, z + (Math.abs(z) < 5 ? .25 : -.25) * Math.sign(z), s < 0 ? 'L' : 'R', mats.safety);
      keepStatic('safety', p);
    }
    const et = new B.DynamicTexture('emergency sign', { width: 256, height: 128 }, scene, true), ec = et.getContext();
    ec.fillStyle = '#d4161f'; ec.fillRect(0, 0, 256, 128); ec.fillStyle = '#fff'; ec.textAlign = 'center'; ec.textBaseline = 'middle';
    ec.font = 'bold 34px "PingFang TC","Noto Sans TC",sans-serif'; ec.fillText('緊急對講機', 128, 48); ec.font = 'bold 20px sans-serif'; ec.fillText('Emergency Intercom', 128, 98);
    et.update(); texMat('emergency', et, .7);
    for (const s of [-1, 1]) for (const z of DOORS) { // on the windbreak glass frame facing the doorway, at eye level
      const p = panel('car emergency', .22, .11, s * (W - .25), 1.45, z + Math.sign(z) * .786, z > 0 ? 'F' : 'Bk', mats.emergency);
      keepStatic('emergency', p);
    }
  }

  // Doors: two sliding leaves per door; slide back into the wall when open.
  const doors = {};
  const doorMat = new B.StandardMaterial('car door leaf', scene);
  doorMat.diffuseColor.set(1, 1, 1); doorMat.emissiveColor.set(.22, .22, .22); doorMat.specularColor.set(.35, .35, .35); doorMat.specularPower = 48;
  for (const [side, s] of [['L', -1], ['R', 1]]) DOORS.forEach((z, i) => {
    const id = side + i, x = s * (W + .025), leaves = [];
    for (const k of [-1, 1]) {
      // one vertex-coloured mesh per leaf (stainless skin, tall narrow window, rubber nose) → one draw call per leaf
      const part = (w, h, d, y, z, color) => { const m = B.MeshBuilder.CreateBox('door part', { width: w, height: h, depth: d }, scene);
        m.position.set(0, y, z); const c = hex(B, color), n = m.getTotalVertices(), cols = [];
        for (let v = 0; v < n; v++) cols.push(c.r, c.g, c.b, 1); m.setVerticesData(B.VertexBuffer.ColorKind, cols); return m; };
      const leaf = B.Mesh.MergeMeshes([part(.03, DH, DW / 2, 0, 0, '#c3c8cd'), part(.035, 1.05, .26, .2, 0, '#283038'),
        part(.04, DH, .025, 0, -k * (DW / 4 - .0125), '#3a3b3e')], true, true);
      leaf.name = 'door leaf ' + id; leaf.material = doorMat; leaf.position.set(x, DH / 2, z + k * DW / 4);
      leaf.metadata = { occluder: true }; leaves.push({ leaf, k });
    }
    doors[id] = { z, leaves, t: 0 };
  });
  const setDoor = (id, t) => { const d = doors[id]; if (!d) return; d.t = Math.max(0, Math.min(1, t));
    for (const { leaf, k } of d.leaves) leaf.position.z = d.z + k * (DW / 4 + d.t * DW / 2 * .96); };

  // LED marquee: pages shown in turn (SPEC §3「輪流顯示」) — zh line, en line, door side. One texture per wall so the
  // door page can say whether this wall opens. Each page is a 512×64 tile; text is measured and shrunk to fit.
  const LED_PAGES = 3, LED_PW = 512, LED_H = 64, LED_FONT = '"PingFang TC","Noto Sans TC",sans-serif';
  const ledTex = {}, ledMat = {};
  for (const side of ['L', 'R']) {
    const t = new B.DynamicTexture('led ' + side, { width: LED_PW * LED_PAGES, height: LED_H }, scene, true);
    t.wrapU = B.Texture.CLAMP_ADDRESSMODE; t.uScale = 1 / LED_PAGES;
    const m = new B.StandardMaterial('led mat ' + side, scene);
    m.diffuseTexture = t; m.emissiveTexture = t; m.disableLighting = true; m.specularColor.set(0, 0, 0); m.zOffset = -2;
    ledTex[side] = t; ledMat[side] = m;
  }
  let ledKey = '', ledPage = 0, ledClock = 0;
  const fitText = (ctx, text, x0, w, max = 40, min = 18) => {
    let size = max;
    for (; size > min; size -= 2) { ctx.font = `bold ${size}px ${LED_FONT}`; if (ctx.measureText(text).width <= w) break; }
    ctx.font = `bold ${size}px ${LED_FONT}`;
    const tw = Math.min(w, ctx.measureText(text).width);
    ctx.fillText(text, x0 + (w - tw) / 2, 34, w);
  };
  const downArrow = (ctx, cx) => { ctx.beginPath(); ctx.moveTo(cx - 8, 12); ctx.lineTo(cx + 8, 12); ctx.lineTo(cx + 8, 30); ctx.lineTo(cx + 18, 30);
    ctx.lineTo(cx, 52); ctx.lineTo(cx - 18, 30); ctx.lineTo(cx - 8, 30); ctx.closePath(); ctx.fill(); };
  /** text: zh line（例：「下一站 R05 大安」）；side: 開門側 'L'|'R'|null；en: 英文行（可省略）。內容沒變就不重畫。 */
  function setLed(text = '下一站 R04 信義安和', side = 'L', en = '') {
    const key = text + '|' + side + '|' + en;
    if (key === ledKey) return;
    ledKey = key;
    for (const wall of ['L', 'R']) {
      const ctx = ledTex[wall].getContext();
      ctx.fillStyle = '#100604'; ctx.fillRect(0, 0, LED_PW * LED_PAGES, LED_H);
      ctx.fillStyle = '#ff9a2a'; ctx.textBaseline = 'middle';
      fitText(ctx, text, 12, LED_PW - 24);
      fitText(ctx, en || text, LED_PW + 12, LED_PW - 24, 36);
      const x2 = LED_PW * 2;
      if (side === 'L' || side === 'R') {
        const zh = side === 'L' ? '左側開門' : '右側開門';
        if (wall === side) { downArrow(ctx, x2 + 60); downArrow(ctx, x2 + LED_PW - 60); fitText(ctx, '本側 ' + zh, x2 + 90, LED_PW - 180); }
        else fitText(ctx, zh + '（對面車門）', x2 + 12, LED_PW - 24);
      } else fitText(ctx, '紅線 往淡水', x2 + 12, LED_PW - 24);
      // dot-matrix look
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      for (let x = 0; x < LED_PW * LED_PAGES; x += 4) ctx.fillRect(x, 0, 1, LED_H);
      for (let y = 0; y < LED_H; y += 4) ctx.fillRect(0, y, LED_PW * LED_PAGES, 1);
      ledTex[wall].update();
    }
  }

  // Crowding bars: four shared materials, the lit one bright and the rest dim.
  const LIGHTS = { g: '#2fd45a', y: '#ffd21f', o: '#ff8a1c', r: '#ff2b2b' };
  const barMats = Object.fromEntries(Object.entries(LIGHTS).map(([k, c]) => {
    const m = new B.StandardMaterial('bar ' + k, scene); m.disableLighting = true; m.specularColor.set(0, 0, 0); m.diffuseColor.set(0, 0, 0); m.zOffset = -2;
    m.metadata = hex(B, c); return [k, m];
  }));
  function setLight(level) { for (const [k, m] of Object.entries(barMats)) m.emissiveColor = m.metadata.scale(k === level ? 1 : .13); }

  for (const [side, s] of [['L', -1], ['R', 1]]) for (const z of DOORS) {
    const face = side, x = s * (W - .008);
    panel('led ' + side + z, .9, .12, x, 2.08, z, face, ledMat[side]);
    ['g', 'y', 'o', 'r'].forEach((k, i) => {
      // segments run left→right for a viewer facing the wall
      const along = (i - 1.5) * .2 * (side === 'L' ? 1 : -1);
      panel('bar ' + k, .19, .045, x, 1.94, z + along, face, barMats[k]);
    });
  }

  // Window scenery: one long plane per side outside the glass, texture swapped per section of the line.
  const sceneryTex = { tunnel: drawScenery(B, scene, 'tunnel'), city: drawScenery(B, scene, 'city'), river: drawScenery(B, scene, 'river') };
  const sceneryMat = new B.StandardMaterial('scenery', scene);
  sceneryMat.disableLighting = true; sceneryMat.specularColor.set(0, 0, 0);
  for (const [face, s] of [['L', -1], ['R', 1]]) {
    const p = panel('scenery ' + face, 44, 3.2, s * 2.4, 1.3, 0, face, sceneryMat);
    p.metadata = { scenery: true };
  }
  let sceneryKind = 'tunnel', speed = 0, scroll = 0;
  function setScenery(kind) { sceneryKind = sceneryTex[kind] ? kind : 'tunnel'; sceneryMat.emissiveTexture = sceneryTex[sceneryKind]; sceneryMat.diffuseTexture = sceneryTex[sceneryKind]; }

  // Platform outside the opening side while stopped: floor, yellow edge, and a wall (inside the scenery plane at |x| = 2.4)
  // carrying the station name. Above ground the wall is a low fence with the scenery visible over it.
  const PLAT_X = 2.36, platTex = new B.DynamicTexture('platform wall', { width: 2048, height: 256 }, scene, true);
  platTex.hasAlpha = true; platTex.wrapU = B.Texture.WRAP_ADDRESSMODE; platTex.uScale = 3;
  const platWallMat = new B.StandardMaterial('platform wall', scene);
  platWallMat.diffuseTexture = platTex; platWallMat.useAlphaFromDiffuseTexture = true; platWallMat.emissiveColor.set(.55, .55, .55); platWallMat.specularColor.set(0, 0, 0);
  platWallMat.backFaceCulling = false;
  const platFloorMat = mat('platFloor', '#9c9a94'); const platEdgeMat = mat('platEdge', '#f2c230', { emissive: .3 });
  const platforms = {};
  for (const [side, s] of [['L', -1], ['R', 1]]) {
    const root = new B.TransformNode('platform ' + side, scene);
    const mk = (m, x0, x1, y0, y1) => { const b = B.MeshBuilder.CreateBox('platform part', { width: x1 - x0, height: y1 - y0, depth: 2 * L + 8 }, scene);
      b.position.set(s * (x0 + x1) / 2, (y0 + y1) / 2, 0); b.material = m; b.parent = root; b.isPickable = false; return b; };
    mk(platFloorMat, W + .04, PLAT_X, -.06, -.002); mk(platEdgeMat, W + .03, W + .25, -.05, .003);
    const wall = panel('platform wall ' + side, 2 * L + 8, 3.2, s * PLAT_X, 1.6, 0, side, platWallMat);
    wall.parent = root; root.setEnabled(false); platforms[side] = root;
  }
  // Station-name signs (2016+ Taipei Metro wayfinding): a backlit charcoal panel in a steel frame, one per door so the
  // whole sign shows through any opening. Own 2048×512 texture on a 1.6×0.4 m panel → square ~1280 px/m texels.
  // Underground it is bolted to the wall; above ground it stands on two posts in front of the fence.
  const SIGN_W = 1.6, SIGN_HT = .4, SIGN_Y = 1.52, SIGN_X = PLAT_X - .07;
  const signTex = {}, signMat = {}, signPosts = { L: [], R: [] };
  const frameMat = mat('signFrame', '#5d6268', { emissive: .25, spec: .4 });
  for (const [side, s] of [['L', -1], ['R', 1]]) {
    const t = new B.DynamicTexture('station sign ' + side, { width: 2048, height: 512 }, scene, true);
    t.anisotropicFilteringLevel = 8; t.wrapU = t.wrapV = B.Texture.CLAMP_ADDRESSMODE;
    const m = new B.StandardMaterial('station sign ' + side, scene);
    m.diffuseColor.set(0, 0, 0); m.emissiveTexture = t; m.disableLighting = true; m.specularColor.set(0, 0, 0); m.zOffset = -2;
    signTex[side] = t; signMat[side] = m;
    const root = platforms[side];
    for (const z of DOORS) {
      const fr = B.MeshBuilder.CreateBox('sign frame', { width: PLAT_X - SIGN_X + .005, height: SIGN_HT + .05, depth: SIGN_W + .05 }, scene);
      fr.position.set(s * (SIGN_X + PLAT_X) / 2 + s * .0025, SIGN_Y, z); fr.material = frameMat; fr.parent = root; fr.isPickable = false;
      const p = panel('station sign ' + side, SIGN_W, SIGN_HT, s * (SIGN_X - .006), SIGN_Y, z, side, m); p.parent = root;
      for (const k of [-1, 1]) { // above-ground stand: two posts from the platform floor up behind the panel
        const post = B.MeshBuilder.CreateBox('sign post', { width: .05, height: SIGN_Y + SIGN_HT / 2, depth: .05 }, scene);
        post.position.set(s * (PLAT_X - .03), (SIGN_Y + SIGN_HT / 2) / 2, z + k * (SIGN_W / 2 - .12)); post.material = frameMat;
        post.parent = root; post.isPickable = false; signPosts[side].push(post);
      }
    }
  }
  let platKey = '';
  function drawPlatform(st) {
    const c = platTex.getContext(), w = 2048, h = 256, under = st.structure === 'underground';
    c.clearRect(0, 0, w, h);
    if (under) { c.fillStyle = '#d9d3c4'; c.fillRect(0, 0, w, h); c.strokeStyle = 'rgba(0,0,0,.08)'; c.lineWidth = 2;
      for (let x = 0; x < w; x += 32) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, h); c.stroke(); } for (let y = 0; y < h; y += 32) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); } }
    else { c.fillStyle = '#b8bcc0'; c.fillRect(0, h - 80, w, 80); c.fillStyle = '#7d8186'; for (let x = 0; x < w; x += 128) c.fillRect(x, 40, 10, h - 40); }
    platTex.update();
  }
  /** side 'L'|'R'|null；station：站表物件（code/name/en/structure）。 */
  function setPlatform(side, station) {
    if (station && side && station.code + station.structure + side !== platKey) {
      platKey = station.code + station.structure + side; drawPlatform(station);
      const i = STATIONS.findIndex(x => x.code === station.code);
      // +z is toward 淡水: on the L wall (viewer faces -x) that is to the viewer's right, on the R wall to the left
      drawStationSign(signTex[side].getContext(), station, STATIONS[i - 1], STATIONS[i + 1], side === 'L');
      signTex[side].update();
      for (const post of signPosts[side]) post.setEnabled(station.structure !== 'underground');
    }
    for (const k of ['L', 'R']) { const on = k === side && !!station; if (platforms[k].isEnabled() !== on) platforms[k].setEnabled(on); }
  }

  // Posters (parody campaign, no operator logos) and the observation board.
  const posterTex = []; let carMode = 'vigilante';
  for (const [side, z, kind] of POSTERS) {
    const s = side === 'L' ? -1 : 1, tex = drawPoster(B, scene, kind);
    posterTex.push([tex, kind]);
    const m = new B.StandardMaterial('poster ' + kind, scene);
    m.diffuseTexture = tex; m.emissiveColor.set(.35, .35, .35); m.specularColor.set(0, 0, 0);
    box('frame', s < 0 ? -W - .02 : W - .015, s < 0 ? -W + .015 : W + .02, WIN_LO - .02, WIN_HI + .02, z - .5, z + .5);
    panel('poster ' + kind, .92, .74, s * (W - .023), (WIN_LO + WIN_HI) / 2, z, side, m).material.zOffset = -2;
  }
  const board = new B.DynamicTexture('board', { width: 1024, height: 256 }, scene, true);
  const boardMat = new B.StandardMaterial('board mat', scene);
  boardMat.diffuseTexture = board; boardMat.emissiveColor.set(.45, .45, .45); boardMat.specularColor.set(0, 0, 0);
  box('frame', -1.0, 1.0, GANG_H + .005, H - .005, L - .03, L - .005);
  panel('observation board', 1.9, .44, 0, (GANG_H + H) / 2, L - .038, 'F', boardMat); boardMat.zOffset = -2;
  function setTally({ caught = {}, wrongSlaps = 0, wrongCalls = 0, bumps = 0, eats = 0, fails = 0, blocks = 0 } = {}) {
    if (carMode === 'prank') drawPrankBoard(board, bumps, eats, fails, blocks); else drawBoard(board, caught, wrongSlaps, wrongCalls);
  }
  function setMode(mode) {
    mode = mode === 'prank' ? 'prank' : 'vigilante';
    if (mode === carMode) return;
    carMode = mode;
    for (const [tex, kind] of posterTex) paintPoster(tex, kind, mode);
    setTally();
  }

  // Merge static geometry per material.
  for (const [name, list] of statics) {
    const merged = list.length > 1 ? B.Mesh.MergeMeshes(list, true, true) : list[0];
    merged.name = 'car ' + name; merged.freezeWorldMatrix();
    // see-through windbreak glass must not stop the slap/call-out ray
    if (name === 'glass') { merged.isPickable = false; merged.metadata = {}; } else { merged.isPickable = true; merged.metadata = { occluder: true }; }
  }
  for (const m of Object.values(mats)) m.freeze();

  setLed(); setLight('y'); setScenery('tunnel'); setTally();

  return {
    colliders: { bounds: { minX: -W, maxX: W, minZ: -L, maxZ: L }, boxes, circles },
    seats, doorIds: Object.keys(doors),
    setLed, setLight, setScenery, setDoor, setTally, setPlatform, setMode,
    setDoors(side, t) { for (const id in doors) setDoor(id, side && id[0] === side ? t : 0); },
    setSpeed(v) { speed = v; },
    update(dt) {
      ledClock += dt; const page = Math.floor(ledClock / 2.4) % LED_PAGES;
      if (page !== ledPage) { ledPage = page; for (const w of ['L', 'R']) ledTex[w].uOffset = page / LED_PAGES; }
      scroll = (scroll + dt * speed / 44 * (sceneryKind === 'tunnel' ? 1 : .35)) % 1;
      const t = sceneryTex[sceneryKind]; t.uOffset = scroll;
    },
  };
}

// ---------- canvas art ----------

// Platform station-name sign, 2048×512: red line badge (R / 04), large white zh name with the en name beneath, and a
// lower strip with the previous and next stations. Every string is measured and shrunk to fit its box — never clipped.
const SIGN_FONT = '"PingFang TC","Noto Sans TC","Microsoft JhengHei","Helvetica Neue",Arial,sans-serif';
const RED_LINE = '#e3002c';
/** Largest size ≤ max whose ink box fits w×h; returns { size, asc, desc, width } with ctx.font set to it. */
function fitFont(c, text, weight, max, w, h, min = 12) {
  let size = max, m;
  for (; size > min; size -= 2) {
    c.font = `${weight} ${size}px ${SIGN_FONT}`; m = c.measureText(text);
    if (m.width <= w && m.actualBoundingBoxAscent + m.actualBoundingBoxDescent <= h) break;
  }
  c.font = `${weight} ${size}px ${SIGN_FONT}`; m = c.measureText(text);
  return { size, asc: m.actualBoundingBoxAscent, desc: m.actualBoundingBoxDescent, width: m.width };
}
/** Draws text vertically centred (by its ink box) in the band [y0, y0 + h], starting at x (or ending at x if align = 'right'). */
function textInBox(c, text, weight, max, x, y0, w, h, color, align = 'left') {
  const f = fitFont(c, text, weight, max, w, h);
  c.fillStyle = color; c.textAlign = align; c.textBaseline = 'alphabetic';
  c.fillText(text, x, y0 + (h - f.asc - f.desc) / 2 + f.asc);
  return f.width;
}
function roundRect(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
export const SIGN = { W: 2048, H: 512, PAD: 56, BG: '#24282d', STRIP_Y: 392, STRIP_BG: '#363b41' };
export function drawStationSign(c, st, prev, next, nextOnRight) {
  const { W, H, PAD, BG, STRIP_Y, STRIP_BG } = SIGN;
  c.save(); c.setTransform(1, 0, 0, 1, 0, 0);
  const g = c.createLinearGradient(0, 0, 0, STRIP_Y); g.addColorStop(0, '#2c3137'); g.addColorStop(1, BG);
  c.fillStyle = g; c.fillRect(0, 0, W, STRIP_Y);
  c.fillStyle = STRIP_BG; c.fillRect(0, STRIP_Y, W, H - STRIP_Y);
  c.fillStyle = RED_LINE; c.fillRect(0, STRIP_Y, W, 8);
  // station-number badge
  const bx = PAD, by = 64, bw = 236, bh = 264;
  roundRect(c, bx, by, bw, bh, 30); c.fillStyle = RED_LINE; c.fill();
  roundRect(c, bx + 22, by + 22, bw - 44, bh - 44, 16); c.fillStyle = '#ffffff'; c.fill(); // numbering icon: white face, line-colour rim
  const line = st.code.replace(/\d+$/, ''), num = st.code.slice(line.length);
  textInBox(c, line, 'bold', 110, bx + bw / 2, by + 44, bw - 90, 82, '#1b1b1b', 'center');
  textInBox(c, num, 'bold', 130, bx + bw / 2, by + 140, bw - 80, 92, '#1b1b1b', 'center');
  // names
  const nx = bx + bw + 64, nw = W - PAD - nx;
  textInBox(c, st.name, 'bold', 220, nx, 52, nw, 186, '#ffffff');
  textInBox(c, st.en, '600', 92, nx + 4, 264, nw - 4, 76, '#d5dade');
  // previous / next station strip
  const sy = STRIP_Y + 8, sh = H - sy, half = (W - 2 * PAD) / 2 - 40;
  const aw = 56, tw = half - aw - 44, th = sh - 28;
  // both hints share one size; a long English name is dropped rather than shrinking its side to unreadable
  const labelOf = s => { if (!s) return ''; const full = `${s.code}  ${s.name}  ${s.en}`;
    return fitFont(c, full, 'bold', 52, tw, th).size >= 42 ? full : `${s.code}  ${s.name}`; };
  const labels = [prev, next].map(labelOf), size = Math.min(...labels.filter(Boolean).map(t => fitFont(c, t, 'bold', 52, tw, th).size), 52);
  const hint = (s, right) => {
    if (!s) return;
    const label = labelOf(s), ax = right ? W - PAD : PAD;
    c.fillStyle = '#ffffff'; c.beginPath(); // arrow pointing outward
    const cy = sy + sh / 2, tip = right ? ax : ax, base = right ? ax - aw : ax + aw;
    c.moveTo(tip, cy); c.lineTo(base, cy - 26); c.lineTo(base, cy - 10); c.lineTo(right ? base - 24 : base + 24, cy - 10);
    c.lineTo(right ? base - 24 : base + 24, cy + 10); c.lineTo(base, cy + 10); c.lineTo(base, cy + 26); c.closePath(); c.fill();
    const tx = right ? ax - aw - 44 : ax + aw + 44;
    textInBox(c, label, 'bold', size, tx, sy + 14, tw, th, '#e9ecef', right ? 'right' : 'left');
  };
  hint(nextOnRight ? prev : next, false); hint(nextOnRight ? next : prev, true);
  c.restore();
}


function drawScenery(B, scene, kind) {
  const tex = new B.DynamicTexture('scenery ' + kind, { width: 2048, height: 256 }, scene, true);
  tex.wrapU = B.Texture.WRAP_ADDRESSMODE;
  const c = tex.getContext(), w = 2048, h = 256;
  let seed = kind.length * 977; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  if (kind === 'tunnel') {
    c.fillStyle = '#0d0c0e'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#1b1a1d'; c.fillRect(0, 150, w, 60);
    c.strokeStyle = '#2c2a2e'; c.lineWidth = 3; for (const y of [120, 132, 144]) { c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); }
    for (let x = 40; x < w; x += 256) { const g = c.createRadialGradient(x, 95, 2, x, 95, 40); g.addColorStop(0, '#fff3c0'); g.addColorStop(.3, 'rgba(255,220,140,.6)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(x - 40, 55, 80, 80); }
  } else if (kind === 'city') {
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#9cc6e8'); g.addColorStop(1, '#dfeaf2'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    for (let x = 0; x < w;) { const bw = 50 + rnd() * 110, bh = 60 + rnd() * 150, shade = 150 + rnd() * 70 | 0;
      c.fillStyle = `rgb(${shade},${shade - 8},${shade - 18})`; c.fillRect(x, h - bh, bw, bh);
      c.fillStyle = 'rgba(60,80,100,.45)'; for (let wy = h - bh + 10; wy < h - 8; wy += 16) for (let wx = x + 6; wx < x + bw - 8; wx += 14) c.fillRect(wx, wy, 7, 8);
      c.fillStyle = '#8a8580'; c.fillRect(x + bw * .2, h - bh - 8, bw * .25, 8); x += bw + rnd() * 6; }
  } else {
    const g = c.createLinearGradient(0, 0, 0, 140); g.addColorStop(0, '#a9cbe6'); g.addColorStop(1, '#e6eef2'); c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = '#7f9a8c'; c.beginPath(); c.moveTo(0, 120); for (let x = 0; x <= w; x += 64) c.lineTo(x, 110 - Math.sin(x / 300) * 30 - rnd() * 8); c.lineTo(w, 140); c.lineTo(0, 140); c.fill();
    c.fillStyle = '#6f8f9e'; c.fillRect(0, 140, w, 50); c.fillStyle = 'rgba(255,255,255,.35)'; for (let i = 0; i < 80; i++) c.fillRect(rnd() * w, 145 + rnd() * 40, 20 + rnd() * 30, 2);
    for (let x = 0; x < w; x += 18) { c.fillStyle = rnd() > .5 ? '#3f6b3a' : '#4d7d40'; c.beginPath(); c.arc(x, 200 + rnd() * 10, 16 + rnd() * 14, 0, Math.PI * 2); c.fill(); }
    c.fillStyle = '#5a4a3a'; c.fillRect(0, 225, w, 31);
  }
  tex.update(); return tex;
}

const POSTER_TEXT = {
  backpack: { title: ['車廂擁擠時', '背包請手提'], bad: '擠的時候背在背後', good: '背在胸前或拿在手上', foot: '橘燈、紅燈時請把背包拿下來' },
  drama: { title: ['看短劇', '請戴耳機'], bad: '手機外放', good: '戴耳機看', foot: '霸總台詞請留給自己聽' },
  door: { title: ['先下後上', '門口請讓出'], bad: '開門時擋在門口', good: '先退到門外讓人下車', foot: '嗆過「乾你屁事」，門關了也能喂' },
  gum: { title: ['車廂內', '禁止飲食'], bad: '車上吃鹹酥雞', good: '封好拎著可以', foot: '香到整節車廂都知道，下車再吃' },
  yield: { title: ['優先席', '不是審判席'], bad: '站著一直逼人讓座', good: '需要座位，好好問', foot: '讓座是好意，不是義務' },
};

// 《捷運搗蛋鬼》的規則提示（docs/PRANKSTER-SPEC.md §2.6）：佔用起點旁那張海報（糾察隊模式的「優先席不是審判席」）
const PRANK_POSTER = { title: ['車廂內', '禁止飲食'], bad: '保全 7 m 內動手', good: '離保全 7 m 外', foot: '撞人、吃一口各 +100 · 被抓 −150 · 3 次請下車' };
const PRANK_SLOT = 'yield';

function drawPoster(B, scene, kind) {
  const tex = new B.DynamicTexture('poster ' + kind, { width: 640, height: 512 }, scene, true);
  paintPoster(tex, kind, 'vigilante');
  return tex;
}
function paintPoster(tex, kind, mode) {
  const prank = mode === 'prank', rules = prank && kind === PRANK_SLOT;
  const W = 640, Hh = 512, c = tex.getContext(), t = rules ? PRANK_POSTER : POSTER_TEXT[kind];
  c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.lineCap = 'butt';
  c.fillStyle = '#fbf7ee'; c.fillRect(0, 0, W, Hh);
  c.fillStyle = '#d7192f'; c.fillRect(0, 0, W, 112);
  c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = 'bold 44px "PingFang TC","Noto Sans TC",sans-serif';
  c.fillText(t.title[0] + '　' + t.title[1], W / 2, 58);
  for (const [i, good] of [[0, false], [1, true]]) {
    const x0 = 24 + i * 304, y0 = 132;
    c.fillStyle = good ? '#e9f6ea' : '#fbe7e7'; c.fillRect(x0, y0, 288, 300);
    c.strokeStyle = good ? '#2a9a3c' : '#d7192f'; c.lineWidth = 6; c.strokeRect(x0, y0, 288, 300);
    // ✕ / ○ drawn as strokes
    c.lineWidth = 10; c.beginPath();
    if (good) c.arc(x0 + 40, y0 + 40, 22, 0, Math.PI * 2);
    else { c.moveTo(x0 + 20, y0 + 20); c.lineTo(x0 + 60, y0 + 60); c.moveTo(x0 + 60, y0 + 20); c.lineTo(x0 + 20, y0 + 60); }
    c.stroke();
    c.textAlign = 'center'; c.textBaseline = 'middle';
    if (rules) drawGuardPictogram(c, good, x0 + 144, y0 + 150); else drawPictogram(c, kind, good, x0 + 150, y0 + 150);
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = '#222'; c.font = 'bold 26px "PingFang TC","Noto Sans TC",sans-serif'; c.fillText(t.bad && (good ? t.good : t.bad), x0 + 144, y0 + 272);
  }
  // 頁尾：這張的提醒＋整個遊戲的玩法（海報是唯一的規則說明，SPEC §3）；太長就縮字
  const foot = rules ? t.foot : t.foot + (prank ? ' · 保全 7 m 內別動手' : ' · 先喂一聲，嗆你才修正他');
  let fs = 22; do { c.font = `${fs}px "PingFang TC","Noto Sans TC",sans-serif`; } while (c.measureText(foot).width > W - 28 && --fs > 14);
  c.fillStyle = '#555'; c.fillText(foot, W / 2, 474);
  tex.update(); return tex;
}

// 保全（帽子、螢光背心）與背著後背包的你，中間標出距離：✕ 兩人很近（7 m 內），○ 隔得夠遠
function drawGuardPictogram(c, good, cx, cy) {
  const ink = '#333', gap = good ? 96 : 44, col = good ? '#2a9a3c' : '#d7192f';
  const body = (x, y) => { c.fillStyle = ink; c.beginPath(); c.arc(x, y - 70, 20, 0, Math.PI * 2); c.fill(); c.fillRect(x - 15, y - 48, 30, 70); c.fillRect(x - 14, y + 22, 11, 50); c.fillRect(x + 3, y + 22, 11, 50); };
  const gx = cx - gap, px = cx + gap;
  body(gx, cy);
  c.fillStyle = '#d4ec22'; c.fillRect(gx - 15, cy - 44, 30, 44); c.fillStyle = '#9aa3ad'; c.fillRect(gx - 15, cy - 20, 30, 5); // 背心與反光條
  c.fillStyle = '#1c2a4d'; c.fillRect(gx - 22, cy - 96, 44, 16); c.fillRect(gx - 4, cy - 84, 34, 7); // 帽子與帽簷（面向你）
  body(px, cy);
  c.fillStyle = col; c.fillRect(px + 15, cy - 46, 26, 50); // 後背包
  c.fillStyle = '#fff'; c.strokeStyle = ink; c.lineWidth = 3; c.fillRect(px - 38, cy - 22, 22, 28); c.strokeRect(px - 38, cy - 22, 22, 28); c.fillStyle = '#d7192f'; c.fillRect(px - 38, cy - 12, 22, 6); // 鹹酥雞紙袋
  if (!good) { // 哨音
    c.strokeStyle = col; c.lineWidth = 5; for (const r of [16, 28]) { c.beginPath(); c.arc(gx + 22, cy - 66, r, -.6, .6); c.stroke(); }
  }
  // 距離標示
  const y = cy + 92; c.strokeStyle = c.fillStyle = col; c.lineWidth = 5;
  c.beginPath(); c.moveTo(gx, y); c.lineTo(px, y); c.moveTo(gx, y - 9); c.lineTo(gx, y + 9); c.moveTo(px, y - 9); c.lineTo(px, y + 9); c.stroke();
  c.font = 'bold 24px "PingFang TC","Noto Sans TC",sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  const label = good ? '7 m 以上' : '7 m 內', w = c.measureText(label).width + 14;
  c.fillStyle = good ? '#e9f6ea' : '#fbe7e7'; c.fillRect(cx - w / 2, y - 16, w, 32); c.fillStyle = col; c.fillText(label, cx, y + 1);
}

function drawPictogram(c, kind, good, cx, cy) {
  const ink = '#333', person = (x, y, face = 1) => { // side-view stick figure facing +x when face = 1
    c.fillStyle = ink; c.beginPath(); c.arc(x, y - 70, 20, 0, Math.PI * 2); c.fill();
    c.fillRect(x - 15, y - 48, 30, 70); c.fillRect(x - 14, y + 22, 11, 50); c.fillRect(x + 3, y + 22, 11, 50);
    c.fillRect(x + face * 10 - 5, y - 44, 10, 52);
  };
  if (kind === 'backpack') {
    person(cx, cy, 1); c.fillStyle = good ? '#2a9a3c' : '#d7192f';
    if (good) c.fillRect(cx + 17, cy - 40, 26, 44); else c.fillRect(cx - 45, cy - 44, 30, 52);
  } else if (kind === 'drama') {
    person(cx - 20, cy, 1); c.fillStyle = '#222'; c.fillRect(cx + 8, cy - 70, 22, 38); c.fillStyle = '#9fd3ff'; c.fillRect(cx + 11, cy - 66, 16, 30);
    if (good) { c.fillStyle = '#fff'; c.strokeStyle = '#2a9a3c'; c.lineWidth = 3; c.beginPath(); c.arc(cx - 20, cy - 68, 7, 0, Math.PI * 2); c.fill(); c.stroke(); }
    else { c.strokeStyle = '#d7192f'; c.lineWidth = 5; for (const r of [22, 36, 50]) { c.beginPath(); c.arc(cx + 30, cy - 52, r, -.7, .7); c.stroke(); } }
  } else if (kind === 'door') {
    c.fillStyle = '#c9cdd2'; c.fillRect(cx - 70, cy - 110, 18, 190); c.fillRect(cx + 52, cy - 110, 18, 190);
    if (good) { person(cx + 95, cy, -1); arrow(c, cx - 30, cy - 10, cx + 40, cy - 10, '#2a9a3c'); }
    else { person(cx, cy, 1); arrow(c, cx - 110, cy - 10, cx - 30, cy - 10, '#d7192f'); }
  } else if (kind === 'yield') {
    // a navy priority seat with someone on it; ✕ an elder leaning over, finger out, red shout marks; ○ asking politely with a small bubble
    const seatX = cx + 30;
    c.fillStyle = '#1f3f8f'; c.fillRect(seatX - 10, cy - 4, 74, 16); c.fillRect(seatX + 50, cy - 70, 14, 80);
    c.fillStyle = ink; c.beginPath(); c.arc(seatX + 30, cy - 66, 18, 0, Math.PI * 2); c.fill();
    c.fillRect(seatX + 16, cy - 48, 28, 46); c.fillRect(seatX - 4, cy - 6, 40, 12); c.fillRect(seatX - 8, cy, 12, 62);
    const ox = cx - 70, lean = good ? 0 : .32;
    c.save(); c.translate(ox, cy + 22); c.rotate(lean);
    c.fillStyle = good ? ink : '#777'; c.beginPath(); c.arc(0, -92, 19, 0, Math.PI * 2); c.fill(); // grey head = elder
    c.fillStyle = ink; c.fillRect(-14, -70, 28, 70);
    if (good) c.fillRect(8, -66, 10, 48); else { c.save(); c.translate(10, -62); c.rotate(-1.15); c.fillRect(0, -5, 62, 10); c.restore(); }
    c.restore();
    c.fillStyle = ink; c.fillRect(ox - 13, cy + 20, 11, 52); c.fillRect(ox + 2, cy + 20, 11, 52);
    if (good) {
      c.fillStyle = '#fff'; c.strokeStyle = '#2a9a3c'; c.lineWidth = 4; roundRect(c, ox - 8, cy - 150, 96, 44, 14); c.fill(); c.stroke();
      c.fillStyle = '#2a9a3c'; c.font = 'bold 24px "PingFang TC","Noto Sans TC",sans-serif'; c.fillText('請問…', ox + 40, cy - 128);
    } else {
      c.strokeStyle = '#d7192f'; c.lineWidth = 6;
      for (const [x, y, a] of [[ox + 6, cy - 132, -.6], [ox + 36, cy - 140, 0], [ox + 66, cy - 128, .6]]) { c.save(); c.translate(x, y); c.rotate(a); c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -22); c.stroke(); c.restore(); }
    }
  } else {
    // 鹹酥雞：✕ 一手托著冒香味的紙袋、一手拿竹籤往嘴裡送；○ 封好的紙袋拎在手邊
    const bag = (x, y, open) => {
      c.fillStyle = '#fff'; c.strokeStyle = ink; c.lineWidth = 3; c.fillRect(x - 20, y - 30, 40, 50); c.strokeRect(x - 20, y - 30, 40, 50);
      c.fillStyle = '#d7192f'; c.fillRect(x - 20, y - 12, 40, 8);
      if (open) { c.fillStyle = '#d08a2c'; for (const [dx, dy] of [[-10, -34], [3, -37], [13, -32]]) { c.beginPath(); c.arc(x + dx, y + dy, 8, 0, Math.PI * 2); c.fill(); } }
      else { c.fillStyle = '#eee5d3'; c.fillRect(x - 20, y - 38, 40, 9); c.strokeRect(x - 20, y - 38, 40, 9); }
    };
    if (good) {
      person(cx - 10, cy, 1);
      c.strokeStyle = ink; c.lineWidth = 3; c.beginPath(); c.moveTo(cx + 5, cy + 8); c.lineTo(cx + 22, cy + 24); c.stroke();
      bag(cx + 26, cy + 52, false);
    } else {
      person(cx - 30, cy, 1);
      c.fillStyle = ink; c.save(); c.translate(cx - 22, cy - 40); c.rotate(-1.0); c.fillRect(0, -5, 42, 10); c.restore(); // 手臂舉到嘴邊
      c.strokeStyle = '#a77b3a'; c.lineWidth = 4; c.beginPath(); c.moveTo(cx + 2, cy - 72); c.lineTo(cx - 12, cy - 58); c.stroke(); // 竹籤
      c.fillStyle = '#d08a2c'; c.beginPath(); c.arc(cx - 12, cy - 70, 8, 0, Math.PI * 2); c.fill();
      bag(cx + 26, cy + 6, true);
      c.strokeStyle = '#d7192f'; c.lineWidth = 4; // 香味線
      for (const dx of [-10, 4, 18]) { c.beginPath(); for (let k = 0; k <= 30; k++) { const y = cy - 36 - k * 2, x = cx + 26 + dx + 5 * Math.sin(k / 4); k ? c.lineTo(x, y) : c.moveTo(x, y); } c.stroke(); }
    }
  }
}
function arrow(c, x0, y0, x1, y1, color) {
  c.strokeStyle = c.fillStyle = color; c.lineWidth = 8; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1 - 14, y1); c.stroke();
  c.beginPath(); c.moveTo(x1, y1); c.lineTo(x1 - 20, y1 - 14); c.lineTo(x1 - 20, y1 + 14); c.fill();
}

// 正 tally: strokes 1 top bar, 2 centre post, 3 middle stub, 4 left post, 5 base.
function zheng(c, x, y, n, size = 34) {
  const s = size, strokes = [[0, 0, s, 0], [s / 2, 0, s / 2, s], [s / 2, s / 2, s * .9, s / 2], [s * .15, s * .45, s * .15, s], [0, s, s, s]];
  let drawn = 0;
  while (drawn < n) {
    for (let k = 0; k < 5 && drawn < n; k++, drawn++) { const [a, b, cc, d] = strokes[k]; c.beginPath(); c.moveTo(x + a, y + b); c.lineTo(x + cc, y + d); c.stroke(); }
    x += s + 14;
  }
}
// 《捷運搗蛋鬼》的觀察板：四欄正字（撞人、卡門、吃雞、失誤）。撞人最多一百多人，所以正字會換行。
function drawPrankBoard(tex, bumps, eats, fails, blocks = 0) {
  const c = tex.getContext(), w = 1024, h = 256, font = '"PingFang TC","Noto Sans TC",sans-serif';
  c.fillStyle = '#f7f7f4'; c.fillRect(0, 0, w, h);
  c.strokeStyle = '#c8c8c4'; c.lineWidth = 3; c.beginPath(); for (const x of [436, 596, 812]) { c.moveTo(x, 16); c.lineTo(x, h - 16); } c.stroke();
  c.textAlign = 'left'; c.textBaseline = 'middle'; c.lineCap = 'round';
  const wrapped = (x0, y0, n, size, perRow, color, pitchY) => { c.strokeStyle = color; c.lineWidth = 5; for (let row = 0; n > 0; row++, n -= perRow * 5) zheng(c, x0, y0 + row * pitchY, Math.min(n, perRow * 5), size); };
  for (const [label, x, color, n, note] of [['撞人', 20, '#1d3f8f', bumps, '每人一次'], ['卡門', 452, '#1d3f8f', blocks, '每人 +25'], ['吃雞', 616, '#1d3f8f', eats, '30 秒一口'], ['失誤', 832, '#b3141f', fails, '3 次請下車']]) {
    c.fillStyle = color; c.font = `bold 26px ${font}`; c.fillText(label, x, 24);
    c.fillStyle = '#999'; c.font = `18px ${font}`; c.fillText(note, x + 64, 25);
  }
  wrapped(20, 50, Math.min(bumps, 250), 26, 10, '#1d3f8f', 41);
  wrapped(452, 50, Math.min(blocks, 75), 26, 3, '#1d3f8f', 41);
  wrapped(616, 54, Math.min(eats, 40), 30, 4, '#1d3f8f', 46);
  wrapped(832, 70, Math.min(fails, 5), 44, 1, '#c0141f', 60);
  tex.update();
}
function drawBoard(tex, caught, wrong, white) {
  const c = tex.getContext(), w = 1024, h = 256;
  c.fillStyle = '#f7f7f4'; c.fillRect(0, 0, w, h);
  c.strokeStyle = '#c8c8c4'; c.lineWidth = 3; c.beginPath(); c.moveTo(600, 16); c.lineTo(600, h - 16); c.stroke();
  c.fillStyle = '#1d3f8f'; c.font = 'bold 26px "PingFang TC","Noto Sans TC",sans-serif'; c.textBaseline = 'middle';
  c.fillText('抓到了', 20, 24); c.fillStyle = '#b3141f'; c.fillText('你的失誤', 620, 24);
  const rows = [['背包不手提', 'backpack'], ['外放短劇', 'drama'], ['死守門口', 'door'], ['吃鹹酥雞', 'gum'], ['讓座俠', 'yield']];
  c.lineCap = 'round';
  rows.forEach(([label, key], i) => { // five rows, 41 px apart, between the header (y 24) and the bottom edge
    const y = 60 + i * 41; c.fillStyle = '#222'; c.font = '23px "PingFang TC","Noto Sans TC",sans-serif'; c.fillText(label, 20, y);
    c.strokeStyle = '#1d3f8f'; c.lineWidth = 5; zheng(c, 170, y - 13, caught[key] || 0, 26);
  });
  [['打錯人', wrong, 3, 84], ['喂錯人', white, 6, 164]].forEach(([label, n, max, y]) => {
    c.fillStyle = '#222'; c.font = '24px "PingFang TC","Noto Sans TC",sans-serif'; c.fillText(label, 620, y); c.fillStyle = '#888'; c.fillText('/' + max, 960, y);
    c.strokeStyle = '#c0141f'; c.lineWidth = 5; zheng(c, 720, y - 16, Math.min(n, max + 1), 30);
  });
  c.fillStyle = '#999'; c.font = '18px "PingFang TC","Noto Sans TC",sans-serif'; c.fillText('寫滿就會被 PO 上脆', 620, 226);
  tex.update();
}
