// 乘客模型打包（離線工具，不進遊戲執行期、不在 deploy 清單內）。
// 來源：Quaternius「Ultimate Modular Men / Women Pack」(CC0)，見 assets/people/LICENSE.md（含下載網址與 sha256）。
// 每個角色輸出一個 GLB：
//   - 原檔四個 mesh（Head/Body/Legs/Feet）×多個材質 → 合成一個 primitive、一副骨架（四個 skin 的關節與 inverse bind 完全相同）。
//   - 手指關節刪除，權重併回 Hand.L/R（49/51 根 → 21 根），手機上每人骨頭少一半以上。
//     刪除前先把手指擺成放鬆微握（併攏、逐節彎曲、拇指內收）並把整隻手以手腕為中心縮到 0.86 倍，烘進綁定網格（gripPose）：
//     執行期零成本，拿手機、提袋、垂手、交叉手臂都用同一個握姿。
//   - 每個頂點的材質槽位寫在 TEXCOORD_0.u（見 S），執行期依槽位上 vertex color，所有人共用一個材質。
//   - TEXCOORD_0 只裝槽位、沒有貼圖：prune 必須 keepAttributes，否則會被當成沒用到而刪掉。
//   - 原檔是 flat shading（每個角一個頂點），先去法線焊接、meshoptimizer 減面，再拆回 flat 並重算法線。
// 用法（依賴裝在 repo 外）：
//   mkdir -p /tmp/mrt-tools && cd /tmp/mrt-tools && npm i @gltf-transform/core@4.2.1 @gltf-transform/functions@4.2.1 meshoptimizer@0.22.0 gl-matrix@3.4.3
//   cp <repo>/tools/build-people.mjs /tmp/mrt-tools/ && node /tmp/mrt-tools/build-people.mjs <下載的 glb 目錄> <repo>/assets/people
import { NodeIO } from '@gltf-transform/core';
import { weld, unweld, normals, prune, dedup } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { mat4, vec3 } from 'gl-matrix';

const [srcDir, outDir] = process.argv.slice(2);
// slot ids (keep in sync with SLOT in src/view/person-models-gltf.js)
const S = { skin: 0, top: 1, bottom: 2, shoes: 3, hair: 4, eyes: 5, detail: 6, shirt: 7, brows: 9, sole: 10, skinDark: 11 };
// "<part>:<material>" → slot, per source file (material names are colour names and differ per character); 'Skin' is always skin
const BODIES = {
  m_casual: ['modular_men_Casual.glb', { 'Body:Purple': S.top, 'Feet:Purple': S.shoes, 'Feet:White': S.sole, 'Head:Eyebrows': S.brows, 'Head:Eye': S.eyes, 'Head:Hair': S.hair, 'Legs:LightBlue': S.bottom }],
  m_casual2: ['modular_men_Casual2.glb', { 'Body:LightBrown': S.top, 'Legs:LightBlue': S.bottom, 'Head:Skin_Darker': S.skinDark, 'Head:Eyebrows': S.brows, 'Head:Eye': S.eyes, 'Head:Hair': S.hair, 'Feet:White': S.sole, 'Feet:Red_Dark': S.shoes }],
  m_suit: ['modular_men_Suit.glb', { 'Legs:Suit': S.bottom, 'Body:Suit': S.top, 'Body:White': S.shirt, 'Body:Tie': S.detail, 'Head:Hair': S.hair, 'Head:Eyebrows': S.brows, 'Head:Eye': S.eyes, 'Feet:Black': S.shoes }],
  w_casual: ['modular_women_Casual.glb', { 'Body:White': S.top, 'Feet:Grey': S.shoes, 'Head:Hair_Blond': S.hair, 'Head:Hair_Brown': S.brows, 'Head:Brown': S.eyes, 'Legs:Orange': S.bottom }],
  w_formal: ['modular_women_Formal.glb', { 'Body:LimeGreen': S.top, 'Body:Gold': S.detail, 'Legs:LimeGreen': S.top, 'Feet:Red': S.shoes, 'Head:Red': S.hair, 'Head:Brown': S.eyes }],
  w_suit: ['modular_women_Suit.glb', { 'Body:Black': S.top, 'Body:White': S.shirt, 'Feet:Black': S.shoes, 'Legs:Black': S.bottom, 'Head:Hair_Blond': S.hair, 'Head:Hair_Brown': S.brows, 'Head:Brown': S.eyes }],
};
const TARGET = { body: 1250, hair: 420 }; // triangles per character after simplification
const FINGER = /^(Index|Middle|Ring|Pinky|Thumb)\d\.(L|R)$/;

