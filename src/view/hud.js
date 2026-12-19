// DOM 疊層 HUD：準心、巴掌窗口倒數環、短暫浮字、整局第一次的「左鍵 巴掌」提示、暫停幕、?debug=1 的 FPS。
// export createHud(root = #hud, { touch }) → { setWindow(left, total=2), float(text, kind 'good'|'bonus'|'bad'), showSlapHintOnce(), setAim(bool),
//   setPaused(bool, text), setDebug(text|null) }

export function createHud(root = document.getElementById('hud'), { touch = false } = {}) {
  root.innerHTML = '';
  const el = (cls, html = '') => { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; root.append(d); return d; };
  const cross = el('crosshair');
  const R = 34, C = 2 * Math.PI * R;
  const ring = el('ring', `<svg viewBox="0 0 76 76" width="76" height="76"><circle class="track" cx="38" cy="38" r="${R}"/><circle class="bar" cx="38" cy="38" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="0"/></svg>`);
  const bar = ring.querySelector('.bar'), num = el('ring-num');
  ring.hidden = num.hidden = true;
  let hinted = false, hint = null, pauseEl = null, debugEl = null;

  return {
    /** left: seconds remaining in the slap window, or null/≤0 to hide the ring. */
    setWindow(left, total = 2) {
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
      hint = el('hint', touch ? '按 <b>巴掌</b>' : '<kbd>左鍵</kbd>巴掌');
    },
    setAim(on) { cross.classList.toggle('hot', !!on); },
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
