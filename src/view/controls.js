// 第一人稱操作：桌機 WASD + Pointer Lock 滑鼠 + E 拍肩 + 左鍵巴掌 + Esc 暫停；手機橫向搖桿／右半拖曳／拍肩與巴掌兩鈕／暫停鈕（DOM id 見 index.html）。
// export createControls(B, scene, canvas, { colliders, obstacles:()=>[{x,z,r}], pickPredicate, nolock, touch, start:{x,z,yaw} }) →
//   { camera, update(dt), getPlayer()→{x,z,yaw,pitch}, setSpeedFactor(f), onTap(cb({id,distance}|null)), onSlap(cb), onPause(cb), pick(), setSlapReady(b), setTapReady(b), setPaused(b), lock(), isTouch, isPortrait() }

const RADIUS = .22, WALK = 6.0, EYE = 1.6, PICK_RANGE = 3, MOUSE = .0022, DRAG = .0055;

export function createControls(B, scene, canvas, opts = {}) {
  const { colliders, obstacles = () => [], pickPredicate = () => false, nolock = false } = opts;
  const $ = id => document.getElementById(id);
  const touch = opts.touch ?? (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window);
  const start = opts.start || { x: 0, z: -9.6, yaw: 0 };
  const player = { x: start.x, z: start.z, yaw: start.yaw, pitch: 0, eye: EYE };

  const camera = new B.UniversalCamera('eye', new B.Vector3(player.x, EYE, player.z), scene);
  // Horizontal-fixed FOV: a vertical-fixed 66° stretched past 100° wide on 2:1 windows and made the floor feel far away.
  camera.inputs.clear(); camera.minZ = .05; camera.maxZ = 80; camera.fovMode = B.Camera.FOVMODE_HORIZONTAL_FIXED; camera.fov = 1.5;
  let bob = 0, bobAmp = 0;
  scene.activeCamera = camera;

  const keys = new Set(), listeners = { tap: [], slap: [], pause: [] };
  const emit = (k, v) => { for (const f of listeners[k]) f(v); };
  let speedFactor = 1, paused = false, slapReady = false, tapReady = true;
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
  const doTap = () => { if (!paused && tapReady) emit('tap', pick()); };
  const doSlap = () => { if (!paused) emit('slap'); };
  const pause = () => { if (!paused) emit('pause'); };

  // ---------- desktop ----------
  const locked = () => document.pointerLockElement === canvas;
  function lock() { if (!nolock && !touch && !locked()) canvas.requestPointerLock?.()?.catch?.(() => {}); }
  addEventListener('keydown', e => {
    if (e.repeat && (e.code === 'KeyE')) return;
    keys.add(e.code);
    if (e.code === 'KeyE') doTap();
    if (e.code === 'Escape' && (nolock || touch)) pause();
  });
  addEventListener('keyup', e => { keys.delete(e.code); });
  let drag = null;
  // Babylon preventDefaults pointerdown, which suppresses the compat mousedown/mouseup events, so listen to pointer events.
  canvas.addEventListener('pointerdown', e => {
    if (touch || e.pointerType !== 'mouse') return;
    if (nolock) { drag = { x: e.clientX, y: e.clientY, moved: 0, button: e.button }; return; }
    if (!locked()) { lock(); return; } // the click that grabs the pointer is not a slap
    if (e.button === 0) doSlap();
  });
  addEventListener('pointermove', e => {
    if (paused || touch || e.pointerType !== 'mouse') return;
    if (locked()) turn(e.movementX * MOUSE, e.movementY * MOUSE);
    else if (nolock && drag) { drag.moved += Math.abs(e.movementX) + Math.abs(e.movementY); turn(e.movementX * MOUSE * 1.6, e.movementY * MOUSE * 1.6); }
  });
  addEventListener('pointerup', e => { if (e.pointerType !== 'mouse') return; if (drag && drag.button === 0 && e.button === 0 && drag.moved < 6) doSlap(); drag = null; });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  document.addEventListener('pointerlockchange', () => { if (!locked() && !nolock && !touch) pause(); });
  addEventListener('blur', () => { keys.clear(); if (!nolock) pause(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && !nolock) pause(); });

  function turn(dx, dy) { player.yaw += dx; player.pitch = Math.max(-1.2, Math.min(1.2, player.pitch + dy)); }

  // ---------- touch ----------
  const ui = { root: $('touch'), stickEl: $('tStick'), look: $('tLook'), tap: $('tTap'), slap: $('tSlap'), pause: $('tPause'), portrait: $('portrait') };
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
    const looks = new Map();
    ui.look.addEventListener('pointerdown', e => { looks.set(e.pointerId, { x: e.clientX, y: e.clientY }); ui.look.setPointerCapture(e.pointerId); });
    ui.look.addEventListener('pointermove', e => { const p = looks.get(e.pointerId); if (!p || paused) return; turn((e.clientX - p.x) * DRAG, (e.clientY - p.y) * DRAG); p.x = e.clientX; p.y = e.clientY; });
    const endLook = e => looks.delete(e.pointerId);
    ui.look.addEventListener('pointerup', endLook); ui.look.addEventListener('pointercancel', endLook);
    const press = (el, f) => el.addEventListener('pointerdown', e => { e.preventDefault(); f(); });
    press(ui.tap, doTap); press(ui.slap, () => { if (slapReady) doSlap(); });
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
    if (!paused) {
      const ks = .9 * dt;
      if (keys.has('ArrowLeft')) turn(-ks * 1.6, 0); if (keys.has('ArrowRight')) turn(ks * 1.6, 0);
      if (keys.has('ArrowUp')) turn(0, -ks); if (keys.has('ArrowDown')) turn(0, ks);
      let f = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0) + stick.y, s = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0) + stick.x;
      const len = Math.hypot(f, s); if (len > 1) { f /= len; s /= len; }
      if (len > .05) {
        const v = WALK * speedFactor * dt, sy = Math.sin(player.yaw), cy = Math.cos(player.yaw);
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
    camera, update, pick, lock, isTouch: touch, isPortrait,
    getPlayer: () => ({ x: player.x, z: player.z, yaw: player.yaw, pitch: player.pitch }),
    teleport: p => { for (const k of ['x', 'z', 'yaw', 'pitch']) if (p[k] != null) player[k] = p[k]; }, // automated tests only
    /** Final movement multiplier (core's moveSpeedFactor already includes crowding). */
    setSpeedFactor(f) { speedFactor = Math.max(0, Math.min(1, f)); },
    setPlayer(p) { Object.assign(player, p); },
    onTap: f => listeners.tap.push(f), onSlap: f => listeners.slap.push(f), onPause: f => listeners.pause.push(f),
    setSlapReady(b) { slapReady = !!b; if (ui.slap) ui.slap.disabled = !b; },
    setTapReady(b) { tapReady = !!b; if (ui.tap) ui.tap.disabled = !b; },
    setPaused(b) { paused = !!b; if (b) { keys.clear(); stick.x = stick.y = 0; } },
  };
}
