// DOM 疊層 HUD：準心、嗆聲窗口倒數環、短暫浮字、喂提示（用過一次就不再出現）、整局第一次有人嗆聲時的「左鍵 巴掌」提示、暫停幕、?debug=1 的 FPS。
// export createHud(root = #hud, { touch }) → { setWindow(left, total=3), float(text, kind 'good'|'bonus'|'bad'), showSlapHintOnce(), setAim(level 0|1|2),
//   setCallHint(bool), callHintDone(), toast(text), playerSay(text), setPaused(bool, text), setDebug(text|null) }
// 《捷運搗蛋鬼》（createHud(root, { touch, mode: 'prank' })）多一條上方資訊列與這些方法：
//   setPrank({ score, fails, maxFails, guard:{ present, onBoard, distance, inRange, leaving }, canBump, eatLeft, bitesLeft, caught, blocking })
//     blocking：站在開著的門口（卡門中）→ 下方雷達上面一個小標籤「卡門中」（保全 7 m 內變紅）。
//     上方：分數、失誤 ✕✕✕、保全距離（不在車上「—」、7 m 外綠色公尺數、7 m 內紅色閃爍）；畫面左右下緣的背包肩帶；桌機下方的按鍵提示（E 帶冷卻秒數）。
//   banner(text, kind 'warn'|'ok'|'info'|'bad')（上方提示，約 2.4 s）, flash()（失誤時畫面閃紅）, jolt()（撞到人時肩帶甩一下）,
//   swing(dir)（轉身甩包：背包從轉向的反側畫面邊緣甩進來再甩出去，CSS，不佔 draw call）,
//   setRadar({ items:[{ right, back, kind:'live'|'done'|'guard', hot, pulse }], swing:{ dir, turned }|null } | null)
//     後方雷達：畫面下方正中的半圓（一個 2D canvas），上＝正後方、左右＝玩家的左右；半徑 RADAR_M 公尺，距離開根號放大近處；
//     淡黃色的弧帶是背包掃得到的距離（swingInner–swingOuter），甩的時候掃過的那一塊變亮。items 的 right／back 是玩家座標（公尺）。
//   float(text, kind, i)：i = 同一甩的第幾個（往下錯開，不疊在一起）

const RADAR_M = 2.5, RW = 160, RH = 86, RCX = 80, RCY = 82, RR = 76; // 雷達：顯示範圍（公尺）、canvas 邏輯尺寸、圓心（底邊中央）、半徑（px）

