// 組裝：建立 game（src/core）與畫面（src/view），每幀 game.step(dt × speed × 子彈時間倍率)，把狀態同步到車廂、人偶、操作、HUD、音訊與 DOM 疊層。
// 喂選單（SPEC §6）：controls 回報「按住」→ 這裡開 callmenu、子彈時間（config.slowMo）→ 選了就 game.callOut()；4 s（真實時間）沒選自動取消。
// 兩個模式（gameMode）：'vigilante'《捷運糾察隊》（預設）與 'prank'《捷運搗蛋鬼》（docs/PRANKSTER-SPEC.md）。沒帶 ?mode= 時先顯示封面選模式；
//   搗蛋鬼：左鍵／「甩！」／快甩滑鼠或快滑（controls.onFlick）→ game.swing({ x, z, yaw, dir }) 轉身甩包，畫面跟著 controls.spin() 轉 90°；
//   撞到人的演出（頓幀 60 ms、鏡頭位移、悶響、浮字、雷達上的圈）等到背包掃到他的那一刻（事件的 time）才放；E／「吃」→ game.eat()；
//   卡門（站在開著的門口擋人上下車）由核心在 step 裡判定，這裡只演 block／blockFail 事件與 HUD 的「卡門中」；
//   下方正中是後方雷達（hud.setRadar）；保全（game.guard）跟乘客一起交給人物層；第 3 次失誤先演一小段「被帶到車門」再出罰單。
// URL：?seed= ?route=short（短程版：101→東門，只有糾察隊）?speed= ?nolock=1（免 Pointer Lock、失焦不暫停）?debug=1（違規者標記、角落 state）?touch=1（強制手機操作）
//   ?mode=prank｜vigilante（跳過封面，直接進該模式的標題）?mute=1（全部靜音，見 view/audio.js；自動化測試用）。
// 自動化測試：debug 或 nolock 時 window.__mrt = { game（getter，重開後換新）, state, mode（畫面狀態 cover|title|play|paused|ended）, gameMode, menu（開著的選單 {id,…}|null）,
//   timeScale, freeze(b), start(), restart(seed), cover(), choose(gameMode), controls, car, people, props, screens }。

import { createGame } from './core/game.js';
import { CONFIG } from './core/config.js';
import { STATIONS } from './core/stations.js';
import { arrivalTime } from './core/schedule.js';
import { createCar, CAR } from './view/car.js';
import { createPeopleView } from './view/people.js';
import { createControls } from './view/controls.js';
import { createHud } from './view/hud.js';
import { createAudio } from './view/audio.js';
import { createScreens } from './view/screens.js';
import { createCallMenu } from './view/callmenu.js';
import { createProps } from './view/props.js';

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
// 模式：?mode=prank｜vigilante 直接進該模式（跳過封面）；沒帶就先顯示封面，底下先放一局糾察隊當背景
const modeParam = q.get('mode'), skipCover = modeParam === 'prank' || modeParam === 'vigilante';
let gameMode = modeParam === 'prank' ? 'prank' : 'vigilante';
const MODE_NAME = { vigilante: '捷運糾察隊', prank: '捷運搗蛋鬼' };
const START = { x: 0, z: -9.6, yaw: 0, pitch: 0 };
const CRUISE = 16, SEG = 19.2, ANNOUNCE_AT = SEG - 15;
const SHOUTS = ['你神經病喔！', '你有病喔？', '打屁喔！', '我要報警了！', '你誰啊？！', '莫名其妙欸！'];
// 乘客對話泡泡（look.say，核心決定誰說哪句）：最多同時 SAY_MAX 個、只畫 SAY_RANGE 公尺內離玩家最近的
const SAY_MAX = 4, SAY_RANGE = 9, EDGE_SAY_RANGE = 3.5; // EDGE_SAY_RANGE：畫面外被撞的人，這麼近才把抱怨貼到畫面邊緣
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
  colliders: car.colliders, nolock, touch: touchParam, pickPredicate: people.pickPredicate, start: START, walkSpeed: CONFIG.playerSpeed,
  // Core aisle spots are 0.8 m apart; a small radius leaves a squeeze gap (crowding slows you via moveSpeedFactor).
  obstacles: () => {
    if (!game) return [];
    const list = game.passengers.filter(p => !p.seated && Math.abs(p.pos.x) < 1.4).map(p => ({ x: p.pos.x, z: p.pos.z, r: .1 }));
    const g = game.guard; if (g && g.onBoard) list.push({ x: g.pos.x, z: g.pos.z, r: .14 }); // 保全也擋路（搗蛋鬼模式才有）
    return list;
  },
});
const touchRoot = document.getElementById('touch'), hudRoot = document.getElementById('hud');
const EYE = controls.camera.position.y, COVER_EYE = 1.86; // 平常的眼睛高度（controls 的預設）；封面的鏡頭在乘客頭頂上方、拉環橫桿下方，稍微往下看
const hudOpts = () => ({ touch: controls.isTouch, mode: gameMode, swingInner: CONFIG.prank.swingInner, swingOuter: CONFIG.prank.swingOuter });
let hud = createHud(hudRoot, hudOpts());
const props = createProps(B, scene, controls.camera, { touch: controls.isTouch }); // 搗蛋鬼的第一人稱道具（其他時候停用，不佔 draw call）
const callMenu = createCallMenu({ options: CONFIG.callOutOptions, touch: controls.isTouch });

