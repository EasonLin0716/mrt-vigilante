// 組裝：建立 game（src/core）與畫面（src/view），每幀 game.step(dt × speed)，把狀態同步到車廂、人偶、操作、HUD、音訊與 DOM 疊層。
// URL：?seed= ?speed= ?nolock=1（免 Pointer Lock、失焦不暫停）?debug=1（違規者標記、角落 state）?touch=1（強制手機操作）。
// 自動化測試：debug 或 nolock 時 window.__mrt = { game（getter，重開後換新）, state, freeze(b), start(), restart(seed), controls, car, people, screens }。

import { createGame } from './core/game.js';
import { STATIONS } from './core/stations.js';
import { createCar } from './view/car.js';
import { createPeopleView } from './view/people.js';
import { createControls } from './view/controls.js';
import { createHud } from './view/hud.js';
import { createAudio } from './view/audio.js';
import { createScreens } from './view/screens.js';

const B = window.BABYLON, q = new URLSearchParams(location.search);
const nolock = q.get('nolock') === '1', debug = q.get('debug') === '1';
const touchParam = q.get('touch') === '1' ? true : undefined;
const speed = Math.max(0, Number(q.get('speed')) || 1);
const baseSeed = q.has('seed') ? Number(q.get('seed')) | 0 : (Math.random() * 1e9) | 0;
const START = { x: 0, z: -9.6, yaw: 0, pitch: 0 };
const CRUISE = 16, SEG = 19.2, ANNOUNCE_AT = SEG - 15;
const SHOUTS = ['你神經病喔！', '你有病喔？', '打屁喔！', '我要報警了！', '你誰啊？！', '莫名其妙欸！'];

