// 全畫面 DOM 疊層：D1 標題、暫停、D7 結算、D8 上脆結局（A／B），以及場景上方的標籤層（打錯時的罵人對話框、debug 違規者標記）與巴掌特效。
// export createScreens({ stations }) → { showTitle(onStart, ready?), showPause(onResume), showResults(res, info, onAgain), showEnding(kind, res, info, onAgain),
//   showPause(onResume, touch), hide(), visible, slapFx(good), label(key, text, cls) → el, bubble(key, html, cls) → el（乘客對話泡泡）, sweepLabels() }
// info：{ bonus, station }（station 為停下來的站表物件）。

import { VTYPES } from '../core/config.js';

const VLABEL = { backpack: '背包不手提', drama: '外放 AI 短劇', door: '死守門口', gum: '吃鹹酥雞', yield: '讓座俠' };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const clock = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

export function createScreens({ stations, shortEnd, fullTime, shortTime }) {
  const layer = document.createElement('div'); layer.id = 'screens'; document.body.append(layer);
  const labels = document.createElement('div'); labels.id = 'labels'; document.body.append(labels);
  const fx = document.createElement('div'); fx.className = 'slapfx'; fx.hidden = true; fx.innerHTML = '<span class="hand">✋</span><span class="pa">啪！</span>'; document.body.append(fx);
  let fxTimer = null;
  const labelEls = new Map();

  function show(html, cls) {
    layer.className = 'scr ' + cls; layer.innerHTML = html; layer.hidden = false;
    return layer;
  }
  function routeSvg() {
    const n = stations.length, x0 = 70, x1 = 930, dx = (x1 - x0) / (n - 1);
    let dots = '';
    stations.forEach((s, i) => {
      const x = x0 + i * dx, big = s.transfer || s.hub || i === 0 || i === n - 1;
      dots += `<circle cx="${x.toFixed(1)}" cy="30" r="${big ? 9 : 5.5}" class="${big ? 'big' : ''}"/>`;
      if (i === 0 || i === n - 1 || i === shortEnd || s.hub) dots += `<text x="${x.toFixed(1)}" y="62" text-anchor="middle">${esc(s.name)}</text>`;
    });
    const xs = x0 + shortEnd * dx;
    return `<svg viewBox="0 0 1000 72" class="route" aria-label="紅線 ${n} 站示意"><line x1="${x0}" y1="30" x2="${x1}" y2="30"/><line class="seg" x1="${x0}" y1="30" x2="${xs.toFixed(1)}" y2="30"/>${dots}</svg>`;
  }

  return {
    /** ready: optional Promise (passenger models); the 上車 button stays disabled with a loading note until it settles. */
    showTitle(onStart, ready) {
      const last = stations.length - 1, se = stations[shortEnd];
      const el = show(`<div class="title-box">
        <div class="big">捷運<em>糾察隊</em></div>
        <div class="sub">紅線 R03 台北101/世貿 出發</div>
        ${routeSvg()}
        <div class="go-row">
          <button class="go" type="button" data-route="full">全程 上車 ▶<small>${esc(stations[last].name)} · ${last + 1} 站 · ${clock(fullTime)}</small></button>
          <button class="go alt" type="button" data-route="short">短程 上車 ▶<small>${esc(se.name)} · ${shortEnd + 1} 站 · ${clock(shortTime)}</small></button>
        </div>
        <div class="fine">規則都寫在車廂牆上的海報裡 · 桌機：WASD 移動／滑鼠 視角／按住 E（或右鍵）喂人、1–5 選一句／左鍵 修正他（只修正嗆你的人）／Esc 暫停</div>
      </div>`, 'title');
      const gos = [...el.querySelectorAll('.go')];
      for (const go of gos) {
        go.addEventListener('click', () => { if (!go.disabled) onStart(go.dataset.route); }); // no once: start() may bail out in portrait and must stay clickable
        go.addEventListener('pointerenter', () => el.querySelector('.route').classList.toggle('short', go.dataset.route === 'short'));
        go.addEventListener('focus', () => el.querySelector('.route').classList.toggle('short', go.dataset.route === 'short'));
      }
      if (ready) {
        for (const go of gos) { go.disabled = true; go.classList.add('wait'); }
        const done = () => { for (const go of gos) { if (go.isConnected) { go.disabled = false; go.classList.remove('wait'); } } };
        ready.then(done, done);
      }
    },
    showPause(onResume, touch) {
      const el = show(`<div class="pause-box">暫停中<small>${touch ? '點一下繼續' : '點擊畫面繼續'}</small></div>`, 'pause');
      el.addEventListener('click', onResume, { once: true });
    },
    showResults(res, info, onAgain) {
      const rows = VTYPES.map(k => `<tr><td>${VLABEL[k]}</td><td class="n">${res[k].caught}</td><td class="n">${res[k].missed}</td></tr>`).join('');
      const pct = Math.round(res.ratio * 100);
      const next = [[.4, '熱心乘客'], [.7, '捷運糾察隊長'], [.9, '紅線判官']].find(([m]) => res.ratio < m - 1e-9);
      let tip = '';
      if (next && res.denominator) { const need = Math.max(1, Math.ceil(next[0] * res.denominator - res.caught - 1e-9)); tip = `再抓 ${need} 人就是「${next[1]}」`; }
      else if (!next) tip = '紅線的秩序由你守護';
      const formula = `配合 ${res.complied} × 100 + 眼明手快 ${info.bonus} × 50 + 嗆聲被修正 ${res.tauntSlaps} × 150 − 打錯 ${res.wrongSlaps} × 150 = ${res.score}`;
      const el = show(`<div class="res-box">
        <div class="res-main">
          <h3>抵達 ${esc(info.station ? info.station.code + ' ' + info.station.name : '終點')} · ${info.route === 'short' ? '短程' : '全程'}紀錄</h3>
          <table><thead><tr><th>違規</th><th>抓到</th><th>漏網</th></tr></thead><tbody>${rows}
            <tr class="sep"><td colspan="3" class="stats">喂了 <b>${res.callOuts}</b> 次 · 乖乖配合 <b>${res.complied}</b> · 嗆聲被修正 <b>${res.tauntSlaps}</b></td></tr>
            <tr><td colspan="3" class="stats">喂錯人 <b>${res.wrongCalls}</b> 次 · 打錯人 <b>${res.wrongSlaps}</b> 次</td></tr></tbody></table>
        </div>
        <div class="titlebox"><small>抓到 ${res.caught} / ${res.denominator} · ${pct}%</small><div class="rank">${esc(res.title)}</div>
          <div class="score">${res.score} 分</div><small>${esc(tip)}</small></div>
        <div class="formula">${esc(formula)}</div>
        <button class="go again" type="button">再搭一次 ▶</button>
      </div>`, 'results');
      el.querySelector('.again').addEventListener('click', onAgain, { once: true });
    },
    showEnding(kind, res, info, onAgain) {
      const st = info.station || stations[0];
      const A = kind === 'A';
      const post = A ? {
        who: 'redline_daily_8', when: '3 分鐘前 · 淡水信義線',
        text: `捷運暴力男又出現了😡 剛剛在${st.name}附近連續打了三個人，第三個是我……有人認得嗎`,
        pic: '模糊偷拍：你舉起手的背影', acts: '♡ 2.1萬　💬 864　↻ 3,102',
        cms: [['north_beitou_cat', '紅線最近怎麼了'], ['guandu_bike_77', '已截圖報警'], ['xinyi_lunchbox', '看背影好像在哪看過…']],
        end: '遊戲中止：你被肉搜了',
      } : {
        who: 'tamsui_girl_0921', when: '剛剛 · 淡水信義線',
        text: '捷運上有個怪人一直對陌生人唸東唸西，叫沒背背包的人手提背包、叫沒在吃東西的人不要吃😨 大家搭紅線小心',
        pic: '模糊偷拍：你指著別人的樣子', acts: '♡ 8,450　💬 391　↻ 977',
        cms: [['shilin_night_owl', '是在玩什麼挑戰嗎'], ['jiantan_jog', `好像在${st.name}有看到`], ['minquan_w_rd', '他也叫我請戴耳機，我根本沒在看手機']],
        end: '遊戲中止：你被當成怪人',
      };
      const stat = `抓到 ${res.caught} · 打錯 ${res.wrongSlaps}/3 · 喂錯人 ${res.wrongCalls}/6 · 停在 ${st.code} ${st.name} · ${res.score} 分`;
      // 兩欄（col-l：貼文文字＋圖；col-r：互動、留言、數據、標語、按鈕）。桌機上下疊成一欄，矮螢幕（手機橫向）左右並排。
      const el = show(`<div class="post ${A ? 'a' : 'b'}">
        <div class="col col-l">
          <div class="hd"><span class="brand">脆</span><span class="parody">戲仿介面</span></div>
          <div class="who"><span class="av"></span><span><b>${post.who}</b><small>${post.when}</small></span></div>
          <p class="txt">${esc(post.text)}</p>
          <div class="pic ${A ? 'raise' : 'reach'}" role="img" aria-label="${esc(post.pic)}"><i class="fig"></i><i class="arm"></i><span>［${esc(post.pic)}］</span></div>
        </div>
        <div class="col col-r">
          <div class="acts">${post.acts}</div>
          <ul class="cms">${post.cms.map(([u, c]) => `<li><b>${u}</b>${esc(c)}</li>`).join('')}</ul>
          <div class="stat">${esc(stat)}</div>
          <div class="end">${post.end}</div>
          <button class="go again" type="button">再搭一次 ▶</button>
        </div>
      </div>`, 'ending');
      el.querySelector('.again').addEventListener('click', onAgain, { once: true });
    },
    hide() { layer.hidden = true; layer.innerHTML = ''; },
    get visible() { return !layer.hidden; },
    slapFx(good) {
      fx.className = 'slapfx ' + (good ? 'good' : 'bad'); fx.hidden = false;
      fx.style.animation = 'none'; void fx.offsetWidth; fx.style.animation = '';
      clearTimeout(fxTimer); fxTimer = setTimeout(() => { fx.hidden = true; }, 450);
    },
    /** Screen-space label keyed by `key`; position with el.style.transform. Returns the element. */
    label(key, text, cls) {
      let el = labelEls.get(key);
      if (!el) { el = document.createElement('div'); labels.append(el); labelEls.set(key, el); }
      el.className = 'lbl ' + cls; if (el.textContent !== text) el.textContent = text;
      el.dataset.seen = '1';
      return el;
    },
    /** Like label(), but html is trusted markup (speech bubbles: pre-split lines with <br>); only rewritten when it changes. */
    bubble(key, html, cls) {
      let el = labelEls.get(key);
      if (!el) { el = document.createElement('div'); labels.append(el); labelEls.set(key, el); }
      const led = el.classList.contains('led'); // main.js 管的「改用引線」狀態，換 className 時保留
      el.className = 'lbl ' + cls + (led ? ' led' : '');
      if (el.dataset.html !== html) { // 換句：換字並輕輕彈一下（交替動畫名稱就能重播，不必強制排版）
        el.innerHTML = html; el.dataset.html = html;
        el.style.animationName = el.style.animationName === 'say-pop-a' ? 'say-pop-b' : 'say-pop-a';
      }
      el.dataset.seen = '1';
      return el;
    },
    /** Remove labels not touched (label()) since the previous sweep. */
    sweepLabels() {
      for (const [k, el] of labelEls) { if (el.dataset.seen) delete el.dataset.seen; else { el.remove(); labelEls.delete(k); } }
    },
  };
}