// ---------- game lifecycle ----------
let mode = 'title'; // cover | title | play | paused | ended
let frozen = false, run = 0, view = null;
// 路線：full = 101→淡水（10 分鐘）；short = 101→東門（約 1.5 分鐘）。排程照全程產生，只是提早在東門結算。
let route = q.get('route') === 'short' ? 'short' : 'full';
const SHORT_MIN_VIOLATORS = 4; // 短程版隨機開局時，挑東門前至少有這麼多違規者成立的種子（?seed= 指定時照用）
function makeGame(seed) {
  if (gameMode === 'prank') return createGame({ seed, mode: 'prank' }); // 搗蛋鬼只有全程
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
  const prank = gameMode === 'prank';
  hud = createHud(hudRoot, hudOpts());
  controls.setPlayer({ ...START, eye: EYE });
  closeMenu();
  controls.setButtons(prank ? { call: '吃', slap: '甩！' } : { call: '喂！', slap: '修正他' });
  controls.setSwingMode(prank);
  controls.setSlapReady(''); controls.setCallReady(false);
  touchRoot.classList.toggle('prank', prank); touchRoot.classList.remove('danger');
  car.setMode(gameMode);
  view = { seed, tallyKey: '', light: '', announced: -1, shake: 0, shouts: new Map(), endAt: null, audioT: 0, slapReady: null, callReady: null, menu: null, ts: 1,
    jolt: 0, joltDir: 1, escort: null, eatKey: '', danger: false,
    pending: [], hitStop: 0, swing: null, lastDir: -1, pulses: new Map() }; // 搗蛋鬼：等背包掃到才放的撞人事件、頓幀剩幾秒、這一甩、按鈕輪流的方向、雷達上剛被撞的圈
  syncCar(game.state);
}

function setMode(m) {
  mode = m;
  if (m !== 'play') closeMenu();
  controls.setPaused(m !== 'play');
  audio.setPaused(m === 'paused');
  if (controls.isTouch) touchRoot.hidden = m !== 'play';
  document.getElementById('labels').hidden = m !== 'play'; // 暫停、標題、結算與結局時不要讓泡泡浮在疊層上
  const prank = gameMode === 'prank';
  hudRoot.hidden = m === 'cover' || m === 'title' || (prank && m === 'ended'); // 封面是半透明的，底下不能露出準心；搗蛋鬼的結算不留上方資訊列
  props.setVisible(prank && (m === 'play' || m === 'paused'));
  document.title = m === 'cover' ? MODE_NAME.vigilante : MODE_NAME[gameMode]; // 分頁標題：封面是遊戲本名，進了模式就是該模式的名字
}

