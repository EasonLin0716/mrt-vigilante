// 組裝：建立 game（src/core）與畫面（src/view），每幀 game.step(dt × speed × 子彈時間倍率)，把狀態同步到車廂、人偶、操作、HUD、音訊與 DOM 疊層。
// 喂選單（SPEC §6）：controls 回報「按住」→ 這裡開 callmenu、子彈時間（config.slowMo）→ 選了就 game.callOut()；4 s（真實時間）沒選自動取消。
// URL：?seed= ?route=short（短程版：101→東門）?speed= ?nolock=1（免 Pointer Lock、失焦不暫停）?debug=1（違規者標記、角落 state）?touch=1（強制手機操作）。
// 自動化測試：debug 或 nolock 時 window.__mrt = { game（getter，重開後換新）, state, menu（開著的選單 {id,…}|null）, timeScale, freeze(b), start(), restart(seed), controls, car, people, screens }。

import { createGame } from './core/game.js';
import { CONFIG } from './core/config.js';
import { STATIONS } from './core/stations.js';
import { arrivalTime } from './core/schedule.js';
import { createCar } from './view/car.js';
import { createPeopleView } from './view/people.js';
import { createControls } from './view/controls.js';
import { createHud } from './view/hud.js';
import { createAudio } from './view/audio.js';
import { createScreens } from './view/screens.js';
import { createCallMenu } from './view/callmenu.js';

// ---------- 關掉瀏覽器縮放 ----------
// 手機：viewport 已設 user-scalable=no、CSS touch-action，但 iOS Safari 不理會這兩者，改擋它的 gesture 事件與多指 touchmove。
// 桌機：Ctrl／⌘＋滾輪（含觸控板雙指縮放）與 Ctrl／⌘＋加、減、0。瀏覽器選單裡的縮放擋不到。
for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, e => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', e => { if (e.touches.length > 1 && e.cancelable && !e.target.closest?.('#touch, #scene')) e.preventDefault(); }, { passive: false });
addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) e.preventDefault(); }, { passive: false });
addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && ['Equal', 'Minus', 'Digit0', 'NumpadAdd', 'NumpadSubtract', 'Numpad0'].includes(e.code)) e.preventDefault();
});

const B = window.BABYLON, q = new URLSearchParams(location.search);
const nolock = q.get('nolock') === '1', debug = q.get('debug') === '1';
const touchParam = q.get('touch') === '1' ? true : undefined;
const speed = Math.max(0, Number(q.get('speed')) || 1);
const seedFixed = q.has('seed');
const baseSeed = q.has('seed') ? Number(q.get('seed')) | 0 : (Math.random() * 1e9) | 0;
const START = { x: 0, z: -9.6, yaw: 0, pitch: 0 };
const CRUISE = 16, SEG = 19.2, ANNOUNCE_AT = SEG - 15;
const SHOUTS = ['你神經病喔！', '你有病喔？', '打屁喔！', '我要報警了！', '你誰啊？！', '莫名其妙欸！'];
// 乘客對話泡泡（look.say，核心決定誰說哪句）：最多同時 SAY_MAX 個、只畫 SAY_RANGE 公尺內離玩家最近的
const SAY_MAX = 4, SAY_RANGE = 9;
const sayCache = new Map(); // 台詞 → 斷成兩行的 HTML，每句只算一次
const saySizes = new Map(); // 斷好行的台詞 → 量到的泡泡尺寸（未縮放）；字級隨螢幕高度的 media query 變，所以 resize 時清掉
addEventListener('resize', () => saySizes.clear());
function saySize(html, el) {
  let s = saySizes.get(html);
  if (!s) { s = { w: el.offsetWidth, h: el.offsetHeight }; if (s.w) saySizes.set(html, s); }
  return s;
}
function sayMarkup(text) {
  let html = sayCache.get(text);
  if (html) return html;
  const esc = t => t.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  let cut = -1;
  if (text.length > 9) { // 超過 9 字斷成兩行：挑最靠近中間的標點後面斷，沒有就從中間斷
    for (let i = 1; i < text.length - 1; i++) if ('，！？'.includes(text[i]) && (cut < 0 || Math.abs(i + 1 - text.length / 2) < Math.abs(cut - text.length / 2))) cut = i + 1;
    if (cut < 0) cut = Math.ceil(text.length / 2);
  }
  html = cut < 0 ? esc(text) : `${esc(text.slice(0, cut))}<br>${esc(text.slice(cut))}`;
  sayCache.set(text, html);
  return html;
}