// Relaxed grip baked into the bind mesh: the finger joints are dropped, so their pose is fixed here once.
// Fingers close their rest-pose spread and curl towards the palm (a loose "C" that reads as holding a phone,
// a bag handle, or just a relaxed hand); the thumb bends in to oppose them. Angles per joint from the knuckle;
// the index curls a little less and the ring/pinky a little more, as in a real resting hand. The source hands
// are oversized (~15 % longer than the body proportions suggest), so the whole hand also shrinks about the wrist.
const CURL = { finger: [30, 46, 24], thumb: [6, 18, 18] }, CURL_K = { Index: .8, Middle: 1, Ring: 1.12, Pinky: 1.22, Thumb: 1 };
const SPREAD_KEEP = .1, HAND_SCALE = .86, DEG = Math.PI / 180;
function gripPose(joints, names, ibm) {
  const world = joints.map(j => mat4.clone(j.getWorldMatrix())), posed = world.map(m => mat4.clone(m));
  const pos = m => [m[12], m[13], m[14]], sub = (a, b) => vec3.sub([], a, b), norm = a => vec3.normalize([], a);
  const at = n => names.indexOf(n), kids = i => joints.map((j, k) => k).filter(k => joints[k].getParentNode() === joints[i]);
  const below = i => { const out = [i]; for (const k of kids(i)) out.push(...below(k)); return out; };
  const about = (i, f) => { // transform joint i and everything under it by f, about joint i's position
    const p = pos(posed[i]), M = mat4.create();
    mat4.translate(M, M, p); f(M); mat4.translate(M, M, vec3.negate([], p));
    for (const k of below(i)) mat4.multiply(posed[k], M, posed[k]);
  };
  const turn = (i, axis, angle) => about(i, M => mat4.rotate(M, M, angle, axis));
  for (const s of ['L', 'R']) {
    const hand = at(`Hand.${s}`), roots = kids(hand), first = f => roots.find(k => names[k].startsWith(f));
    about(hand, M => mat4.scale(M, M, [HAND_SCALE, HAND_SCALE, HAND_SCALE]));
    const knuckle = f => pos(world[first(f)]), H = pos(world[hand]);
    let n = norm(vec3.cross([], sub(knuckle('Index'), H), sub(knuckle('Pinky'), H)));
    if (n[1] > 0) vec3.negate(n, n); // T-pose palms face down
    const dir = i => { const c = kids(i)[0]; return norm(sub(pos(posed[c]), pos(posed[i]))); };
    const mid = dir(first('Middle'));
    for (const r of roots) {
      const thumb = names[r].startsWith('Thumb');
      if (!thumb) { // close the spread: swing the finger about the palm normal towards the middle finger
        const f = dir(r), flat = v => norm(vec3.scaleAndAdd([], v, n, -vec3.dot(v, n)));
        const a = flat(f), b = flat(mid), ang = Math.atan2(vec3.dot(vec3.cross([], a, b), n), vec3.dot(a, b));
        turn(r, n, ang * (1 - SPREAD_KEEP));
      }
      const table = thumb ? CURL.thumb : CURL.finger, extra = CURL_K[names[r].replace(/\d.*$/, '')];
      for (let i = r, prev = hand, depth = 0; i != null && depth < 3; prev = i, i = kids(i)[0], depth++) {
        const f = kids(i).length ? dir(i) : norm(sub(pos(posed[i]), pos(posed[prev]))); // last segment: follow its parent's line
        turn(i, norm(vec3.cross([], f, n)), table[depth] * extra * DEG); // f × n: a positive turn swings f towards the palm
      }
    }
  }
  // skinning matrices (joint world × inverse bind) at rest and posed; vertices are rebuilt in bind space
  const skinM = (W, i) => mat4.multiply(mat4.create(), W[i], ibm.subarray(i * 16, i * 16 + 16));
  const rest = names.map((_, i) => skinM(world, i)), pose = names.map((_, i) => skinM(posed, i));
  const restInv = mat4.invert(mat4.create(), rest[0]);
  for (const m of rest) for (let i = 0; i < 16; i++) if (Math.abs(m[i] - rest[0][i]) > 1e-3 * Math.max(1, Math.abs(rest[0][i]))) throw new Error('rest pose is not the bind pose');
  const moved = names.map(n => FINGER.test(n) || /^Hand\./.test(n));
  return (v, j, w) => {
    if (![0, 1, 2, 3].some(k => w[k] > 0 && moved[j[k]])) return v;
    const out = [0, 0, 0];
    for (let k = 0; k < 4; k++) if (w[k] > 0) vec3.scaleAndAdd(out, out, vec3.transformMat4([], v, pose[j[k]]), w[k]);
    const sum = w[0] + w[1] + w[2] + w[3];
    return vec3.transformMat4(out, vec3.scale(out, out, 1 / sum), restInv);
  };
}

