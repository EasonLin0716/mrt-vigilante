// 喂選單（SPEC §6）：按住乘客時在他身旁跳出五個選項，風格參考 P5 戰鬥選單的斜切、跳動，但用台北捷運紅線的配色（紅、深藍、指標黃、白）。
// 純 DOM 疊層（#callmenu，z 8：在 #touch 之上、全畫面結算之下）；位置由 main.js 每幀投影乘客胸口後呼叫 place()。
// export createCallMenu({ options:[{id,text}], touch }) → { open({ cursor }), close(chosen?), isOpen, index, place(x, y), highlight(i), move(d),
//   setLeft(frac 0..1), onChoose(cb(i)), onCancel(cb()) }
// cursor：游標可用（手機、或桌機沒有 Pointer Lock）→ 選項可以點、點外面取消；Pointer Lock 下由 controls 轉來的數字鍵／滑鼠移動操作。

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function createCallMenu({ options, touch = false }) {
  const root = document.createElement('div');
  root.id = 'callmenu'; root.className = 'cm'; root.hidden = true;
  root.innerHTML = `<div class="cm-fx" aria-hidden="true"><i class="cm-lines"></i><i class="cm-bar-t"></i><i class="cm-bar-b"></i></div>
    <div class="cm-back"></div>
    <div class="cm-target" aria-hidden="true"><i></i></div>
    <div class="cm-box" role="menu" aria-label="叫他哪一句">
      <div class="cm-tag"><span>喂！</span></div>
      <ul class="cm-list">${options.map((o, i) => `<li class="cm-opt" role="menuitem" data-i="${i}" style="--i:${i}"><i class="cm-key">${i + 1}</i><span class="cm-txt">${esc(o.text)}</span></li>`).join('')}</ul>
      <div class="cm-meta"><span class="cm-hint"></span><b class="cm-time"><i></i></b></div>
    </div>`;
  document.body.append(root);
  const box = root.querySelector('.cm-box'), back = root.querySelector('.cm-back'), target = root.querySelector('.cm-target');
  const items = [...root.querySelectorAll('.cm-opt')], hint = root.querySelector('.cm-hint'), time = root.querySelector('.cm-time i');
  const on = { choose: [], cancel: [] };
  let open = false, index = 0, size = null, side = 1, outTimer = 0;

  function highlight(i) {
    index = Math.max(0, Math.min(items.length - 1, i));
    items.forEach((el, k) => el.classList.toggle('on', k === index));
  }
  for (const el of items) {
    const i = Number(el.dataset.i);
    el.addEventListener('pointerenter', e => { if (open && e.pointerType === 'mouse') highlight(i); });
    el.addEventListener('click', e => { e.stopPropagation(); if (open) { highlight(i); for (const f of on.choose) f(i); } });
  }
  back.addEventListener('pointerdown', e => { e.preventDefault(); if (open) for (const f of on.cancel) f(); });
  root.addEventListener('contextmenu', e => e.preventDefault()); // 沒有 Pointer Lock 時在選單上放開右鍵，不要跳出瀏覽器選單

  return {
    get isOpen() { return open; },
    get index() { return index; },
    open({ cursor = touch } = {}) {
      clearTimeout(outTimer);
      open = true; size = null;
      root.hidden = false;
      root.classList.remove('out'); root.classList.toggle('cursor', !!cursor);
      items.forEach(el => el.classList.remove('picked'));
      hint.textContent = touch ? '點一句叫他 · 點外面取消' : cursor ? '1–5 或點一句 · 放開 E 取消' : '1–5／滑鼠上下 · 左鍵確定 · 放開取消';
      highlight(touch ? -1 : 0);
      if (touch) items.forEach(el => el.classList.remove('on'));
      root.classList.remove('open'); void root.offsetWidth; root.classList.add('open'); // restart the pop-in animation
    },
    /** chosen: index of the picked option (plays a short confirm flash), or undefined to just vanish. */
    close(chosen) {
      if (!open) return;
      open = false;
      if (chosen == null) { root.hidden = true; return; }
      items[chosen]?.classList.add('picked');
      root.classList.add('out');
      outTimer = setTimeout(() => { root.hidden = true; root.classList.remove('out'); }, 220);
    },
    /** Anchor (CSS px) on the passenger's chest; the box sits beside it and is clamped on-screen. */
    place(x, y) {
      if (!open) return;
      const vw = innerWidth, vh = innerHeight;
      if (!size) { size = { w: box.offsetWidth, h: box.offsetHeight }; side = x + 30 + size.w <= vw - 8 ? 1 : -1; }
      const gap = Math.min(40, vw * .04);
      let bx = side > 0 ? x + gap : x - gap - size.w;
      if (bx + size.w > vw - 8 || bx < 8) { side = -side; bx = side > 0 ? x + gap : x - gap - size.w; } // flip once when it runs off
      bx = Math.max(8, Math.min(vw - size.w - 8, bx));
      const bar = vh * .07 + 4; // 上下的斜邊黑條（子彈時間的電影黑邊）裡面不放選項
      const by = Math.max(bar, Math.min(vh - size.h - bar, y - size.h * .42));
      box.style.transform = `translate(${bx.toFixed(1)}px, ${by.toFixed(1)}px)`;
      box.classList.toggle('left', side < 0);
      target.style.transform = `translate(${x.toFixed(1)}px, ${Math.max(bar + 26, Math.min(vh - bar - 26, y)).toFixed(1)}px)`;
    },
    highlight,
    move(d) { highlight(index < 0 ? 0 : (index + d + items.length) % items.length); },
    /** Remaining real-time fraction of the 4 s cap (the thin bar under the options). */
    setLeft(frac) { time.style.transform = `scaleX(${Math.max(0, Math.min(1, frac)).toFixed(3)})`; },
    onChoose: f => on.choose.push(f),
    onCancel: f => on.cancel.push(f),
  };
}
