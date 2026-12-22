// 第一人稱操作：桌機 WASD + Pointer Lock 滑鼠 + 按住 E／右鍵 喂 + 左鍵巴掌 + Esc 暫停；手機橫向搖桿／右半拖曳／長按乘客喂／喂與巴掌兩鈕／暫停鈕（DOM id 見 index.html）。
// export createControls(B, scene, canvas, { colliders, obstacles:()=>[{x,z,r}], pickPredicate, nolock, touch, start:{x,z,yaw} }) →
//   { camera, update(dt), getPlayer()→{x,z,yaw,pitch}, setSpeedFactor(f), pick(), pickAt(clientX, clientY), lock(), isTouch, isPortrait(), setPaused(b),
//     onCall(cb({ hit:{id,distance}|null, source:'key'|'mouse'|'touch' })), onCallEnd(cb(source)), onSlap(cb(hit|null)), onPause(cb),
//     onMenuKey(cb(i 0–4)), onMenuMove(cb(steps ±1)), onMenuPick(cb()), setMenuOpen(b), setSlapReady('ready'|'reach'|''), setCallReady(b),
//     setButtons({ call, slap })（手機兩顆鈕的字）, setCallCooldown(frac 0..1, text)（左邊那顆鈕的倒數環；《捷運搗蛋鬼》的「吃」）,
//     setSwingMode(b), onFlick(cb({ dir, yaw0, source })), spin(toYaw, dur, backYaw), spinning }
// 《捷運搗蛋鬼》的轉身甩包（setSwingMode(true) 才有）：視角水平轉得夠快（FLICK_WINDOW 內累積超過門檻，滑鼠與手機各一個門檻）就發 onFlick，
//   dir = +1 往右轉、−1 往左轉，yaw0 = 這一甩開始前（視窗起點）的朝向；spin(toYaw, dur, backYaw) 讓視角 ease-out 轉到 toYaw，有 backYaw 時停 0.12 s 再自動轉回；整段不吃水平的視角輸入。
// onCall 的 source：'key'（E）、'mouse'（右鍵）、'touch'（喂鈕）、'hold'（手機長按乘客）。opts.walkSpeed 預設 6 m/s（core 的 CONFIG.playerSpeed）。
// 喂選單開著時（setMenuOpen(true)）：玩家不能移動、視角不動；Pointer Lock 下滑鼠上下移動／滾輪切換選項、左鍵確定（不會變成巴掌），數字鍵 1–5 直接選。

const RADIUS = .22, WALK = 6.0, EYE = 1.6, PICK_RANGE = 3, MOUSE = .0022, DRAG = .0055;
// 甩包的快甩判定：最近 FLICK_WINDOW ms 內同一方向累積轉了多少（弧度），而且垂直不超過水平的一半。
// 滑鼠 1.15 rad／90 ms ≈ 12.8 rad/s（Pointer Lock 約 520 px、nolock 拖曳約 330 px）；手機 1.0 rad ≈ 182 px／90 ms。
// 實測（最小加加速度曲線、真實時間送事件）：滑鼠轉身 180° 花 0.5 s 以上不觸發、90° 快甩 0.2 s 以內觸發；
// 手機 200 px 拖 250 ms 以上不觸發、200 px／150 ms 與 250 px／100 ms 的快滑觸發（docs/PRANKSTER-SPEC.md 2.1）。觸發後 FLICK_REST ms 內不再判定。
const FLICK_WINDOW = 90, FLICK_MOUSE = 1.15, FLICK_TOUCH = 1.0, FLICK_REST = 450;