// ---------- 封面與模式選擇 ----------
function showTitle() {
  setMode('title');
  if (gameMode === 'prank') screens.showPrankTitle(start, people.ready, showCover);
  else screens.showTitle(start, people.ready, showCover);
}
function showCover() {
  if (mode === 'ended') newGame(baseSeed + (++run) * 97); // 從結算／結局回來：換一局乾淨的當背景（HUD、泡泡、保全都清掉）
  view.coverT = 0;
  setMode('cover');
  screens.showCover(chooseMode, { touch: controls.isTouch });
}
function chooseMode(m) {
  gameMode = m === 'prank' ? 'prank' : 'vigilante';
  newGame(view.seed); // 封面的鏡頭漂過，也可能換了模式：同一個種子重開
  showTitle();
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
  const info = { bonus: res.bonuses, station: st.station, route, seed: view.seed };
  if (gameMode === 'prank') {
    if (res.ending === 'normal') screens.showPrankResults(res, info, () => restart(), showCover);
    else screens.showTicket(res, info, () => restart(), showCover);
  } else if (res.ending === 'normal') screens.showResults(res, info, () => restart(), showCover);
  else screens.showEnding(res.ending, res, info, () => restart(), showCover);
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
// 搗蛋鬼：E／「吃」鈕（右鍵與長按乘客在這個模式沒有作用）
function tryEat() {
  if (view.escort) return;
  const r = game.eat();
  if (r.ok) return; // 得分或失誤都由事件處理（handleEvents）
  if (r.reason === 'cooldown') hud.toast(`還在嚼，再等 ${Math.ceil(game.state.eatCooldown)} 秒`);
  else if (r.reason === 'empty') hud.toast('鹹酥雞吃完了');
}
// 搗蛋鬼：轉身甩包。dir 沒給（左鍵、「甩！」鈕）就往甩得到人的那一邊（雷達上有黃點的那一側），兩邊都沒有或一樣多就左右輪流；
// yaw0：快甩時是開始甩之前的朝向（偵測到的時候視角已經轉了一點）。冷卻中不理（快甩就當一般轉頭）。
function trySwing(dir, yaw0) {
  if (view.escort || mode !== 'play') return;
  const pl = controls.getPlayer(), K = game.config.prank;
  if (!dir) {
    game.setPlayer({ x: pl.x, z: pl.z, yaw: pl.yaw });
    const reach = game.state.swingReach;
    dir = reach.right > reach.left ? 1 : reach.left > reach.right ? -1 : -view.lastDir;
  }
  const r = game.swing({ x: pl.x, z: pl.z, yaw: yaw0 ?? pl.yaw, dir });
  if (!r.ok) return;
  view.lastDir = r.dir;
  controls.spin(r.yaw1, K.swingDuration, r.yaw0); // 甩完自動轉回甩之前的朝向
  view.swing = { yaw0: r.yaw0, dir: r.dir };
  hud.swing(r.dir);
  if (!r.hits.length) audio.swish();
}
controls.onFlick(({ dir, yaw0 }) => { if (gameMode === 'prank') trySwing(dir, yaw0); });
controls.onCall(({ hit, source }) => {
  if (mode === 'play' && gameMode === 'prank') { if (source === 'key' || source === 'touch') tryEat(); return; }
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
  if (mode === 'play' && gameMode === 'prank') { trySwing(); return; }
  if (mode !== 'play' || view.menu || !hit || !isPassenger(hit.id)) return; // 沒對到人：沒反應、不計分
  if (hit.distance > game.config.slapDistance) { hud.toast('太遠，打不到'); return; }
  hud.playerSay('像你這樣的大人，我要修正你！');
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
  const key = st.mode === 'prank' ? `p${st.bumps},${st.blocks},${st.eats},${st.fails}` : JSON.stringify([st.caught, st.wrongSlaps, st.wrongCalls]);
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
      case 'ending':
        view.endAt = performance.now() + (e.ending === 'normal' ? 900 : e.ending === 'C' ? ESCORT_MS : 1700);
        if (e.ending === 'C') { startEscort(); if (controls.isTouch) touchRoot.hidden = true; } // 押送演出中按鈕沒有作用，先收起來
        break;
      // ---------- 搗蛋鬼 ----------
      case 'bump': case 'bumpFail': view.pending.push(e); break; // 甩包撞到人：等背包掃到他（e.time）才演
      case 'eat': hud.float('+' + e.points, 'good'); audio.munch(); props.eat(); break;
      case 'eatFail': audio.munch(); props.eat(); failFx(e); break;
      // 卡門：每擋到一位 +25（浮字輪流往下錯開）；保全看到＝失誤（同一次開門只記一次，之後擋到的人 caught、不得分）
      case 'block': if (!e.caught) { hud.float(`+${e.points} 卡門`, 'good', (view.blockN = ((view.blockN || 0) + 1) % 3)); audio.tsk(); } break;
      case 'blockFail': failFx(e); break;
      case 'guardBoard': audio.whistle(false); hud.banner('保全上車了', 'warn'); break;
      case 'guardLeaving': hud.banner('保全走到門邊，準備下車', 'info'); break;
      case 'guardAlight': hud.banner('保全下車了，整節車廂都安全', 'ok'); break;
    }
  }
  // 背包掃到了（或遊戲已經結束、核心時間停住）：放撞人的演出
  if (view.pending.length) {
    const due = view.pending.filter(e => e.time <= st.time + 1e-6 || st.ending);
    if (due.length) { view.pending = view.pending.filter(e => !due.includes(e)); for (const e of due) hitFx(e); }
  }
  // announcement ~15 s before arrival
  if (st.phase === 'run' && st.segT >= ANNOUNCE_AT && view.announced !== st.segmentIndex && STATIONS[st.nextStation]) {
    view.announced = st.segmentIndex; audio.announce(STATIONS[st.nextStation].code);
  }
}

