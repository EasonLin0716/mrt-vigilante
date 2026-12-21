// DOM 疊層 HUD：準心、嗆聲窗口倒數環、短暫浮字、喂提示（用過一次就不再出現）、整局第一次有人嗆聲時的「左鍵 巴掌」提示、暫停幕、?debug=1 的 FPS。
// export createHud(root = #hud, { touch }) → { setWindow(left, total=3), float(text, kind 'good'|'bonus'|'bad'), showSlapHintOnce(), setAim(level 0|1|2),
//   setCallHint(bool), callHintDone(), toast(text), setPaused(bool, text), setDebug(text|null) }

export function createHud(root = document.getElementById('hud'), { touch = false } = {}) {
  root.innerHTML = '';
  const el = (cls, html = '') => { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; root.append(d); return d; };
  const cross = el('crosshair');
  const R = 34, C = 2 * Math.PI * R;
  const ring = el('ring', `<svg viewBox="0 0 76 76" width="76" height="76"><circle class="track" cx="38" cy="38" r="${R}"/><circle class="bar" cx="38" cy="38" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="0"/></svg>`);
  const bar = ring.querySelector('.bar'), num = el('ring-num');
  ring.hidden = num.hidden = true;
  let hinted = false, hint = null, pauseEl = null, debugEl = null, callHint = null, callHintUsed = false;

  return {
    /** left: seconds remaining in the taunt window (game time), or null/≤0 to hide the ring. */
    setWindow(left, total = 3) {
      const on = left != null && left > 0;
      ring.hidden = num.hidden = !on;
      if (!on) { if (hint) { hint.remove(); hint = null; } return; }
      bar.setAttribute('stroke-dashoffset', String(C * (1 - Math.min(1, left / total))));
      num.textContent = left.toFixed(1);
    },
    float(text, kind = 'good') {
      const f = el('floater ' + kind, text);
      if (kind === 'bonus') f.style.top = 'calc(50% + 2px)';
      setTimeout(() => f.remove(), 1000);
    },
    showSlapHintOnce() {
      if (hinted) return; hinted = true;
      hint = el('hint taunt', touch ? '他嗆你！按 <b>修正他</b>' : '他嗆你！<kbd>左鍵</kbd>修正他');
    },
    /** 0 = nobody, 1 = a passenger within call-out range (yellow), 2 = a taunter within slap reach (red). */
    setAim(level) { cross.classList.toggle('hot', level === 1); cross.classList.toggle('slap', level === 2); },
    /** 「按住 E 喂他」 under the crosshair while aiming at someone in range, until the menu has been used once. */
    setCallHint(on) {
      on = on && !callHintUsed;
      if (on && !callHint) callHint = el('hint call', touch ? '按 <b>喂！</b> 或長按乘客' : '按住 <kbd>E</kbd> 喂他');
      if (!on && callHint) { callHint.remove(); callHint = null; }
    },
    callHintDone() { callHintUsed = true; this.setCallHint(false); },
    toast(text) { const t = el('toast', ''); t.textContent = text; setTimeout(() => t.remove(), 1100); },
    setPaused(on, text = touch ? '暫停中 · 點一下繼續' : '暫停中 · 點擊畫面繼續') {
      if (on && !pauseEl) { pauseEl = el('paused', text); }
      if (!on && pauseEl) { pauseEl.remove(); pauseEl = null; }
      return pauseEl;
    },
    setDebug(text) {
      if (text == null) { debugEl?.remove(); debugEl = null; return; }
      if (!debugEl) debugEl = el('fps');
      debugEl.textContent = text;
    },
  };
}