export function createControls(B, scene, canvas, opts = {}) {
  const { colliders, obstacles = () => [], pickPredicate = () => false, nolock = false, walkSpeed = WALK } = opts;
  const $ = id => document.getElementById(id);
  const touch = opts.touch ?? (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window);
  const start = opts.start || { x: 0, z: -9.6, yaw: 0 };
  const player = { x: start.x, z: start.z, yaw: start.yaw, pitch: 0, eye: EYE };

  const camera = new B.UniversalCamera('eye', new B.Vector3(player.x, EYE, player.z), scene);
  // Horizontal-fixed FOV: a vertical-fixed 66° stretched past 100° wide on 2:1 windows and made the floor feel far away.
  camera.inputs.clear(); camera.minZ = .05; camera.maxZ = 80; camera.fovMode = B.Camera.FOVMODE_HORIZONTAL_FIXED; camera.fov = 1.5;
  let bob = 0, bobAmp = 0;
  scene.activeCamera = camera;

  const keys = new Set(), listeners = { call: [], callEnd: [], slap: [], pause: [], menuKey: [], menuMove: [], menuPick: [], flick: [] };
  const emit = (k, v) => { for (const f of listeners[k]) f(v); };
  let speedFactor = 1, paused = false, menuOpen = false, menuAcc = 0, menuClosedAt = -1e9;
  const SLAP_GUARD = 300; // ms：選單剛關（選好、4 s 到、走遠）時手還在點，這段時間的左鍵／巴掌鈕不算巴掌
  const MENU_STEP = 42; // Pointer Lock 下滑鼠上下移動這麼多 px 換一個選項
  const stick = { x: 0, y: 0 };

  // ---------- picking ----------
  const ray = new B.Ray(B.Vector3.Zero(), new B.Vector3(0, 0, 1), PICK_RANGE);
  /** Centre-of-view ray up to 3 m; distance = eye to the hit on the person's pick box (core rejects > 1.2 m). */
  function pick() {
    camera.computeWorldMatrix(true);
    ray.origin.copyFrom(camera.globalPosition); ray.direction.copyFrom(camera.getDirection(B.Axis.Z)); ray.length = PICK_RANGE;
    const hit = scene.pickWithRay(ray, m => pickPredicate(m) || (m.metadata?.occluder && m.isEnabled()));
    if (!hit?.hit || !pickPredicate(hit.pickedMesh)) return null;
    return { id: hit.pickedMesh.metadata.id ?? hit.pickedMesh.metadata.person?.id, distance: +hit.distance.toFixed(3) };
  }
  /** Screen point (CSS px) → the passenger under it, if not hidden behind a seat panel/pole; distance = eye to the hit.
   *  scene.pick takes pointer (CSS px, canvas-relative) coordinates and applies the hardware scaling itself. */
  function pickAt(cx, cy) {
    const r = canvas.getBoundingClientRect();
    camera.computeWorldMatrix(true);
    const hit = scene.pick(cx - r.left, cy - r.top, m => pickPredicate(m) || (m.metadata?.occluder && m.isEnabled()), false, camera);
    if (!hit?.hit || !pickPredicate(hit.pickedMesh) || hit.distance > PICK_RANGE) return null;
    return { id: hit.pickedMesh.metadata.id ?? hit.pickedMesh.metadata.person?.id, distance: +hit.distance.toFixed(3) };
  }
  const doCall = (source, hit = pick()) => { if (!paused && !menuOpen) emit('call', { hit, source }); };
  const doSlap = () => { if (!paused && !menuOpen && performance.now() - menuClosedAt > SLAP_GUARD) emit('slap', pick()); };
  const pause = () => { if (!paused) emit('pause'); };

  // ---------- desktop ----------
  const locked = () => document.pointerLockElement === canvas;
  function lock() { if (!nolock && !touch && !locked()) canvas.requestPointerLock?.()?.catch?.(() => {}); }
  const DIGITS = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3, Digit5: 4, Numpad1: 0, Numpad2: 1, Numpad3: 2, Numpad4: 3, Numpad5: 4 };
  addEventListener('keydown', e => {
    if (e.repeat && (e.code === 'KeyE' || e.code in DIGITS)) return;
    if (menuOpen && e.code in DIGITS) { emit('menuKey', DIGITS[e.code]); return; }
    if (menuOpen && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) { emit('menuMove', e.code === 'ArrowUp' ? -1 : 1); return; }
    if (menuOpen && (e.code === 'Enter' || e.code === 'Space')) { emit('menuPick'); return; }
    keys.add(e.code);
    if (e.code === 'KeyE') doCall('key');
    if (e.code === 'Escape' && (nolock || touch)) pause();
  });
  addEventListener('keyup', e => { keys.delete(e.code); if (e.code === 'KeyE') emit('callEnd', 'key'); });
  // Mouse buttons from the e.buttons mask: while one button is held, pressing another fires pointermove (not pointerdown) in the
  // Pointer Events model, so 「按住右鍵、左鍵確定」 needs the edges of the mask. Babylon preventDefaults pointerdown, which also
  // suppresses the compat mousedown/mouseup events, so pointer events are the only source.
  let drag = null, btn = 0;
  function mouseButtons(e, onCanvas) {
    if (touch || e.pointerType !== 'mouse') return;
    const now = e.buttons, down = now & ~btn, up = btn & ~now; btn = now;
    if (down & 2 && (onCanvas || locked())) doCall('mouse');
    if (up & 2) emit('callEnd', 'mouse');
    if (down & 1) {
      if (menuOpen) { if (locked()) emit('menuPick'); } // without lock the option under the cursor handles its own click
      else if (onCanvas) {
        if (nolock) drag = { moved: 0 };
        else if (!locked()) lock(); // the click that grabs the pointer is not a slap
        else doSlap();
      }
    }
    if (up & 1) { if (drag && drag.moved < 6 && !menuOpen) doSlap(); drag = null; }
  }
  canvas.addEventListener('pointerdown', e => mouseButtons(e, true));
  addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || touch) return;
    if (e.buttons !== btn) mouseButtons(e, e.target === canvas);
    if (paused) return;
    if (menuOpen) {
      if (locked()) { menuAcc += e.movementY; while (Math.abs(menuAcc) >= MENU_STEP) { const d = Math.sign(menuAcc); menuAcc -= d * MENU_STEP; emit('menuMove', d); } }
      return;
    }
    if (locked()) turn(e.movementX * MOUSE, e.movementY * MOUSE, 'mouse');
    else if (nolock && drag) { drag.moved += Math.abs(e.movementX) + Math.abs(e.movementY); turn(e.movementX * MOUSE * 1.6, e.movementY * MOUSE * 1.6, 'mouse'); }
  });
  addEventListener('pointerup', e => mouseButtons(e, e.target === canvas));
  addEventListener('wheel', e => { if (menuOpen && !touch) emit('menuMove', Math.sign(e.deltaY)); }, { passive: true });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  document.addEventListener('pointerlockchange', () => { if (!locked() && !nolock && !touch) pause(); });
  addEventListener('blur', () => { keys.clear(); btn = 0; emit('callEnd', 'key'); emit('callEnd', 'mouse'); if (!nolock) pause(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && !nolock) pause(); });

  // 轉身甩包：快甩偵測與 ease-out 轉身
  let swingMode = false, spin = null, flickRest = 0;
  const SPIN_HOLD = .12, SPIN_BACK = .35; // 甩完停 0.12 s，再花 0.35 s 自動轉回原本的朝向
  const flickLog = []; // [{ t, dx }]：最近的水平轉動
  function turn(dx, dy, source = null) {
    if (!spin) player.yaw += dx; // 轉身中不吃水平輸入（否則會轉過頭）
    player.pitch = Math.max(-1.2, Math.min(1.2, player.pitch + dy));
    if (!swingMode || !source || spin || paused || menuOpen) return;
    const now = performance.now();
    if (now < flickRest) return;
    flickLog.push({ t: now, dx, dy });
    while (flickLog.length && now - flickLog[0].t > FLICK_WINDOW) flickLog.shift();
    let sx = 0, sy = 0; for (const e of flickLog) { sx += e.dx; sy += Math.abs(e.dy); }
    const need = source === 'touch' ? FLICK_TOUCH : FLICK_MOUSE;
    if (Math.abs(sx) < need || sy > Math.abs(sx) * .5) return;
    const dir = Math.sign(sx), yaw0 = player.yaw - sx; // 這一甩開始前的朝向
    flickLog.length = 0; flickRest = now + FLICK_REST;
    emit('flick', { dir, yaw0, source });
  }

  // ---------- touch ----------
  const ui = { root: $('touch'), stickEl: $('tStick'), look: $('tLook'), call: $('tCall'), slap: $('tSlap'), pause: $('tPause'), portrait: $('portrait') };
  if (touch && ui.root) {
    ui.root.hidden = false;
    const knob = ui.stickEl.firstElementChild;
    let stickId = null;
    const moveStick = e => {
      const r = ui.stickEl.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, max = r.width / 2 - 10;
      let dx = e.clientX - cx, dy = e.clientY - cy; const len = Math.hypot(dx, dy);
      if (len > max) { dx *= max / len; dy *= max / len; }
      stick.x = dx / max; stick.y = -dy / max; knob.style.transform = `translate(${dx}px, ${dy}px)`;
    };
    ui.stickEl.addEventListener('pointerdown', e => { stickId = e.pointerId; ui.stickEl.setPointerCapture(e.pointerId); moveStick(e); });
    ui.stickEl.addEventListener('pointermove', e => { if (e.pointerId === stickId) moveStick(e); });
    const endStick = e => { if (e.pointerId !== stickId) return; stickId = null; stick.x = stick.y = 0; knob.style.transform = ''; };
    ui.stickEl.addEventListener('pointerup', endStick); ui.stickEl.addEventListener('pointercancel', endStick);
    // Right-half drag turns the view; holding still on a passenger for LONG_PRESS s opens the 喂 menu on that passenger.
    // The left half (outside the stick) has no touch layer: touches land on the canvas, where a long-press works too (no turning).
    const looks = new Map(), LONG_PRESS = 350;
    const startPress = (el, turns) => e => {
      if (e.pointerType === 'mouse') return;
      const p = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, timer: 0, turns };
      p.timer = setTimeout(() => { p.timer = 0; if (!paused && !menuOpen) { const hit = pickAt(p.x0, p.y0); if (hit) doCall('hold', hit); } }, LONG_PRESS);
      looks.set(e.pointerId, p); try { el.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    };
    const movePress = e => {
      const p = looks.get(e.pointerId); if (!p || paused || menuOpen) return;
      if (p.timer && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > 10) { clearTimeout(p.timer); p.timer = 0; }
      if (p.turns) turn((e.clientX - p.x) * DRAG, (e.clientY - p.y) * DRAG, 'touch');
      p.x = e.clientX; p.y = e.clientY;
    };
    const endLook = e => { const p = looks.get(e.pointerId); if (p?.timer) clearTimeout(p.timer); looks.delete(e.pointerId); };
    for (const [el, turns] of [[ui.look, true], [canvas, false]]) {
      el.addEventListener('pointerdown', startPress(el, turns)); el.addEventListener('pointermove', movePress);
      el.addEventListener('pointerup', endLook); el.addEventListener('pointercancel', endLook);
    }
    const press = (el, f) => el.addEventListener('pointerdown', e => { e.preventDefault(); f(); });
    press(ui.call, () => doCall('touch')); press(ui.slap, doSlap);
    press(ui.pause, () => emit('pause'));
  }
  const isPortrait = () => touch && innerHeight > innerWidth;
  const orient = () => { if (ui.portrait) ui.portrait.hidden = !isPortrait(); if (isPortrait()) pause(); };
  addEventListener('resize', orient); orient();

  // ---------- collision ----------
  function resolve() {
    const b = colliders?.bounds;
    for (let pass = 0; pass < 3; pass++) {
      for (const o of colliders?.circles || []) pushCircle(o.x, o.z, o.r);
      for (const o of obstacles()) pushCircle(o.x, o.z, o.r ?? .22);
      for (const q of colliders?.boxes || []) {
        const cx = Math.max(q.minX, Math.min(q.maxX, player.x)), cz = Math.max(q.minZ, Math.min(q.maxZ, player.z));
        const dx = player.x - cx, dz = player.z - cz, d = Math.hypot(dx, dz);
        if (d >= RADIUS) continue;
        if (d > 1e-6) { player.x = cx + dx / d * RADIUS; player.z = cz + dz / d * RADIUS; }
        else { // centre inside the box: leave by the nearest face
          const opts2 = [[q.minX - RADIUS - player.x, 0], [q.maxX + RADIUS - player.x, 0], [0, q.minZ - RADIUS - player.z], [0, q.maxZ + RADIUS - player.z]];
          const [mx, mz] = opts2.sort((a, c) => Math.hypot(...a) - Math.hypot(...c))[0]; player.x += mx; player.z += mz;
        }
      }
      if (b) { player.x = Math.max(b.minX + RADIUS, Math.min(b.maxX - RADIUS, player.x)); player.z = Math.max(b.minZ + RADIUS, Math.min(b.maxZ - RADIUS, player.z)); }
    }
  }
  function pushCircle(x, z, r) {
    const dx = player.x - x, dz = player.z - z, d = Math.hypot(dx, dz), min = r + RADIUS;
    if (d >= min) return;
    if (d < 1e-6) { player.x += min; return; }
    player.x = x + dx / d * min; player.z = z + dz / d * min;
  }

  function update(dt) {
    const px0 = player.x, pz0 = player.z;
    if (spin) { // 轉身甩包：ease-out（cubic）轉到 spin.to，停一下，再 ease-in-out 轉回 spin.back
      spin.t += dt;
      const { dur } = spin, tHold = dur + SPIN_HOLD, tEnd = tHold + SPIN_BACK;
      if (spin.t < dur) { const u = spin.t / dur, k = 1 - (1 - u) ** 3; player.yaw = spin.from + (spin.to - spin.from) * k; }
      else if (spin.back == null || spin.t < tHold) player.yaw = spin.to;
      else if (spin.t < tEnd) { const u = (spin.t - tHold) / SPIN_BACK, k = u < .5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2; player.yaw = spin.to + (spin.back - spin.to) * k; }
      if (spin.t >= (spin.back == null ? dur : tEnd)) { if (spin.back != null) player.yaw = spin.back; spin = null; }
    }
    if (!paused && !menuOpen) {
      const ks = .9 * dt;
      if (keys.has('ArrowLeft')) turn(-ks * 1.6, 0); if (keys.has('ArrowRight')) turn(ks * 1.6, 0);
      if (keys.has('ArrowUp')) turn(0, -ks); if (keys.has('ArrowDown')) turn(0, ks);
      let f = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0) + stick.y, s = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0) + stick.x;
      const len = Math.hypot(f, s); if (len > 1) { f /= len; s /= len; }
      if (len > .05) {
        const v = walkSpeed * speedFactor * dt, sy = Math.sin(player.yaw), cy = Math.cos(player.yaw);
        player.x += (sy * f + cy * s) * v; player.z += (cy * f - sy * s) * v;
      }
      resolve();
    }
    // head bob from distance actually walked (none when blocked), so the view feels grounded
    const moved = Math.hypot(player.x - px0, player.z - pz0);
    bob += Math.min(moved * 5.2, 11 * dt); // cap step rate (~1.75 Hz) so fast walking doesn't jitter bobAmp += ((moved > 1e-4 ? .028 : 0) - bobAmp) * (1 - Math.exp(-10 * dt));
    camera.position.set(player.x, player.eye + Math.sin(bob) * bobAmp - bobAmp * .5, player.z);
    camera.rotation.set(player.pitch, player.yaw, 0);
    camera.upVector.set(0, 1, 0); // never let a stale, tilted upVector survive (Babylon only refreshes it when rotation.z changes)
  }

  return {
    camera, update, pick, pickAt, lock, isTouch: touch, isPortrait,
    getPlayer: () => ({ x: player.x, z: player.z, yaw: player.yaw, pitch: player.pitch }),
    teleport: p => { for (const k of ['x', 'z', 'yaw', 'pitch']) if (p[k] != null) player[k] = p[k]; }, // automated tests only
    /** Final movement multiplier (core's moveSpeedFactor already includes crowding). */
    setSpeedFactor(f) { speedFactor = Math.max(0, Math.min(1, f)); },
    setPlayer(p) { Object.assign(player, p); },
    onCall: f => listeners.call.push(f), onCallEnd: f => listeners.callEnd.push(f), onSlap: f => listeners.slap.push(f), onPause: f => listeners.pause.push(f),
    onMenuKey: f => listeners.menuKey.push(f), onMenuMove: f => listeners.menuMove.push(f), onMenuPick: f => listeners.menuPick.push(f),
    setMenuOpen(b) { if (menuOpen && !b) menuClosedAt = performance.now(); menuOpen = !!b; menuAcc = 0; },
    /** Mobile button glow: 巴掌 when the aimed passenger is taunting within reach; 喂 when someone is within call-out range. */
    setSlapReady(state) { ui.slap?.classList.toggle('ready', state === 'ready'); ui.slap?.classList.toggle('reach', state === 'reach'); }, // 'ready' 紅底（嗆聲中）、'reach' 黃框（1.2 m 內有人）、'' 平常
    setCallReady(b) { ui.call?.classList.toggle('ready', !!b); },
    /** 手機兩顆鈕的字（糾察隊：喂！／修正他；搗蛋鬼：吃／撞！）。 */
    setButtons({ call, slap } = {}) { if (ui.call && call != null) { ui.call.textContent = call; ui.call.style.removeProperty('--cd'); ui.call.classList.remove('cooling'); } if (ui.slap && slap != null) ui.slap.textContent = slap; },
    /** 左邊那顆鈕的倒數環：frac 1 → 0（0 = 可以按）；text 是鈕上的字（倒數秒數或原本的字）。 */
    setCallCooldown(frac, text) {
      if (!ui.call) return;
      ui.call.classList.toggle('cooling', frac > 0); ui.call.style.setProperty('--cd', frac.toFixed(3));
      if (text != null && ui.call.textContent !== text) ui.call.textContent = text;
    },
    setPaused(b) { paused = !!b; if (b) { keys.clear(); stick.x = stick.y = 0; spin = null; } },
    /** 《捷運搗蛋鬼》：開啟快甩偵測（onFlick）。 */
    setSwingMode(b) { swingMode = !!b; flickLog.length = 0; spin = null; },
    onFlick: f => listeners.flick.push(f),
    /** 轉身：視角在 dur 秒內 ease-out 轉到 toYaw（隨 update(dt) 推進，dt = 0 時停住）。 */
    spin(toYaw, dur = .25, backYaw = null) { spin = { from: player.yaw, to: toYaw, back: backYaw, t: 0, dur }; flickLog.length = 0; },
    get spinning() { return !!spin && spin.t < spin.dur; }, // 只算甩出去那一段（雷達亮掃過的範圍用）；轉回來的期間 spin 仍擋住水平輸入
  };
}