// 背包掃到人：頓幀 60 ms、鏡頭位移、悶響（同一甩越後面的越大聲）、浮字、紙袋與肩帶晃、雷達上那一點冒一圈
function hitFx(e) {
  const ids = e.ids || [e.id], now = performance.now();
  for (const id of ids) view.pulses.set(id, now);
  view.hitStop = HIT_STOP;
  audio.thud((e.order ?? 0) + 1);
  bumpFx(e.id);
  if (e.type === 'bumpFail') { failFx(e); return; }
  hud.float(e.bonus ? `+${e.points} 連撞` : `+${e.points}`, e.bonus ? 'bonus' : 'good', e.order ?? 0);
}
function failFx(e) {
  hud.float('−' + -e.points, 'bad'); hud.flash(); view.shake = .45;
  setTimeout(() => audio.whistle(true), 120);
  hud.banner(e.count >= game.config.prank.maxFails ? '被保全請下車！' : `被保全抓到！失誤 ${e.count}/${game.config.prank.maxFails}`, 'bad');
}
const HIT_STOP = .06;
// 撞人的演出：鏡頭往旁邊甩一下（只動位置）、肩帶與紙袋跟著晃
function bumpFx(id) {
  const p = game.passengers.find(x => x.id === id), pl = controls.getPlayer();
  // 往被撞的人那一側甩（他在左邊就往左），看不出來就輪流
  if (p) { const side = Math.cos(pl.yaw) * (p.pos.x - pl.x) - Math.sin(pl.yaw) * (p.pos.z - pl.z); view.joltDir = Math.abs(side) > .05 ? Math.sign(side) : -view.joltDir; }
  view.jolt = JOLT; hud.jolt(); props.bump();
}
const JOLT = .28, ESCORT_MS = 2600;
// 結局 C：保全吹哨指著你（核心停在那一刻），鏡頭先轉向他，再一起走到最近的車門邊；之後出罰單
function startEscort() {
  const pl = controls.getPlayer(), g = game.guard, doors = CAR.doorZ;
  const dz = doors.reduce((a, b) => Math.abs(b - pl.z) < Math.abs(a - pl.z) ? b : a, doors[0]);
  const side = pl.x >= 0 ? 1 : -1, gs = g && g.pos.z < dz ? -1 : 1; // gs：保全站在車門的哪一邊（他過來的那一邊）
  view.escort = { t0: performance.now(), from: { ...pl }, door: { x: side * .1, z: dz - gs * .12 }, side, gs,
    guardFrom: g ? { x: g.pos.x, z: g.pos.z } : null, guardTo: { x: side * 1.02, z: dz + gs * .5 } };
  controls.setPaused(true);
}
const turnTo = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;
/** 押送中的鏡頭與保全位置（只是演出，核心已經結束）；回傳要交給人物層的保全（位置換成走在你旁邊）。 */
function escortFrame(g) {
  const e = view.escort, t = (performance.now() - e.t0) / 1000, ease = k => k * k * (3 - 2 * k);
  const k1 = ease(Math.min(1, t / .7)), k2 = ease(Math.max(0, Math.min(1, (t - .9) / 1.5)));
  const gp = e.guardFrom || e.door;
  // 最後面向車門、稍微偏向站在門邊的保全（他要留在畫面裡）
  const yawGuard = Math.atan2(gp.x - e.from.x, gp.z - e.from.z), yawDoor = Math.atan2(e.guardTo.x - e.door.x, (e.guardTo.z - e.door.z) * .45);
  const x = e.from.x + (e.door.x - e.from.x) * k2, z = e.from.z + (e.door.z - e.from.z) * k2;
  controls.setPlayer({ x, z, yaw: turnTo(turnTo(e.from.yaw, yawGuard, k1), yawDoor, k2), pitch: e.from.pitch * (1 - k1) });
  if (!g || !e.guardFrom) return g;
  // 保全走到車門邊站定，面向你
  const gx = e.guardFrom.x + (e.guardTo.x - e.guardFrom.x) * k2, gz = e.guardFrom.z + (e.guardTo.z - e.guardFrom.z) * k2;
  return { ...g, pos: { x: gx, z: gz }, walking: k2 > 0 && k2 < 1, turned: true };
}