const canvas = document.getElementById('scene');
const engine = new B.Engine(canvas, true, { stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' }, false);
engine.setHardwareScalingLevel(1 / Math.min(devicePixelRatio || 1, 1.5));
const scene = new B.Scene(engine);
scene.skipPointerMovePicking = true;

const car = createCar(B, scene);
const people = createPeopleView(B, scene); // ?people=legacy → 舊程序人偶；glTF 載入失敗也會自動換回
const audio = createAudio({ base: './audio' });
const screens = createScreens({ stations: STATIONS });
let game = null;
const isPassenger = id => typeof id === 'number';
const controls = createControls(B, scene, canvas, {
  colliders: car.colliders, nolock, touch: touchParam, pickPredicate: people.pickPredicate, start: START,
  // Core aisle spots are 0.8 m apart; a small radius leaves a squeeze gap (crowding slows you via moveSpeedFactor).
  obstacles: () => game ? game.passengers.filter(p => !p.seated && Math.abs(p.pos.x) < 1.4).map(p => ({ x: p.pos.x, z: p.pos.z, r: .1 })) : [],
});
const touchRoot = document.getElementById('touch');
let hud = createHud(document.getElementById('hud'), { touch: controls.isTouch });

// ---------- game lifecycle ----------
let mode = 'title'; // title | play | paused | ended
let frozen = false, run = 0, view = null;

function newGame(seed) {
  people.sync([], 0); audio.stopAll();
  game = createGame({ seed });
  hud = createHud(document.getElementById('hud'), { touch: controls.isTouch });
  controls.setPlayer({ ...START });
  view = { seed, tallyKey: '', light: '', announced: -1, shake: 0, shouts: new Map(), endAt: null, audioT: 0, slapReady: null, tapReady: null };
  syncCar(game.state);
}

function setMode(m) {
  mode = m;
  controls.setPaused(m !== 'play');
  audio.setPaused(m === 'paused');
  if (controls.isTouch) touchRoot.hidden = m !== 'play';
}

function start() {
  if (controls.isPortrait()) return;
  audio.unlock();
  screens.hide();
  setMode('play');
  controls.lock();
}
function restart(seed = baseSeed + (++run)) { newGame(seed); start(); }

function pause() {
  if (mode !== 'play') return;
  setMode('paused');
  screens.showPause(resume, controls.isTouch);
}
function resume() {
  if (mode !== 'paused') return;
  if (controls.isPortrait()) { screens.showPause(resume, controls.isTouch); return; }
  screens.hide(); setMode('play'); controls.lock();
}

function finish() {
  setMode('ended');
  audio.stopAll();
  if (document.pointerLockElement) document.exitPointerLock();
  const st = game.state, res = game.results();
  const info = { bonus: Math.max(0, Math.round((res.score - 100 * res.caught + 150 * res.wrongSlaps) / 50)), station: st.station };
  if (res.ending === 'normal') screens.showResults(res, info, () => restart());
  else screens.showEnding(res.ending, res, info, () => restart());
}

controls.onPause(pause);
controls.onTap(hit => { if (mode === 'play' && hit && isPassenger(hit.id)) game.tap(hit.id, hit.distance); });
controls.onSlap(() => { if (mode === 'play') game.slap(); });

// ---------- per-frame sync ----------
function sceneryOf(st) {
  const i = st.phase === 'run' ? (st.segT < SEG / 2 ? st.stationIndex : st.nextStation) : st.stationIndex;
  if (i >= 20) return 'river'; // R23 起河岸與紅樹林（含 R27→R28）
  return { underground: 'tunnel', elevated: 'city', ground: 'river' }[STATIONS[i]?.structure] || 'tunnel';
}
function trainSpeed(st) { return st.phase === 'run' ? CRUISE * Math.max(0, Math.min(1, st.segT / 4, (SEG - st.segT) / 4)) : 0; }

function syncCar(st) {
  const dwell = st.phase === 'dwell';
  const shown = dwell ? STATIONS[st.stationIndex] : STATIONS[st.nextStation] || STATIONS[st.stationIndex];
  const side = dwell ? st.doorSide : st.nextDoorSide;
  car.setLed(`${dwell ? '本站' : '下一站'} ${shown.code} ${shown.name}`, side, `${dwell ? 'This is' : 'Next'} ${shown.code} ${shown.en}`);
  if (st.light !== view.light) { view.light = st.light; car.setLight(st.light); }
  const dt = st.dwellT, open = !dwell ? 0 : dt < .3 ? dt / .3 : dt > 4.5 ? Math.max(0, (5 - dt) / .5) : 1;
  car.setDoors(dwell ? st.doorSide : null, open);
  car.setPlatform(dwell ? st.doorSide : null, dwell ? STATIONS[st.stationIndex] : null);
  car.setScenery(sceneryOf(st));
  car.setSpeed(trainSpeed(st));
  const key = JSON.stringify([st.caught, st.wrongSlaps, st.whiteTaps]);
  if (key !== view.tallyKey) { view.tallyKey = key; car.setTally(st); }
}

// Waiting figures on the platform (view-only; string ids so they can't be tapped).
const WAITERS = [[-9.6, 2.05], [-5.1, 2.12], [-.4, 2.05], [4.9, 2.1], [9.8, 2.08]];
function platformExtras(st) {
  if (st.phase !== 'dwell' || !st.doorSide) return [];
  const s = st.doorSide === 'L' ? -1 : 1, seed = st.stationIndex;
  return WAITERS.filter((_, i) => (seed + i) % 5 !== 0).map(([z, x], i) => ({
    id: `w${i}`, outfit: (seed * 3 + i) % 10, kind: 'normal', vtype: null, pos: { x: s * x, z }, heading: s < 0 ? Math.PI / 2 : -Math.PI / 2,
    seated: false, turned: false, slapped: false, corrected: false, look: { phone: i % 2 ? 'quiet' : null },
  }));
}

const tmpV = new B.Vector3();
function project(pos) {
  const w = engine.getRenderWidth(), h = engine.getRenderHeight();
  const p = B.Vector3.Project(pos, B.Matrix.IdentityReadOnly, scene.getTransformMatrix(), controls.camera.viewport.toGlobal(w, h));
  if (p.z < 0 || p.z > 1) return null;
  return { x: p.x * canvas.clientWidth / w, y: p.y * canvas.clientHeight / h };
}
function headPos(id, up = .38) {
  const r = people.rigOf(id); if (!r) return null;
  r.head.computeWorldMatrix(true); tmpV.copyFrom(r.head.getAbsolutePosition()); tmpV.y += up; return tmpV;
}

function handleEvents(st) {
  for (const e of game.drainEvents()) {
    switch (e.type) {
      case 'windowOpen': hud.showSlapHintOnce(); break;
      case 'slapOk':
        hud.float('+100', 'good'); if (e.bonus) hud.float('眼明手快 +' + e.bonus, 'bonus');
        audio.slap(); screens.slapFx(true); break;
      case 'slapWrong': {
        hud.float('−150', 'bad'); audio.slap(); screens.slapFx(false);
        setTimeout(() => audio.tsk(), 260);
        view.shake = .45;
        view.shouts.set(e.id, { text: SHOUTS[(Math.random() * SHOUTS.length) | 0], until: performance.now() + 2200 });
        const tgt = game.passengers.find(p => p.id === e.id);
        if (tgt) for (const p of game.passengers) if (p.id !== e.id && Math.hypot(p.pos.x - tgt.pos.x, p.pos.z - tgt.pos.z) < 3.5) people.glare(p.id, 2);
        break;
      }
      case 'whiteTap': audio.tsk(); view.shake = .3; break;
      case 'doorOpen': audio.ding(); break;
      case 'doorClose': audio.doorWarning(); break;
      case 'ending': view.endAt = performance.now() + (e.ending === 'normal' ? 900 : 1700); break;
    }
  }
  // announcement ~15 s before arrival
  if (st.phase === 'run' && st.segT >= ANNOUNCE_AT && view.announced !== st.segmentIndex && STATIONS[st.nextStation]) {
    view.announced = st.segmentIndex; audio.announce(STATIONS[st.nextStation].code);
  }
}

function syncLabels(st, list) {
  const now = performance.now();
  for (const [id, s] of view.shouts) {
    if (now > s.until) { view.shouts.delete(id); continue; }
    const p = headPos(id, .45), sp = p && project(p);
    if (sp) screens.label('shout' + id, s.text, 'shout').style.transform = `translate(${sp.x}px, ${sp.y}px) translate(-50%, -100%)`;
  }
  if (debug) for (const p of list) {
    if (p.kind !== 'violator') continue;
    const hp = headPos(p.id, .3), sp = hp && project(hp);
    if (!sp) continue;
    const on = isViolatingNow(p, st);
    const el = screens.label('v' + p.id, `${p.vtype}${p.corrected ? ' ✓' : on ? ' !' : ''}`, 'vmark' + (p.corrected ? ' done' : on ? ' on' : ''));
    el.style.transform = `translate(${sp.x}px, ${sp.y}px) translate(-50%, -100%)`;
  }
  screens.sweepLabels();
}
// Debug only: whether p is in one of its no-catch violation intervals right now (approximate for door/backpack after catches).
function isViolatingNow(p, st) { return !p.corrected && (p.intervals || []).some(([a, b]) => st.time >= a && st.time < b); }

// ---------- frame loop ----------
const inst = debug ? new B.SceneInstrumentation(scene) : null;
let debugT = 0;
newGame(baseSeed);

engine.runRenderLoop(() => {
  const dt = Math.min(engine.getDeltaTime() / 1000, .1);
  const playing = mode === 'play';
  if (playing && !frozen) game.step(dt * speed);
  const st = game.state;
  handleEvents(st);
  syncCar(st);
  const simDt = playing && !frozen ? dt * speed : 0;
  car.update(simDt);

  // player ↔ core
  const pl = controls.getPlayer();
  game.setPlayer({ x: pl.x, z: pl.z });
  controls.setSpeedFactor(game.moveSpeedFactor());
  controls.update(playing ? dt : 0);
  if (view.shake > 0) {
    view.shake = Math.max(0, view.shake - dt); const k = view.shake * .09, cam = controls.camera;
    cam.position.x += (Math.random() - .5) * k; cam.position.y += (Math.random() - .5) * k; // position-only: touching rotation.z makes Babylon bake pitch/yaw into upVector and the view stays tilted
  }

  const list = game.passengers.concat(platformExtras(st));
  people.sync(list, playing ? dt : 0, controls.getPlayer());

  // HUD
  const win = st.tapPhase === 'window';
  hud.setWindow(win ? st.windowLeft : null);
  if (view.slapReady !== win) { view.slapReady = win; controls.setSlapReady(win); }
  const tapReady = st.tapPhase === 'none';
  if (view.tapReady !== tapReady) { view.tapReady = tapReady; controls.setTapReady(tapReady); }
  if (playing) { const aim = controls.pick(); hud.setAim(!!aim && isPassenger(aim.id) && aim.distance <= game.config.tapDistance); }

  // audio
  if (audio.ready) {
    const cam = controls.camera;
    audio.setListener(cam.globalPosition, cam.getDirection(B.Axis.Z));
    const loud = [];
    if (playing) for (const p of game.passengers) if (p.look.phone === 'loud') {
      const r = people.rigOf(p.id); if (!r) continue; r.phone.computeWorldMatrix(true); const v = r.phone.getAbsolutePosition();
      loud.push({ id: p.id, pos: { x: v.x, y: v.y, z: v.z } });
    }
    audio.syncDrama(loud);
    if ((view.audioT -= dt) <= 0) { view.audioT = .2; audio.setSpeed(playing ? trainSpeed(st) : 0); }
  }

  syncLabels(st, game.passengers);
  scene.render();

  if (view.endAt && performance.now() >= view.endAt && mode !== 'ended') { view.endAt = null; finish(); }

  if (debug && (debugT += dt) > .25) {
    debugT = 0;
    const stn = STATIONS[st.stationIndex], nxt = STATIONS[st.nextStation];
    hud.setDebug(`${engine.getFps().toFixed(0)} FPS · ${inst.drawCallsCounter.current} draws · seed ${view.seed} · ×${speed}${frozen ? ' (frozen)' : ''}\n` +
      `t ${st.time.toFixed(1)} ${st.phase} ${stn?.code}${st.phase === 'run' && nxt ? '→' + nxt.code : ''} occ ${st.occupancy} ${st.light}\n` +
      `score ${st.score} wrong ${st.wrongSlaps} white ${st.whiteTaps} tap ${st.tapPhase}${st.tapTarget != null ? '#' + st.tapTarget : ''} ${mode}`);
  }
});
addEventListener('resize', () => engine.resize());
document.getElementById('loading').hidden = true;
if (controls.isTouch) touchRoot.hidden = true;
screens.showTitle(start, people.ready);

const api = {
  get game() { return game; }, get state() { return game.state; }, get mode() { return mode; },
  freeze(b = true) { frozen = !!b; }, start, restart, pause, resume,
  controls, car, people, screens, engine, scene,
};
if (debug || nolock) window.__mrt = api;
