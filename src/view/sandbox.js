// 灰盒展示：車廂 + 48 個假乘客 + 操作 + HUD，不接 src/core。拍肩會在 console 印出 id 與距離。
// 不匯出 API；window.__sandbox = { engine, scene, car, people, controls, hud, passengers } 方便除錯與自動測試。
// URL：?nolock=1（免 Pointer Lock、失焦不暫停）、?debug=1（FPS／draw calls／renderer）、?touch=1（強制顯示手機操作）。

import { createCar } from './car.js';
import { createPeopleView } from './people.js';
import { createControls } from './controls.js';
import { createHud } from './hud.js';

const B = window.BABYLON, q = new URLSearchParams(location.search);
const nolock = q.get('nolock') === '1', debug = q.get('debug') === '1';
const touch = q.get('touch') === '1' ? true : undefined;
const canvas = document.getElementById('scene');
const engine = new B.Engine(canvas, true, { stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' }, false);
engine.setHardwareScalingLevel(1 / Math.min(devicePixelRatio || 1, 1.5));
const scene = new B.Scene(engine);
scene.skipPointerMovePicking = true; scene.autoClear = true;

const car = createCar(B, scene);
const people = createPeopleView(B, scene); // ?people=legacy → 舊程序人偶

// ---------- fake passengers (ARCHITECTURE passenger shape) ----------
const P = [];
const add = (o) => { const p = { id: P.length + 1, kind: 'normal', vtype: null, heading: 0, seated: false, turned: false, slapped: false, corrected: false,
  ...o, look: { bag: null, phone: null, snack: null, talking: false, gesturing: false, blockingDoor: false, crossArms: false, steppedOut: false, dots: false, ...(o.look || {}) } }; P.push(p); return p; };
const face = (x, z, tx, tz) => Math.atan2(tx - x, tz - z);
// Showcase near the rear end, where the player starts looking down the car.
add({ pos: { x: .35, z: -8.2 }, heading: Math.PI, kind: 'violator', vtype: 'backpack', look: { bag: 'back' } });
add({ pos: { x: -.4, z: -7.2 }, heading: Math.PI * .8, kind: 'decoy', look: { bag: 'front' } });
add({ pos: { x: .55, z: -6.4 }, heading: -Math.PI / 2, kind: 'decoy', look: { bag: 'hand' } });
add({ pos: { x: -.5, z: -5.6 }, heading: Math.PI / 2, kind: 'violator', vtype: 'drama', look: { phone: 'loud' } });
add({ pos: { x: .5, z: -4.9 }, heading: -Math.PI / 2, kind: 'decoy', look: { phone: 'buds' } });
add({ pos: { x: -.35, z: -4.2 }, heading: Math.PI, kind: 'violator', vtype: 'gum', look: { snack: 'eat' } });
add({ pos: { x: .45, z: -3.6 }, heading: Math.PI * 1.2, kind: 'decoy', vtype: 'gum', look: { snack: 'carry', talking: true, gesturing: true } });
// 讓座俠：站在後端左側優先席前、彎腰指著坐著的人（看外觀用；泡泡只在遊戲裡畫）
add({ pos: { x: -.4, z: -9.0 }, heading: -Math.PI / 2, kind: 'violator', vtype: 'yield', look: { elder: true, nagging: true, talking: true } });
add({ pos: { x: -1.15, z: -9.3 }, heading: Math.PI / 2, seated: true, look: { phone: 'quiet', nagged: true } });
const blocker = add({ pos: { x: -1.1, z: -2.5 }, heading: -Math.PI / 2, kind: 'violator', vtype: 'door', door: 'L1', look: { crossArms: true } });
const watcher = add({ pos: { x: .2, z: -3.0 }, heading: 0, turned: true });
add({ pos: { x: -.3, z: -2.2 }, heading: Math.PI, look: { phone: 'quiet' } });
// Seated passengers: every other seat, some with phones, buds, a 鹹酥雞 eater, a talker and someone carrying a closed bag.
const seatLooks = [{ phone: 'quiet' }, {}, { phone: 'buds' }, { snack: 'eat' }, { talking: true }, { bag: 'front' }, { snack: 'carry' }, { phone: 'quiet' }, { bag: 'hand' }, {}];
car.seats.filter((_, i) => i % 3 === 0).slice(0, 18).forEach((s, i) => add({ pos: { x: s.x, z: s.z }, heading: s.heading, seated: true, look: seatLooks[i % seatLooks.length] }));
// Fill the rest standing along the aisle and by the doors.
let k = 0;
while (P.length < 48) {
  const z = -1 + (k * 1.37) % 11.5, x = ((k * 7) % 5 - 2) * .26;
  add({ pos: { x, z }, heading: face(x, z, 0, k % 2 ? 11 : -11) + (k % 3 - 1) * .6, look: k % 4 === 0 ? { phone: 'quiet' } : k % 5 === 0 ? { bag: 'front' } : {} });
  k++;
}

const controls = createControls(B, scene, canvas, {
  colliders: car.colliders, nolock, touch, pickPredicate: people.pickPredicate,
  obstacles: () => P.filter(p => !p.seated).map(p => ({ x: p.pos.x, z: p.pos.z, r: .2 })),
  start: { x: 0, z: -9.8, yaw: 0 },
});
const hud = createHud(document.getElementById('hud'), { touch: controls.isTouch });

// ---------- a tiny stand-in for game rules: tap → turn → 2 s window → slap ----------
const tally = { caught: { backpack: 0, drama: 0, door: 0, gum: 0, yield: 0 }, wrongSlaps: 0, whiteTaps: 0 };
let target = null, phase = 'none', phaseT = 0, paused = false;
controls.onTap(hit => {
  console.log('[tap]', hit ? `id=${hit.id} distance=${hit.distance.toFixed(2)}m` : 'nothing under crosshair');
  if (!hit || hit.distance > 1.2 || phase !== 'none') return;
  target = P.find(p => p.id === hit.id); phase = 'turning'; phaseT = 0;
});
controls.onSlap(() => {
  if (phase !== 'window' || !target) return;
  const ok = target.kind === 'violator' && !target.corrected;
  target.slapped = true;
  hud.float(ok ? '+100' : '−150', ok ? 'good' : 'bad');
  if (ok) { tally.caught[target.vtype]++; const t = target; setTimeout(() => { t.corrected = true; fix(t); }, 700); }
  else tally.wrongSlaps++;
  car.setTally(tally); end();
});
function fix(p) { Object.assign(p.look, { bag: p.look.bag === 'back' ? 'hand' : p.look.bag, phone: p.look.phone === 'loud' ? 'buds' : p.look.phone, snack: p.look.snack ? 'carry' : null, crossArms: false, blockingDoor: false, dots: false, nagging: false, talking: p.vtype === 'yield' ? false : p.look.talking }); if (p.vtype === 'door') p.pos.x = -1.7; }
function end() { if (target) target.turned = target === watcher; target = null; phase = 'none'; hud.setWindow(null); controls.setSlapReady(false); controls.setTapReady(true); }
function stepRules(dt) {
  if (phase === 'turning') { phaseT += dt; if (phaseT >= .5) { target.turned = true; phase = 'window'; phaseT = 0; controls.setSlapReady(true); controls.setTapReady(false); hud.showSlapHintOnce(); } }
  else if (phase === 'window') { phaseT += dt; hud.setWindow(2 - phaseT); if (phaseT >= 2) { tally.whiteTaps++; car.setTally(tally); end(); } }
}

controls.onPause(() => { paused = true; controls.setPaused(true); const el = hud.setPaused(true); el?.addEventListener('click', resume); });
function resume() { if (controls.isPortrait()) return; paused = false; controls.setPaused(false); hud.setPaused(false); controls.lock(); }

// ---------- a looping fake timetable: 14 s running, 5 s at a station ----------
const STATIONS = [['R04', '信義安和', 'L'], ['R05', '大安', 'L'], ['R07', '東門', 'R'], ['R10', '台北車站', 'L'], ['R14', '圓山', 'L'], ['R16', '士林', 'L'], ['R23', '復興崗', 'R'], ['R27', '紅樹林', 'R']];
let clock = 0, stop = 0;
const lightFor = n => n >= 36 ? 'r' : n >= 24 ? 'o' : n >= 12 ? 'y' : 'g';
function stepTimetable(dt) {
  clock += dt;
  const cycle = 19, t = clock % cycle, idx = Math.floor(clock / cycle) % STATIONS.length;
  if (idx !== stop) { stop = idx; }
  const [code, name, side] = STATIONS[stop];
  const running = t < 14;
  car.setSpeed(running ? Math.min(t, 14 - t, 4) / 4 * 16 : 0);
  const dwell = t - 14, open = running ? 0 : dwell < .3 ? dwell / .3 : dwell > 4.5 ? (5 - dwell) / .5 : 1;
  car.setDoors(running ? null : side, open);
  blocker.look.dots = blocker.look.blockingDoor = !running && dwell > .3 && dwell < 5 && side === 'L' && !blocker.corrected;
  if (Math.floor(clock * 10) % 10 === 0) {
    car.setLed(`下一站 ${code} ${name}`, side);
    car.setScenery(stop < 4 ? 'tunnel' : stop < 6 ? 'city' : 'river');
  }
}
const occupancy = P.length;
car.setLight(lightFor(occupancy));
car.setLed(`下一站 ${STATIONS[0][0]} ${STATIONS[0][1]}`, STATIONS[0][2]);

// ---------- frame loop ----------
const inst = debug ? new B.SceneInstrumentation(scene) : null;
const gl = engine._gl, dbg = gl?.getExtension('WEBGL_debug_renderer_info');
const renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : engine.getGlInfo?.().renderer;
let debugT = 0;
engine.runRenderLoop(() => {
  const dt = Math.min(engine.getDeltaTime() / 1000, .1);
  if (!paused) {
    stepTimetable(dt); stepRules(dt);
    controls.setSpeedFactor(occupancy >= 36 ? .35 : occupancy >= 24 ? .6 : 1);
    controls.update(dt); car.update(dt);
    people.sync(P, dt, controls.getPlayer());
    const aim = controls.pick(); hud.setAim(aim && aim.distance <= 1.2);
  } else { controls.update(0); people.sync(P, 0, controls.getPlayer()); }
  scene.render();
  if (debug && (debugT += dt) > .5) { debugT = 0; hud.setDebug(`${engine.getFps().toFixed(0)} FPS · ${inst.drawCallsCounter.current} draws · ${people.stats().active} 人\n${renderer}`); }
});
addEventListener('resize', () => engine.resize());
document.getElementById('loading').hidden = true;
if (!nolock && !controls.isTouch) { const el = hud.setPaused(true, '點擊畫面開始（滑鼠控制視角）'); paused = true; controls.setPaused(true); el.addEventListener('click', resume); }

window.__sandbox = { engine, scene, car, people, controls, hud, passengers: P, renderer };