// 後方雷達的資料：身後 180°、RADAR_M 公尺內的乘客（黃＝能撞、灰＝撞過；背包還沒掃到的仍是黃的）＋在身後的保全（遠的貼著外緣）
const RADAR_M = 2.5, PULSE_MS = 650;
function radarData(st, pl) {
  const c = Math.cos(pl.yaw), s = Math.sin(pl.yaw), now = performance.now(), items = [];
  const hot = new Set([...game.swingPreview(1), ...game.swingPreview(-1)].map(h => h.id));
  const local = (x, z) => { const dx = x - pl.x, dz = z - pl.z; return { right: dx * c - dz * s, back: -(dx * s + dz * c), d: Math.hypot(dx, dz) }; };
  for (const p of game.passengers) {
    if (!p.bumped && !game.bumpable(p)) continue;
    if (p.bumped && (st.time < p.enterTime || st.time >= p.exitTime || p.look.steppedOut)) continue;
    const L = local(p.pos.x, p.pos.z);
    if (L.back < -.1 || L.d > RADAR_M) continue;
    const t = view.pulses.get(p.id), pulse = t == null ? 0 : 1 - (now - t) / PULSE_MS;
    if (t != null && pulse <= 0) view.pulses.delete(p.id);
    const done = p.bumped && p.bumpedAt <= st.time;
    items.push({ right: L.right, back: L.back, kind: done ? 'done' : 'live', hot: !done && hot.has(p.id), pulse: Math.max(0, pulse) });
  }
  const g = game.guard;
  if (g && g.onBoard) {
    const L = local(g.pos.x, g.pos.z);
    if (L.back >= -.1) { const k = L.d > RADAR_M ? RADAR_M / L.d : 1; items.push({ right: L.right * k, back: L.back * k, kind: 'guard' }); }
  }
  const sw = view.swing && controls.spinning ? { dir: view.swing.dir, turned: Math.abs(pl.yaw - view.swing.yaw0) } : null;
  if (!controls.spinning) view.swing = null;
  return { items, swing: sw };
}