const io = new NodeIO();
await MeshoptSimplifier.ready;
const report = {};

for (const [id, [file, slots]] of Object.entries(BODIES)) {
  const doc = await io.read(`${srcDir}/${file}`), root = doc.getRoot(), buffer = root.listBuffers()[0];
  const skins = root.listSkins(), skin = skins[0], joints = skin.listJoints(), names = joints.map(j => j.getName());
  const ibm = skin.getInverseBindMatrices().getArray();
  // Each part's bind space differs from the first skin's by one constant transform (~1 mm); move its vertices into the first one's.
  const inv0 = mat4.invert(mat4.create(), ibm.subarray(0, 16)), toBase = new Map();
  for (const s of skins) {
    if (s.listJoints().map(j => j.getName()).join() !== names.join()) throw new Error(`${file}: skins differ in joints`);
    const a = s.getInverseBindMatrices().getArray(), X = mat4.multiply(mat4.create(), inv0, a.subarray(0, 16));
    for (let j = 1; j < names.length; j++) { const Xj = mat4.multiply(mat4.create(), mat4.invert(mat4.create(), ibm.subarray(j * 16, j * 16 + 16)), a.subarray(j * 16, j * 16 + 16));
      for (let i = 0; i < 16; i++) if (Math.abs(Xj[i] - X[i]) > 1e-5) throw new Error(`${file}: bind spaces differ by more than a constant`); }
    toBase.set(s, X);
  }
  const grip = gripPose(joints, names, ibm);
  // finger joint → owning Hand joint; core joints keep their order
  const core = names.filter(n => !FINGER.test(n)), coreIndex = new Map(core.map((n, i) => [n, i]));
  const remap = names.map(n => coreIndex.get(FINGER.test(n) ? `Hand.${n.slice(-1)}` : n));
  if (remap.some(v => v == null)) throw new Error(`${file}: joint without a core owner`);

  const parts = { body: { P: [], J: [], W: [], U: [], I: [] }, hair: { P: [], J: [], W: [], U: [], I: [] } };
  const used = new Set();
  for (const node of root.listNodes()) {
    const mesh = node.getMesh(); if (!mesh) continue;
    const part = mesh.getName().split('_').pop(); // Head | Body | Legs | Feet
    const X = toBase.get(node.getSkin());
    for (const p of mesh.listPrimitives()) {
      const mat = p.getMaterial().getName(), key = `${part}:${mat}`;
      const slot = mat === 'Skin' ? S.skin : slots[key];
      if (slot == null) throw new Error(`${file}: no slot for ${key}`);
      used.add(key);
      const d = parts[slot === S.hair ? 'hair' : 'body'], offset = d.P.length / 3;
      const P = p.getAttribute('POSITION'), J = p.getAttribute('JOINTS_0'), W = p.getAttribute('WEIGHTS_0');
      for (let i = 0; i < P.getCount(); i++) {
        const j = J.getElement(i, []), w = W.getElement(i, []), acc = new Map();
        d.P.push(...grip(vec3.transformMat4([0, 0, 0], P.getElement(i, []), X), j, w));
        for (let k = 0; k < 4; k++) if (w[k] > 0) acc.set(remap[j[k]], (acc.get(remap[j[k]]) || 0) + w[k]);
        const e = [...acc].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = e.reduce((s, [, v]) => s + v, 0) || 1;
        for (let k = 0; k < 4; k++) { d.J.push(e[k] ? e[k][0] : 0); d.W.push(e[k] ? e[k][1] / sum : 0); }
        d.U.push(slot, 0);
      }
      for (const v of p.getIndices().getArray()) d.I.push(v + offset);
    }
  }
  // new skin over the core joints only
  const coreNodes = core.map(n => joints[names.indexOf(n)]);
  const coreIbm = new Float32Array(core.length * 16);
  core.forEach((n, i) => coreIbm.set(ibm.subarray(names.indexOf(n) * 16, names.indexOf(n) * 16 + 16), i * 16));
  const newSkin = doc.createSkin('people').setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(coreIbm).setBuffer(buffer));
  if (skin.getSkeleton()) newSkin.setSkeleton(skin.getSkeleton());
  for (const n of coreNodes) newSkin.addJoint(n);
  const material = doc.createMaterial('people').setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(0).setRoughnessFactor(1);
  const mesh = doc.createMesh(id);
  const acc = (type, arr, T) => doc.createAccessor().setType(type).setArray(new T(arr)).setBuffer(buffer);
  for (const [kind, d] of Object.entries(parts)) {
    if (!d.I.length) continue;
    const prim = doc.createPrimitive().setMaterial(material)
      .setAttribute('POSITION', acc('VEC3', d.P, Float32Array)).setAttribute('JOINTS_0', acc('VEC4', d.J, Uint16Array))
      .setAttribute('WEIGHTS_0', acc('VEC4', d.W, Float32Array)).setAttribute('TEXCOORD_0', acc('VEC2', d.U, Float32Array))
      .setIndices(acc('SCALAR', d.I, Uint32Array));
    prim.setExtras({ kind });
    mesh.addPrimitive(prim);
  }
  // drop the old meshes, skins, materials and finger joints; the merged mesh hangs off the scene root
  const sceneRoot = root.listScenes()[0];
  for (const node of root.listNodes()) if (node.getMesh() && node.getMesh() !== mesh) node.dispose();
  for (const s of skins) s.dispose();
  for (const n of joints) if (FINGER.test(n.getName())) n.dispose();
  for (const a of root.listAnimations()) a.dispose();
  sceneRoot.addChild(doc.createNode(id).setMesh(mesh).setSkin(newSkin));

  await doc.transform(weld());
  const tris = {};
  let total = 0;
  for (const prim of mesh.listPrimitives()) {
    const { kind } = prim.getExtras(), idx = prim.getIndices().getArray(), pos = prim.getAttribute('POSITION').getArray();
    const before = idx.length / 3, target = TARGET[kind];
    let out = idx;
    if (before > target) [out] = MeshoptSimplifier.simplify(new Uint32Array(idx), pos, 3, target * 3, 0.03, []);
    prim.getIndices().setArray(new Uint32Array(out));
    prim.setExtras({});
    tris[kind] = `${before} -> ${out.length / 3}`; total += out.length / 3;
  }
  // one primitive (one draw call) per body: append the hair to the body
  const [a, b] = mesh.listPrimitives();
  if (b) {
    const n = a.getAttribute('POSITION').getCount();
    for (const sem of ['POSITION', 'JOINTS_0', 'WEIGHTS_0', 'TEXCOORD_0']) {
      const A = a.getAttribute(sem), Bv = b.getAttribute(sem), C = A.getArray().constructor;
      const arr = new C(A.getArray().length + Bv.getArray().length); arr.set(A.getArray()); arr.set(Bv.getArray(), A.getArray().length); A.setArray(arr);
    }
    const ia = a.getIndices().getArray(), ib = b.getIndices().getArray(), ii = new Uint32Array(ia.length + ib.length);
    ii.set(ia); ii.set(Array.from(ib, v => v + n), ia.length); a.getIndices().setArray(ii);
    b.dispose();
  }
  await doc.transform(unweld(), normals({ overwrite: true }), prune({ keepAttributes: true }), dedup());
  await io.write(`${outDir}/${id}.glb`, doc);
  report[id] = { file, tris, total, joints: core.length, unusedSlotKeys: Object.keys(slots).filter(k => !used.has(k)) };
}
console.log(JSON.stringify(report, null, 1));