const canvas = document.getElementById('scene');
const engine = new B.Engine(canvas, true, { stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' }, false);
engine.setHardwareScalingLevel(1 / Math.min(devicePixelRatio || 1, 1.5));
const scene = new B.Scene(engine);
scene.skipPointerMovePicking = true;

const car = createCar(B, scene);
const people = createPeopleView(B, scene); // ?people=legacy → 舊程序人偶；glTF 載入失敗也會自動換回
const audio = createAudio({ base: './audio' });
const screens = createScreens({ stations: STATIONS, shortEnd: CONFIG.shortEndStation,
  fullTime: arrivalTime(STATIONS.length - 1, CONFIG), shortTime: arrivalTime(CONFIG.shortEndStation, CONFIG) });
let game = null;
const isPassenger = id => typeof id === 'number';
const controls = createControls(B, scene, canvas, {
  colliders: car.colliders, nolock, touch: touchParam, pickPredicate: people.pickPredicate, start: START,
  // Core aisle spots are 0.8 m apart; a small radius leaves a squeeze gap (crowding slows you via moveSpeedFactor).
  obstacles: () => game ? game.passengers.filter(p => !p.seated && Math.abs(p.pos.x) < 1.4).map(p => ({ x: p.pos.x, z: p.pos.z, r: .1 })) : [],
});
const touchRoot = document.getElementById('touch');
let hud = createHud(document.getElementById('hud'), { touch: controls.isTouch });
const callMenu = createCallMenu({ options: CONFIG.callOutOptions, touch: controls.isTouch });

// ---------- game lifecycle ----------
let mode = 'title'; // title | play | paused | ended
let frozen = false, run = 0, view = null;
// 路線：full = 101→淡水（10 分鐘）；short = 101→東門（約 1.5 分鐘）。排程照全程產生，只是提早在東門結算。
let route = q.get('route') === 'short' ? 'short' : 'full';
const SHORT_MIN_VIOLATORS = 4; // 短程版隨機開局時，挑東門前至少有這麼多違規者成立的種子（?seed= 指定時照用）
function makeGame(seed) {
  if (route !== 'short') return createGame({ seed });
  const config = { endStation: CONFIG.shortEndStation };
  let g = null;
  for (let i = 0; i < (seedFixed ? 1 : 40); i++) {
    g = createGame({ seed: seed + i, config });
    const n = g.plan.passengers.filter(p => p.kind === 'violator' && (p.intervals || []).some(([a]) => a < g.duration)).length;
    if (n >= SHORT_MIN_VIOLATORS) break;
  }
  return g;
}

function newGame(seed) {
  people.sync([], 0); audio.stopAll();
  game = makeGame(seed);
  seed = game.seed;
  hud = createHud(document.getElementById('hud'), { touch: controls.isTouch });
  controls.setPlayer({ ...START });
  closeMenu();
  view = { seed, tallyKey: '', light: '', announced: -1, shake: 0, shouts: new Map(), endAt: null, audioT: 0, slapReady: null, callReady: null, menu: null, ts: 1 };
  syncCar(game.state);
}

function setMode(m) {
  mode = m;
  if (m !== 'play') closeMenu();
  controls.setPaused(m !== 'play');
  audio.setPaused(m === 'paused');
  if (controls.isTouch) touchRoot.hidden = m !== 'play';
  document.getElementById('labels').hidden = m !== 'play'; // 暫停、標題、結算與結局時不要讓泡泡浮在疊層上
}

function start(r) {
  if (controls.isPortrait()) return;
  if (r && r !== route) { route = r; newGame(view.seed); } // 標題選了另一條路線：重開一局（同一個起始種子）
  audio.unlock();
  screens.hide();
  setMode('play');
  controls.lock();
}
function restart(seed = baseSeed + (++run) * 97) { newGame(seed); start(); }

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
  const info = { bonus: res.bonuses, station: st.station, route };
  if (res.ending === 'normal') screens.showResults(res, info, () => restart());
  else screens.showEnding(res.ending, res, info, () => restart());
}

controls.onPause(pause);
// ---------- 喂選單與巴掌 ----------
function openMenu(hit, source) {
  const p = game.passengers.find(x => x.id === hit.id);
  if (!p) return;
  if (p.look.taunt) { hud.toast('他在嗆你，直接打！'); return; }
  view.menu = { id: hit.id, dist: hit.distance, source, t0: performance.now() };
  callMenu.open({ cursor: controls.isTouch || !document.pointerLockElement });
  controls.setMenuOpen(true);
  canvas.classList.add('slowmo'); touchRoot.classList.add('menu');
  audio.whoosh(true);
  hud.callHintDone(); hud.setCallHint(false);
  placeMenu();
}
function closeMenu(chosen) {
  if (!view?.menu) return;
  view.menu = null;
  callMenu.close(chosen);
  controls.setMenuOpen(false);
  canvas.classList.remove('slowmo'); touchRoot.classList.remove('menu');
  audio.whoosh(false);
}
function choose(i) {
  const m = view.menu, opt = game.config.callOutOptions[i];
  if (!m || !opt) return;
  const r = game.callOut(m.id, opt.id, m.dist);
  closeMenu(r.ok ? i : undefined);
  if (!r.ok && r.reason === 'far') hud.toast('太遠了，走近一點');
}
function placeMenu() {
  const m = view.menu, p = m && game.passengers.find(x => x.id === m.id);
  const pl = controls.getPlayer(), age = m ? (performance.now() - m.t0) / 1000 : 0, cfg = game.config;
  // 他下車、走遠、自己開始嗆聲，或真實時間 4 s 到了：取消（不算任何次數）
  if (!p || age > cfg.menuMaxReal || p.look.taunt || Math.hypot(p.pos.x - pl.x, p.pos.z - pl.z) > cfg.callOutDistance + .6) { closeMenu(); return; }
  callMenu.setLeft(1 - age / cfg.menuMaxReal);
  const hp = headPos(p.id, p.seated ? -.25 : -.32), sp = hp && project(hp);
  if (sp) callMenu.place(sp.x, sp.y);
}
controls.onCall(({ hit, source }) => {
  if (mode !== 'play' || view.menu) return;
  if (!hit || !isPassenger(hit.id)) { hud.toast('準心對準乘客再喂'); return; }
  if (hit.distance > game.config.callOutDistance) { hud.toast('太遠了，走近一點'); return; }
  openMenu(hit, source);
});
controls.onCallEnd(source => { if (view.menu && view.menu.source === source) closeMenu(); }); // 放開 E／右鍵沒選＝取消
controls.onMenuKey(i => choose(i));
controls.onMenuMove(d => callMenu.move(d));
controls.onMenuPick(() => { if (callMenu.index >= 0) choose(callMenu.index); });
callMenu.onChoose(i => choose(i));
callMenu.onCancel(() => closeMenu());
controls.onSlap(hit => {
  if (mode !== 'play' || view.menu || !hit || !isPassenger(hit.id)) return; // 沒對到人：沒反應、不計分
  if (hit.distance > game.config.slapDistance) { hud.toast('太遠，打不到'); return; }
  game.slap(hit.id, hit.distance);
});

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
  const key = JSON.stringify([st.caught, st.wrongSlaps, st.wrongCalls]);
  if (key !== view.tallyKey) { view.tallyKey = key; car.setTally(st); }
}