function syncLabels(st, list) {
  const now = performance.now();
  // 對話泡泡：先投影、只留在畫面內的說話者，再取最近的 SAY_MAX 個（畫面外或身後的人不佔名額）
  const pl = controls.getPlayer(), says = [], edges = [], vw = canvas.clientWidth, vh = canvas.clientHeight;
  for (const p of list) {
    if (!p.look.say) continue;
    const d = Math.hypot(p.pos.x - pl.x, p.pos.z - pl.z);
    if (d > SAY_RANGE) continue;
    const hp = headPos(p.id, .3), sp = hp && project(hp);
    if (!sp || sp.x < -40 || sp.x > vw + 40 || sp.y < 0 || sp.y > vh + 40) {
      // 甩包撞到的人多半在背後或旁邊（轉了 90° 之後在視野外）：他的抱怨貼在那一側的畫面邊緣，帶箭頭
      if (p.look.say.set === 'bump' && d <= EDGE_SAY_RANGE) edges.push({ d, p, right: Math.cos(pl.yaw) * (p.pos.x - pl.x) - Math.sin(pl.yaw) * (p.pos.z - pl.z) >= 0 });
      continue;
    }
    says.push({ d, p, sx: sp.x, sy: sp.y });
  }
  says.sort((a, b) => a.d - b.d);
  edges.sort((a, b) => a.d - b.d);
  const edgeN = { l: 0, r: 0 };
  for (const it of edges.slice(0, 3)) {
    const side = it.right ? 'r' : 'l', y = vh * .3 + edgeN[side]++ * 44; // 手機 375 高：最低一個在 200 px，搖桿上緣約 225 px
    const el = screens.bubble('say' + it.p.id, sayMarkup(it.p.look.say.text), `say bump edge ${side}`);
    el.classList.remove('led');
    el.style.transform = it.right ? `translate(${vw - 10}px, ${y}px) translate(-100%, -50%)` : `translate(10px, ${y}px) translate(0, -50%)`;
  }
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
  if (st.mode === 'prank' && !view.escort && mode === 'play') { // 附近已經撞過的人頭上的 💢（最多 6 個）；可以撞的人看下方的後方雷達
    let n = 0;
    for (const p of list) {
      if (!p.bumped || p.look.say || n >= 6 || Math.hypot(p.pos.x - pl.x, p.pos.z - pl.z) > 4.5) continue;
      const h = headPos(p.id, .3), q2 = h && project(h);
      if (!q2 || q2.x < 0 || q2.x > vw || q2.y < 0 || q2.y > vh) continue;
      n++; screens.label('bumped' + p.id, '💢', 'bumped-mark').style.transform = `translate(${q2.x}px, ${q2.y}px) translate(-50%, -100%)`;
    }
  }
  if (debug && st.mode !== 'prank') for (const p of list) {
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
  const stop = view.hitStop > 0; // 頓幀：撞到人的那一刻，核心、轉身、人偶都停 HIT_STOP 秒（真實時間）
  if (stop) view.hitStop = Math.max(0, view.hitStop - dt);
  if (playing && !frozen && !stop) game.step(dt * speed * ts);
  const st = game.state;
  handleEvents(st);
  syncCar(st);
  const simDt = playing && !frozen && !stop ? dt * speed * ts : 0;
  car.update(simDt);

  // player ↔ core
  const prank = st.mode === 'prank', cover = mode === 'cover';
  if (cover) { // 封面：鏡頭在走道上慢慢漂（只是把玩家位置擺過去；選了模式會重開一局）
    const t = (view.coverT = (view.coverT || 0) + dt);
    controls.setPlayer({ x: .12 * Math.sin(t * .11), z: -7.4 + 2.4 * Math.sin(t * .07), yaw: .2 * Math.sin(t * .09), pitch: .2, eye: COVER_EYE }); // 比人高一點，不會穿過乘客的頭
  }
  let guardView = prank ? game.guard : null;
  if (view.escort) guardView = escortFrame(guardView);
  const pl = controls.getPlayer();
  game.setPlayer({ x: pl.x, z: pl.z, yaw: pl.yaw });
  controls.setSpeedFactor(game.moveSpeedFactor());
  controls.update(playing && !stop ? dt : 0);
  if (view.shake > 0) {
    view.shake = Math.max(0, view.shake - dt); const k = view.shake * .09, cam = controls.camera;
    cam.position.x += (Math.random() - .5) * k; cam.position.y += (Math.random() - .5) * k; // position-only: touching rotation.z makes Babylon bake pitch/yaw into upVector and the view stays tilted
  }
  if (view.jolt > 0) { // 撞人：鏡頭往旁邊甩一下再回來（一樣只動位置）
    view.jolt = Math.max(0, view.jolt - dt); const k = Math.sin((1 - view.jolt / JOLT) * Math.PI) * .07 * view.joltDir, cam = controls.camera;
    cam.position.x += Math.cos(pl.yaw) * k; cam.position.z -= Math.sin(pl.yaw) * k; cam.position.y -= Math.abs(k) * .35;
  }
  if (prank) props.update(dt, playing ? Math.min(1, Math.hypot(pl.x - (view.px ?? pl.x), pl.z - (view.pz ?? pl.z)) / Math.max(dt, 1e-3) / 2) : 0);
  view.px = pl.x; view.pz = pl.z;

  const actors = guardView ? game.passengers.concat(guardView) : game.passengers; // 會說話、要畫的人：乘客＋（搗蛋鬼）保全
  const list = actors.concat(platformExtras(st));
  people.sync(list, (playing || cover) && !stop ? dt * ts : 0, controls.getPlayer());

  if (prank) {
    // 搗蛋鬼的 HUD：分數、失誤、保全距離；「撞！」鈕有對象就亮、「吃」鈕帶冷卻環；保全在 7 m 內時兩顆鈕變成警示框
    const K = game.config.prank, canBump = playing && !view.escort && st.swingCooldown === 0 && st.swingReach.right + st.swingReach.left > 0, bitesLeft = K.maxEats - st.bites;
    hud.setPrank({ score: st.score, fails: st.fails, maxFails: K.maxFails, guard: st.guard, canBump, eatLeft: st.eatCooldown, bitesLeft, caught: !!view.escort,
      blocking: playing && !view.escort && !!st.blocking });
    const slapState = canBump ? 'ready' : '';
    if (view.slapReady !== slapState) { view.slapReady = slapState; controls.setSlapReady(slapState); }
    const eatKey = bitesLeft <= 0 ? '空' : st.eatCooldown > 0 ? String(Math.ceil(st.eatCooldown)) : '吃';
    const frac = bitesLeft <= 0 ? 1 : st.eatCooldown / K.eatCooldown, key = eatKey + (frac * 50 | 0);
    if (view.eatKey !== key) { view.eatKey = key; controls.setCallCooldown(frac, eatKey); }
    if (view.danger !== st.guard.inRange) { view.danger = st.guard.inRange; touchRoot.classList.toggle('danger', view.danger); }
    hud.setRadar((playing || mode === 'paused') && !view.escort ? radarData(st, controls.getPlayer()) : null);
  } else {
  // HUD：嗆聲倒數環；準心黃＝2 m 內可喂、紅＝1.2 m 內正在嗆聲的人（可打）
  if (view.menu) placeMenu();
  hud.setWindow(st.taunt ? st.taunt.left : null, game.config.tauntWindow);
  let aimLevel = 0, inReach = false; // inReach：準心對到 1.2 m 內的乘客（打得到；「修正他」鈕黃框，嗆聲中才是紅底）
  if (playing && !view.menu) {
    const aim = controls.pick(), p = aim && isPassenger(aim.id) && game.passengers.find(x => x.id === aim.id);
    if (p) aimLevel = p.look.taunt && aim.distance <= game.config.slapDistance ? 2 : aim.distance <= game.config.callOutDistance ? 1 : 0;
    inReach = !!p && aim.distance <= game.config.slapDistance;
  }
  hud.setAim(aimLevel); hud.setCallHint(aimLevel === 1);
  const slapState = aimLevel === 2 ? 'ready' : inReach ? 'reach' : '';
  if (view.slapReady !== slapState) { view.slapReady = slapState; controls.setSlapReady(slapState); }
  if (view.callReady !== (aimLevel === 1)) { view.callReady = aimLevel === 1; controls.setCallReady(view.callReady); }
  }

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

  syncLabels(st, actors);
  scene.render();

  if (view.endAt && performance.now() >= view.endAt && mode !== 'ended') { view.endAt = null; finish(); }

  if (debug && (debugT += dt) > .25) {
    debugT = 0;
    const stn = STATIONS[st.stationIndex], nxt = STATIONS[st.nextStation];
    hud.setDebug(`${engine.getFps().toFixed(0)} FPS · ${inst.drawCallsCounter.current} draws · seed ${view.seed} · ×${speed}${frozen ? ' (frozen)' : ''}\n` +
      `t ${st.time.toFixed(1)} ${st.phase} ${stn?.code}${st.phase === 'run' && nxt ? '→' + nxt.code : ''} occ ${st.occupancy} ${st.light}\n` +
      (prank ? `score ${st.score} 撞 ${st.bumps}/${st.boarded} 吃 ${st.eats} 失誤 ${st.fails} 保全 ${st.guard.onBoard ? st.guard.distance.toFixed(1) + ' m' : st.guard.present ? '月台' : '-'} ${mode}`
        : `score ${st.score} wrong ${st.wrongSlaps} 喂錯人 ${st.wrongCalls} taunt ${st.taunt ? '#' + st.taunt.id + ' ' + st.taunt.left.toFixed(1) : '-'} ×${ts.toFixed(2)} ${mode}`));
  }
});
addEventListener('resize', () => engine.resize());
document.getElementById('loading').hidden = true;
if (controls.isTouch) touchRoot.hidden = true;
if (skipCover) showTitle(); else showCover();

const api = {
  get game() { return game; }, get route() { return route; }, get state() { return game.state; }, get mode() { return mode; }, get gameMode() { return gameMode; },
  get menu() { return view.menu; }, get timeScale() { return view.ts; }, callMenu,
  freeze(b = true) { frozen = !!b; }, start, restart, pause, resume, cover: showCover, choose: chooseMode,
  controls, car, people, props, screens, engine, scene,
};
if (debug || nolock) window.__mrt = api;