export function createHud(root = document.getElementById('hud'), { touch = false, mode = 'vigilante', swingInner = .3, swingOuter = .8 } = {}) {
  root.innerHTML = '';
  const el = (cls, html = '') => { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; root.append(d); return d; };
  const cross = el('crosshair');
  const R = 34, C = 2 * Math.PI * R;
  const ring = el('ring', `<svg viewBox="0 0 76 76" width="76" height="76"><circle class="track" cx="38" cy="38" r="${R}"/><circle class="bar" cx="38" cy="38" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="0"/></svg>`);
  const bar = ring.querySelector('.bar'), num = el('ring-num');
  ring.hidden = num.hidden = true;
  let hinted = false, hint = null, pauseEl = null, debugEl = null, callHint = null, callHintUsed = false;
  root.classList.toggle('prank', mode === 'prank'); root.classList.toggle('touch', !!touch); root.classList.remove('jolt', 'swing-l', 'swing-r');

  // ---------- 《捷運搗蛋鬼》：上方資訊列、肩帶、按鍵提示（只在該模式建立） ----------
  let pk = null, bannerEl = null, bannerTimer = 0, flashEl = null;
  if (mode === 'prank') {
    cross.classList.add('soft');
    el('strap l'); el('strap r');
    const bar = el('pbar', `<span class="pb score"><small>分數</small><b>0</b></span>
      <span class="pb fails"><small>失誤</small><b></b></span>
      <span class="pb guard off"><small>保全</small><b>—</b><i></i></span>`);
    const keys = touch ? null : el('pkeys', '<span class="k bump"><kbd>左鍵</kbd>或快甩滑鼠 甩包</span><span class="k eat"><kbd>E</kbd><em>吃</em></span>');
    const blockTag = el('blocktag', '卡門中'); blockTag.hidden = true;
    const radar = el('radar', `<canvas width="${RW * 2}" height="${RH * 2}"></canvas>`), bagfx = el('bagfx', '<i></i>');
    pk = { bar, keys, blockTag, radar, rc: radar.firstChild.getContext('2d'), bagfx, radarOn: null, score: bar.querySelector('.score b'), fails: bar.querySelector('.fails b'), guard: bar.querySelector('.guard'), dist: bar.querySelector('.guard b'), note: bar.querySelector('.guard i'),
      keyBump: keys?.querySelector('.bump'), keyEat: keys?.querySelector('.eat'), eatText: keys?.querySelector('.eat em'), last: {} };
  }
  const mapR = d => RR * Math.sqrt(Math.min(d, RADAR_M) / RADAR_M); // 開根號：近處（背包掃得到的 0.3–0.8 m）放大
  function drawRadar(c, { items = [], swing = null }) {
    c.setTransform(2, 0, 0, 2, 0, 0); c.clearRect(0, 0, RW, RH);
    const U = -Math.PI / 2; // canvas 角度：正上方（＝正後方）
    // 底盤、距離圈（1 m、2 m）
    c.beginPath(); c.moveTo(RCX - RR - 2, RCY); c.arc(RCX, RCY, RR + 2, Math.PI, 0); c.closePath();
    c.fillStyle = 'rgba(12,16,34,.62)'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = 'rgba(255,255,255,.3)'; c.stroke();
    c.lineWidth = 1; c.strokeStyle = 'rgba(255,255,255,.12)';
    for (const m of [1, 2]) { c.beginPath(); c.arc(RCX, RCY, mapR(m), Math.PI, 0); c.stroke(); }
    // 背包掃得到的弧帶；甩的時候掃過的那一塊（從起點的正後方到現在的正後方）變亮
    const r0 = mapR(swingInner), r1 = mapR(swingOuter);
    const band = (a0, a1, fill) => { c.beginPath(); c.arc(RCX, RCY, r1, a0, a1); c.arc(RCX, RCY, r0, a1, a0, true); c.closePath(); c.fillStyle = fill; c.fill(); };
    band(Math.PI, 0, 'rgba(255,210,63,.16)');
    if (swing && swing.turned > 0) { const a = U + swing.dir * Math.min(Math.PI / 2, swing.turned); band(Math.min(U, a), Math.max(U, a), 'rgba(255,210,63,.5)'); }
    // 自己（底邊中央）與背包（正後方、弧帶中間）
    c.fillStyle = '#fff'; c.beginPath(); c.arc(RCX, RCY, 4, Math.PI, 0); c.fill();
    c.fillStyle = swing ? '#ffd23f' : 'rgba(255,210,63,.75)'; const by = RCY - (r0 + r1) / 2;
    c.fillRect(RCX - 4, by - 3.5, 8, 7);
    // 人：黃＝可以撞、灰＝撞過、紅＝保全（在範圍外也貼著外緣畫）；hot＝現在甩得到（外圈）；pulse＝剛被撞到（擴散的圈）
    const order = { done: 0, live: 1, guard: 2 };
    for (const it of items.slice().sort((a, b) => order[a.kind] - order[b.kind])) {
      const d = Math.hypot(it.right, it.back); if (d < 1e-3) continue;
      const k = mapR(d) / d, x = RCX + it.right * k, y = RCY - Math.max(0, it.back) * k;
      if (it.pulse > 0) { c.beginPath(); c.arc(x, y, 5 + (1 - it.pulse) * 12, 0, 7); c.lineWidth = 2; c.strokeStyle = `rgba(255,240,180,${it.pulse.toFixed(2)})`; c.stroke(); }
      c.beginPath(); c.arc(x, y, it.kind === 'guard' ? 6 : it.kind === 'live' ? 4.5 : 3.5, 0, 7);
      c.fillStyle = it.kind === 'guard' ? '#ff3b30' : it.kind === 'live' ? '#ffd23f' : '#8b8f99'; c.fill();
      c.lineWidth = it.kind === 'guard' ? 2 : 1.2; c.strokeStyle = it.kind === 'guard' ? '#fff' : 'rgba(0,0,0,.7)'; c.stroke();
      if (it.hot) { c.beginPath(); c.arc(x, y, 7.5, 0, 7); c.lineWidth = 1.5; c.strokeStyle = '#fff6c8'; c.stroke(); }
    }
  }
  const put = (key, value, apply) => { if (pk.last[key] !== value) { pk.last[key] = value; apply(value); } }; // 只在值變了才寫 DOM

  return {
    /** left: seconds remaining in the taunt window (game time), or null/≤0 to hide the ring. */
    setWindow(left, total = 3) {
      const on = left != null && left > 0;
      ring.hidden = num.hidden = !on;
      if (!on) { if (hint) { hint.remove(); hint = null; } return; }
      bar.setAttribute('stroke-dashoffset', String(C * (1 - Math.min(1, left / total))));
      num.textContent = left.toFixed(1);
    },
    float(text, kind = 'good', i = 0) {
      const f = el('floater ' + kind, text);
      if (kind === 'bonus') f.style.top = 'calc(50% + 2px)';
      if (i) f.style.top = `calc(50% - 30px + ${i * 32}px)`; // 一甩撞到好幾個：往下錯開
      setTimeout(() => f.remove(), 1000);
    },
    showSlapHintOnce() {
      if (hinted) return; hinted = true;
      hint = el('hint taunt', touch ? '他嗆你！按 <b>修正他</b>' : '他嗆你！<kbd>左鍵</kbd>修正他');
    },
    /** 0 = nobody, 1 = a passenger within call-out range (yellow), 2 = a taunter within slap reach (red). */
    setAim(level) { cross.classList.toggle('hot', level === 1); cross.classList.toggle('slap', level === 2); },
    /** 「按住 E 叫他」 under the crosshair while aiming at someone in range, until the menu has been used once. */
    setCallHint(on) {
      on = on && !callHintUsed;
      if (on && !callHint) callHint = el('hint call', touch ? '按 <b>喂！</b> 或長按乘客' : '按住 <kbd>E</kbd> 叫他');
      if (!on && callHint) { callHint.remove(); callHint = null; }
    },
    callHintDone() { callHintUsed = true; this.setCallHint(false); },
    toast(text) { const t = el('toast', ''); t.textContent = text; setTimeout(() => t.remove(), 1100); },
    /** 玩家自己說的話（第一人稱）：畫面下方正中一個白色泡泡、尾巴朝下指向玩家；同時只留一個，約 1.8 s。 */
    playerSay(text) { root.querySelector('.player-say')?.remove(); const t = el('player-say', ''); t.textContent = text; setTimeout(() => t.remove(), 1800); },
    setPaused(on, text = touch ? '暫停中 · 點一下繼續' : '暫停中 · 點擊畫面繼續') {
      if (on && !pauseEl) { pauseEl = el('paused', text); }
      if (!on && pauseEl) { pauseEl.remove(); pauseEl = null; }
      return pauseEl;
    },
    /** 《捷運搗蛋鬼》每幀同步（值沒變就不碰 DOM）。 */
    setPrank({ score = 0, fails = 0, maxFails = 3, guard = {}, canBump = false, eatLeft = 0, bitesLeft = 1, caught = false, blocking = false } = {}) {
      if (!pk) return;
      put('block', blocking ? (guard.inRange ? 'danger' : 'on') : '', v => { pk.blockTag.hidden = !v; pk.blockTag.classList.toggle('danger', v === 'danger'); });
      put('score', score, v => { pk.score.textContent = v.toLocaleString('en-US').replace('-', '−'); pk.score.parentNode.classList.toggle('neg', v < 0); });
      put('fails', fails + '/' + maxFails, () => { pk.fails.innerHTML = Array.from({ length: maxFails }, (_, i) => `<u class="${i < fails ? 'on' : ''}">✕</u>`).join(''); });
      const d = guard.onBoard && guard.distance != null ? guard.distance : null;
      put('gstate', caught ? 'near' : d == null ? 'off' : guard.inRange ? 'near' : 'far', v => { pk.guard.className = 'pb guard ' + v; });
      put('dist', caught ? '抓到' : d == null ? '—' : (d < 9.95 ? d.toFixed(1) : String(Math.round(d))) + ' m', v => { pk.dist.textContent = v; });
      put('note', caught ? '請下車' : d == null ? (guard.present ? '在月台上' : '不在車上') : guard.inRange ? '別動手！' : guard.leaving ? '要下車了' : '安全', v => { pk.note.textContent = v; });
      if (pk.keyBump) {
        put('canBump', !!canBump, v => pk.keyBump.classList.toggle('on', v));
        put('danger', !!guard.inRange && !caught, v => pk.keys.classList.toggle('danger', v)); // 保全在範圍內：按鍵提示也變警示色（和手機兩顆鈕一致）
        const text = bitesLeft <= 0 ? '吃完了' : eatLeft > 0 ? `吃（${Math.ceil(eatLeft)}）` : '吃';
        put('eat', (caught ? '×' : '') + text, () => { pk.eatText.textContent = text; pk.keyEat.classList.toggle('on', text === '吃' && !caught); }); // 被請下車的演出中不亮
      }
    },
    /** 上方提示（保全上車了、被抓到…），約 2.4 s 後消失；新的蓋掉舊的。 */
    banner(text, kind = 'info') {
      bannerEl?.remove(); clearTimeout(bannerTimer);
      bannerEl = el('banner ' + kind, ''); bannerEl.textContent = text;
      const mine = bannerEl; bannerTimer = setTimeout(() => { mine.remove(); if (bannerEl === mine) bannerEl = null; }, 2400);
    },
    /** 失誤：整個畫面閃一下紅。 */
    flash() { flashEl?.remove(); flashEl = el('redflash'); const mine = flashEl; setTimeout(() => mine.remove(), 600); },
    /** 撞到人：肩帶甩一下。 */
    jolt() { root.classList.remove('jolt'); void root.offsetWidth; root.classList.add('jolt'); },
    /** 轉身甩包：往右轉（dir +1）時背包從左緣甩進畫面、往左轉從右緣（包跟不上身體）。 */
    swing(dir) {
      if (!pk) return;
      const b = pk.bagfx; b.className = 'bagfx'; void b.offsetWidth; b.className = 'bagfx ' + (dir > 0 ? 'l' : 'r');
      root.classList.remove('swing-l', 'swing-r'); void root.offsetWidth; root.classList.add(dir > 0 ? 'swing-r' : 'swing-l');
    },
    /** 後方雷達（null＝收起來）。每幀重畫一個小 canvas，不動 DOM。 */
    setRadar(data) {
      if (!pk) return;
      const on = !!data;
      if (pk.radarOn !== on) { pk.radarOn = on; pk.radar.hidden = !on; }
      if (on) drawRadar(pk.rc, data);
    },
    setDebug(text) {
      if (text == null) { debugEl?.remove(); debugEl = null; return; }
      if (!debugEl) debugEl = el('fps');
      debugEl.textContent = text;
    },
  };
}