// Waiting figures on the platform (view-only; string ids so they can't be called out or slapped).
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
      case 'comply':
        hud.float('+' + (e.points - e.bonus), 'good'); if (e.bonus) hud.float('眼明手快 +' + e.bonus, 'bonus');
        audio.ding(); break;
      case 'taunt': hud.showSlapHintOnce(); break;
      case 'wrongCall': hud.float('喂錯人', 'bad'); audio.tsk(); view.shake = .3; break;
      case 'slapOk':
        hud.float('+' + e.points, 'good');
        audio.slap(); screens.slapFx(true); people.hit(e.id); break;
      case 'slapWrong': {
        hud.float('−150', 'bad'); audio.slap(); screens.slapFx(false); people.hit(e.id);
        setTimeout(() => audio.tsk(), 260);
        view.shake = .45;
        view.shouts.set(e.id, { text: SHOUTS[(Math.random() * SHOUTS.length) | 0], until: performance.now() + 2200 });
        const tgt = game.passengers.find(p => p.id === e.id);
        if (tgt) for (const p of game.passengers) if (p.id !== e.id && Math.hypot(p.pos.x - tgt.pos.x, p.pos.z - tgt.pos.z) < 3.5) people.glare(p.id, 2);
        break;
      }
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
  // 對話泡泡：先投影、只留在畫面內的說話者，再取最近的 SAY_MAX 個（畫面外或身後的人不佔名額）
  const pl = controls.getPlayer(), says = [], vw = canvas.clientWidth, vh = canvas.clientHeight;
  for (const p of list) {
    if (!p.look.say) continue;
    const d = Math.hypot(p.pos.x - pl.x, p.pos.z - pl.z);
    if (d > SAY_RANGE) continue;
    const hp = headPos(p.id, .3), sp = hp && project(hp);
    if (!sp || sp.x < -40 || sp.x > vw + 40 || sp.y < 0 || sp.y > vh + 40) continue;
    says.push({ d, p, sx: sp.x, sy: sp.y });
  }
  says.sort((a, b) => a.d - b.d);
  // 先寫內容（只在換句時改 DOM），尺寸用每句的快取（每句只量一次），再算位置、最後一次寫 transform：每幀不會反覆強制排版
  const items = says.slice(0, SAY_MAX).map(it => {
    const html = sayMarkup(it.p.look.say.text);
    return { ...it, html, el: screens.bubble('say' + it.p.id, html, 'say ' + it.p.look.say.set) };
  });
  const placed = []; // 已放好的泡泡框（中心 x、底 y、寬、高）：近的人先放
  const hits = (x, y, w, h) => placed.find(b => Math.abs(x - b.x) < (w + b.w) / 2 + 2 && y > b.y - b.h && y - h < b.y);
  for (const it of items) {
    const size = saySize(it.html, it.el);
    const k = Math.max(.85, Math.min(1, 3.2 / Math.max(it.d, .1))); // 遠一點的泡泡小一點，但不小於 85%（手機 6 m 外約 11 px 字）
    const w = size.w * k, h = (size.h + 10) * k;
    let x = it.sx, y = it.sy, b = hits(x, y, w, h);
    if (b) { // 疊到：先往說話者那一側橫移（尾巴改成一條線連回自己頭上），放不下才往上推
      const side = it.sx >= b.x ? 1 : -1, nx = b.x + side * ((w + b.w) / 2 + 6);
      const ny = y - 22; // 抬高一點，引線斜斜往下指到頭上才看得出來
      if (!hits(nx, ny, w, h) && nx - w / 2 > 4 && nx + w / 2 < vw - 4) { x = nx; y = ny; }
      else for (let n = 0; (b = hits(x, y, w, h)) && n < 8; n++) y = b.y - b.h - 2;
    }
    placed.push({ x, y, w, h });
    const led = x !== it.sx || y !== it.sy;
    it.el.classList.toggle('led', led);
    it.el.style.transform = `translate(${x}px, ${y}px) scale(${k.toFixed(3)}) translate(-50%, -100%)`;
    if (led) { // 指回說話者頭上的引線：從泡泡底部中央到頭頂
      const dx = it.sx - x, dy = it.sy - y, len = Math.hypot(dx, dy);
      screens.label('lead' + it.p.id, '', 'say-lead').style.transform = `translate(${x}px, ${y}px) rotate(${Math.atan2(dy, dx)}rad) scaleX(${len.toFixed(1)})`;
    }
  }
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
  // 子彈時間：選單開著時整個模擬（核心、列車、人偶動畫、外放聲音）放慢到 slowMo，進出約 0.12 s 緩動
  view.ts += ((view.menu ? game.config.slowMo : 1) - view.ts) * Math.min(1, dt / .05);
  if (Math.abs(view.ts - 1) < .005) view.ts = 1;
  const ts = view.ts;
  if (playing && !frozen) game.step(dt * speed * ts);
  const st = game.state;
  handleEvents(st);
  syncCar(st);
  const simDt = playing && !frozen ? dt * speed * ts : 0;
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
  people.sync(list, playing ? dt * ts : 0, controls.getPlayer());

  // HUD：嗆聲倒數環；準心黃＝2 m 內可喂、紅＝1.2 m 內正在嗆聲的人（可打）
  if (view.menu) placeMenu();
  hud.setWindow(st.taunt ? st.taunt.left : null, game.config.tauntWindow);
  let aimLevel = 0;
  if (playing && !view.menu) {
    const aim = controls.pick(), p = aim && isPassenger(aim.id) && game.passengers.find(x => x.id === aim.id);
    if (p) aimLevel = p.look.taunt && aim.distance <= game.config.slapDistance ? 2 : aim.distance <= game.config.callOutDistance ? 1 : 0;
  }
  hud.setAim(aimLevel); hud.setCallHint(aimLevel === 1);
  if (view.slapReady !== (aimLevel === 2)) { view.slapReady = aimLevel === 2; controls.setSlapReady(view.slapReady); }
  if (view.callReady !== (aimLevel === 1)) { view.callReady = aimLevel === 1; controls.setCallReady(view.callReady); }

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
    audio.setRate(.35 + .65 * (ts - game.config.slowMo) / (1 - game.config.slowMo));
  }

  syncLabels(st, game.passengers);
  scene.render();

  if (view.endAt && performance.now() >= view.endAt && mode !== 'ended') { view.endAt = null; finish(); }

  if (debug && (debugT += dt) > .25) {
    debugT = 0;
    const stn = STATIONS[st.stationIndex], nxt = STATIONS[st.nextStation];
    hud.setDebug(`${engine.getFps().toFixed(0)} FPS · ${inst.drawCallsCounter.current} draws · seed ${view.seed} · ×${speed}${frozen ? ' (frozen)' : ''}\n` +
      `t ${st.time.toFixed(1)} ${st.phase} ${stn?.code}${st.phase === 'run' && nxt ? '→' + nxt.code : ''} occ ${st.occupancy} ${st.light}\n` +
      `score ${st.score} wrong ${st.wrongSlaps} 喂錯人 ${st.wrongCalls} taunt ${st.taunt ? '#' + st.taunt.id + ' ' + st.taunt.left.toFixed(1) : '-'} ×${ts.toFixed(2)} ${mode}`);
  }
});
addEventListener('resize', () => engine.resize());
document.getElementById('loading').hidden = true;
if (controls.isTouch) touchRoot.hidden = true;
screens.showTitle(start, people.ready);

const api = {
  get game() { return game; }, get route() { return route; }, get state() { return game.state; }, get mode() { return mode; },
  get menu() { return view.menu; }, get timeScale() { return view.ts; }, callMenu,
  freeze(b = true) { frozen = !!b; }, start, restart, pause, resume,
  controls, car, people, screens, engine, scene,
};
if (debug || nolock) window.__mrt = api;
