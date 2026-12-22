// 全畫面 DOM 疊層：D1 標題、暫停、D7 結算、D8 上脆結局（A／B），以及場景上方的標籤層（打錯時的罵人對話框、debug 違規者標記）與巴掌特效。
// export createScreens({ stations }) → { showTitle(onStart, ready?), showPause(onResume), showResults(res, info, onAgain), showEnding(kind, res, info, onAgain),
//   showPause(onResume, touch), hide(), visible, slapFx(good), label(key, text, cls) → el, bubble(key, html, cls) → el（乘客對話泡泡）, sweepLabels() }
// info：{ bonus, station }（station 為停下來的站表物件）。
// 封面與《捷運搗蛋鬼》（docs/PRANKSTER-SPEC.md）：
//   showCover(onPick(mode 'vigilante'|'prank'), { touch })：兩張模式卡片；← → 或 Tab 換卡片、Enter 選。背景半透明，後面是活的車廂。
//   showPrankTitle(onStart, ready?, onCover)（規則摘要＋上車）, showPrankResults(res, info, onAgain, onCover), showTicket(res, info, onAgain, onCover)（結局 C 的惡搞罰單）
//   showTitle、showResults、showEnding 的最後一個參數 onCover 有給就多一顆「回封面」。

import { VTYPES, CONFIG } from '../core/config.js';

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

  /** 「上車」鈕：模型還沒載完先鎖著；「回封面」有給 callback 才接。 */
  function wireStart(el, onStart, ready, onCover) {
    const gos = [...el.querySelectorAll('.go[data-route]')];
    for (const go of gos) go.addEventListener('click', () => { if (!go.disabled) onStart(go.dataset.route); }); // no once: start() may bail out in portrait and must stay clickable
    if (ready) {
      for (const go of gos) { go.disabled = true; go.classList.add('wait'); }
      const done = () => { for (const go of gos) { if (go.isConnected) { go.disabled = false; go.classList.remove('wait'); } } };
      ready.then(done, done);
    }
    wireCover(el, onCover);
    return gos;
  }
  function wireCover(el, onCover) { const b = el.querySelector('.to-cover'); if (b) b.addEventListener('click', () => onCover(), { once: true }); }
  const coverBtn = (onCover, cls = 'go ghost') => onCover ? `<button class="${cls} to-cover" type="button">回封面</button>` : '';
  const backLink = onCover => onCover ? '<button class="back to-cover" type="button">‹ 回封面</button>' : '';
  const BADGE = (code) => `<span class="badge"><b>${code[0]}</b><i>${code.slice(1)}</i></span>`;
  // 封面卡片的圖示（純 SVG，不用外部圖片）
  const ICON = {
    // 糾察隊：對話框「喂！」加一隻舉起的手
    vigilante: `<svg viewBox="0 0 120 96" class="cv-icon" aria-hidden="true">
      <path d="M8 10h58a8 8 0 0 1 8 8v24a8 8 0 0 1-8 8H40L26 62V50H8a8 8 0 0 1-8-8V18a8 8 0 0 1 8-8z" fill="#fff"/>
      <text x="37" y="39" text-anchor="middle" font-size="24" font-weight="900" fill="#d7192f">喂！</text>
      <g fill="#ffd9b8" stroke="#14224f" stroke-width="3" stroke-linejoin="round">
        <rect x="80" y="18" width="8" height="30" rx="4"/><rect x="89" y="12" width="8" height="34" rx="4"/><rect x="98" y="15" width="8" height="32" rx="4"/><rect x="107" y="22" width="8" height="26" rx="4"/>
        <path d="M78 44h38v22a16 16 0 0 1-16 16h-8a14 14 0 0 1-14-14z"/><path d="M79 58l-9-10a5 5 0 0 1 8-6l8 8"/>
      </g>
      <g stroke="#ffd23f" stroke-width="4" stroke-linecap="round"><path d="M60 70l-10 8"/><path d="M64 80l-8 10"/><path d="M52 62l-12 4"/></g></svg>`,
    // 搗蛋鬼：後背包（甩動線）加一袋鹹酥雞
    prank: `<svg viewBox="0 0 120 96" class="cv-icon" aria-hidden="true">
      <g stroke="#14224f" stroke-width="3" stroke-linejoin="round">
        <path d="M22 30a22 22 0 0 1 44 0v48a8 8 0 0 1-8 8H30a8 8 0 0 1-8-8z" fill="#2f4594"/>
        <path d="M34 22a10 10 0 0 1 20 0" fill="none"/><rect x="30" y="52" width="28" height="22" rx="4" fill="#ffd23f"/><path d="M22 42h44" fill="none"/>
        <path d="M82 40h30l-3 46H85z" fill="#fff"/><path d="M83.3 58h27.4l-.6 9H83.9z" fill="#d7192f" stroke="none"/>
        <circle cx="90" cy="38" r="7" fill="#cf9440"/><circle cx="100" cy="35" r="8" fill="#d9a550"/><circle cx="108" cy="40" r="6" fill="#cf9440"/>
      </g>
      <g stroke="#14224f" stroke-width="4" stroke-linecap="round"><path d="M4 36h10"/><path d="M2 52h12"/><path d="M6 68h8"/></g></svg>`,
  };

  return {
    /** 封面：選模式。卡片是 <button>，Tab／← → 換焦點、Enter 選；一進來不搶焦點（手機上不要一開始就有外框）。 */
    showCover(onPick, { touch = false } = {}) {
      const a = stations[0], z = stations[stations.length - 1];
      const el = show(`<div class="cover-box">
        <div class="cv-line">${BADGE(a.code)}<span class="cv-st">${esc(a.name)}</span><i class="cv-rail"></i>${BADGE(z.code)}<span class="cv-st">${esc(z.name)}</span></div>
        <h1 class="cv-h"><span>淡水信義線</span>・今天你想當誰？</h1>
        <div class="cv-cards">
          <button class="cv-card vig" type="button" data-mode="vigilante">${ICON.vigilante}
            <span class="cv-name">捷運<em>糾察隊</em></span><span class="cv-pitch">揪出違規乘客，喂一聲、賞巴掌</span>
            <span class="cv-keys">${touch ? '<b>喂！</b>叫住他 · <b>修正他</b>賞巴掌' : '<kbd>按住 E</kbd>叫他 · <kbd>左鍵</kbd>修正他'}</span></button>
          <button class="cv-card prank" type="button" data-mode="prank">${ICON.prank}
            <span class="cv-name">捷運<em>搗蛋鬼</em></span><span class="cv-pitch">轉身甩包撞人、偷吃鹹酥雞，別被保全抓到</span>
            <span class="cv-keys">${touch ? '<b>甩！</b>或快滑轉身甩包 · <b>吃</b>鹹酥雞' : '<kbd>左鍵</kbd>或快甩滑鼠 轉身甩包 · <kbd>E</kbd>吃鹹酥雞'}</span></button>
        </div>
        <div class="cv-foot">${touch ? '點一張卡片開始' : '← → 或 Tab 選擇 · Enter 確定'}</div>
      </div>`, 'cover');
      const cards = [...el.querySelectorAll('.cv-card')];
      for (const c of cards) c.addEventListener('click', () => onPick(c.dataset.mode));
      const onKey = e => {
        if (!cards[0].isConnected) { removeEventListener('keydown', onKey); return; }
        const i = cards.indexOf(document.activeElement);
        if (e.code === 'Tab' && (i < 0 || i === (e.shiftKey ? 0 : cards.length - 1))) { cards[e.shiftKey ? cards.length - 1 : 0].focus({ focusVisible: true }); e.preventDefault(); return; } // Tab 在兩張卡片之間循環
        if (e.code !== 'ArrowLeft' && e.code !== 'ArrowRight') return;
        const next = i < 0 ? (e.code === 'ArrowLeft' ? 0 : 1) : (i + (e.code === 'ArrowRight' ? 1 : cards.length - 1)) % cards.length;
        cards[next].focus({ focusVisible: true }); e.preventDefault();
      };
      addEventListener('keydown', onKey);
    },
    /** 《捷運搗蛋鬼》的標題：規則摘要＋上車（只有全程）。 */
    showPrankTitle(onStart, ready, onCover) {
      const last = stations.length - 1, K = CONFIG.prank;
      const el = show(`<div class="title-box prank">${backLink(onCover)}
        <div class="big">捷運<em>搗蛋鬼</em></div>
        <div class="sub">紅線 ${esc(stations[0].code)} ${esc(stations[0].name)} → ${esc(stations[last].code)} ${esc(stations[last].name)} · 背著後背包、手拿鹹酥雞</div>
        <ul class="brief">
          <li><b>轉身甩包</b><span>背對乘客、轉身甩包，掃到的人每人一次 <i>+${K.pointsBump}</i>，一甩可撞好幾個；${K.chainWindow} 秒內連撞再 <i>+${K.pointsChain}</i>。下方雷達看身後</span></li>
          <li><b>卡門</b><span>開門上下車時站在門口擋人，每擋到一位 <i>+${K.pointsBlock}</i></span></li>
          <li><b>吃鹹酥雞</b><span>每 ${K.eatCooldown} 秒可以吃一口 <i>+${K.pointsEat}</i>，整局最多 ${K.maxEats} 口</span></li>
          <li class="warn"><b>保全</b><span>他在 ${K.guardRange} m 內時甩到人、卡門或吃＝失誤 <i>−${-K.pointsFail}</i>；揮空、只是走近都不算</span></li>
          <li class="warn"><b>失誤 ${K.maxFails} 次</b><span>被請下車，遊戲中止。上方的「保全距離」是綠色才安全</span></li>
        </ul>
        <div class="go-row"><button class="go" type="button" data-route="full">上車 ▶<small>${esc(stations[last].name)} · ${last + 1} 站 · ${clock(fullTime)}</small></button></div>
        <div class="fine">桌機：WASD 移動／滑鼠 視角／左鍵或快甩滑鼠 甩包／E 吃／Esc 暫停 · 手機：左搖桿移動、右半拖曳轉視角、快滑或「甩！」甩包、「吃」</div>
      </div>`, 'title prank');
      wireStart(el, onStart, ready, onCover);
    },
    /** ready: optional Promise (passenger models); the 上車 button stays disabled with a loading note until it settles. */
    showTitle(onStart, ready, onCover) {
      const last = stations.length - 1, se = stations[shortEnd];
      const el = show(`<div class="title-box">${backLink(onCover)}
        <div class="big">捷運<em>糾察隊</em></div>
        <div class="sub">紅線 R03 台北101/世貿 出發</div>
        ${routeSvg()}
        <div class="go-row">
          <button class="go" type="button" data-route="full">全程 上車 ▶<small>${esc(stations[last].name)} · ${last + 1} 站 · ${clock(fullTime)}</small></button>
          <button class="go alt" type="button" data-route="short">短程 上車 ▶<small>${esc(se.name)} · ${shortEnd + 1} 站 · ${clock(shortTime)}</small></button>
        </div>
        <div class="fine">規則都寫在車廂牆上的海報裡 · 桌機：WASD 移動／滑鼠 視角／按住 E（或右鍵）喂人、1–5 選一句／左鍵 修正他（只修正嗆你的人）／Esc 暫停</div>
      </div>`, 'title');
      for (const go of wireStart(el, onStart, ready, onCover)) {
        go.addEventListener('pointerenter', () => el.querySelector('.route').classList.toggle('short', go.dataset.route === 'short'));
        go.addEventListener('focus', () => el.querySelector('.route').classList.toggle('short', go.dataset.route === 'short'));
      }
    },
    showPause(onResume, touch) {
      const el = show(`<div class="pause-box">暫停中<small>${touch ? '點一下繼續' : '點擊畫面繼續'}</small></div>`, 'pause');
      el.addEventListener('click', onResume, { once: true });
    },
    /** 《捷運搗蛋鬼》結算：四列（撞人／卡門／吃鹹酥雞／失誤）＋稱號（撞到人數 ÷ 上過車的乘客數）。 */
    showPrankResults(res, info, onAgain, onCover) {
      const K = CONFIG.prank, pct = Math.round(res.ratio * 100);
      const next = [...K.titles].reverse().find(t => t.min > 0 && res.ratio < t.min - 1e-9);
      let tip = '';
      if (next && res.boarded) { const need = Math.max(1, Math.ceil(next.min * res.boarded - res.bumps - 1e-9)); tip = `再撞 ${need} 人就是「${next.title}」`; }
      else if (!next) tip = '整條紅線都認得你的背包';
      const formula = `撞人 ${res.bumps} × ${K.pointsBump} + 連撞 ${res.chains} × ${K.pointsChain} + 卡門 ${res.blocks || 0} × ${K.pointsBlock} + 吃雞 ${res.eats} × ${K.pointsEat} − 失誤 ${res.fails} × ${-K.pointsFail} = ${res.score}`;
      const el = show(`<div class="res-box prank">
        <div class="res-main">
          <h3>抵達 ${esc(info.station ? info.station.code + ' ' + info.station.name : '終點')} · 搗蛋紀錄</h3>
          <table><thead><tr><th>項目</th><th>成績</th><th>上限</th></tr></thead><tbody>
            <tr><td>背包撞人</td><td class="n">${res.bumps} 人</td><td class="n">${res.boarded} 人上過車</td></tr>
            <tr><td>卡門</td><td class="n">${res.blocks || 0} 人</td><td class="n">+${res.blockPoints || 0} 分</td></tr>
            <tr><td>吃鹹酥雞</td><td class="n">${res.eats} 口</td><td class="n">${res.maxEats} 口</td></tr>
            <tr><td>失誤（被保全抓到）</td><td class="n">${res.fails} 次</td><td class="n">${res.maxFails} 次就下車</td></tr>
            <tr class="sep"><td colspan="3" class="stats">連撞 <b>${res.chains}</b> 次 · 被抓：撞人 <b>${res.failBumps}</b>、卡門 <b>${res.failBlocks || 0}</b>、偷吃 <b>${res.failEats}</b></td></tr></tbody></table>
        </div>
        <div class="titlebox"><small>撞到 ${res.bumps} / ${res.boarded} · ${pct}%</small><div class="rank">${esc(res.title)}</div>
          <div class="score">${res.score} 分</div><small>${esc(tip)}</small></div>
        <div class="formula">${esc(formula)}</div>
        <div class="btn-row"><button class="go again" type="button">再搭一次 ▶</button>${coverBtn(onCover)}</div>
      </div>`, 'results');
      el.querySelector('.again').addEventListener('click', onAgain, { once: true });
      wireCover(el, onCover);
    },
    /** 結局 C「被請下車」：惡搞罰單。條號與金額查自全國法規資料庫（大眾捷運法第 50 條第 1 項第 9 款）；卡片上明白標示是戲仿、非真實文件，也不冒用任何機關名義。 */
    showTicket(res, info, onAgain, onCover) {
      const st = info.station || stations[0], no = String(100000 + ((info.seed ?? 0) % 900000 + 900000) % 900000).slice(0, 6);
      const facts = [res.failEats ? `在車廂內吃鹹酥雞被抓 ${res.failEats} 次` : '', res.failBumps ? `後背包撞人被抓 ${res.failBumps} 次` : '', res.failBlocks ? `站在車門口擋人上下車被抓 ${res.failBlocks} 次` : ''].filter(Boolean).join('、');
      const stat = `撞到 ${res.bumps} 人 · 卡門 ${res.blocks || 0} 人 · 吃了 ${res.eats} 口 · 失誤 ${res.fails}/${res.maxFails} · 停在 ${st.code} ${st.name} · ${res.score} 分`;
      const el = show(`<div class="ticket">
        <div class="col col-l">
          <div class="tk-hd"><span class="tk-title">違規乘車勸導單</span><span class="tk-no">No. ${no}</span><span class="tk-stamp">戲仿<small>非真實文件</small></span></div>
          <dl>
            <dt>受處分人</dt><dd>背著後背包、手拿鹹酥雞的那位乘客（就是你）</dd>
            <dt>地　　點</dt><dd>淡水信義線 ${esc(st.code)} ${esc(st.name)} 一帶的車廂內</dd>
            <dt>事　　實</dt><dd>${esc(facts)}，保全吹了 ${res.fails} 次哨子都沒在聽</dd>
            <dt>相關規定</dt><dd>大眾捷運法第 50 條第 1 項第 9 款：於禁止飲食區內飲食、嚼食口香糖或檳榔</dd>
            <dt>罰　　鍰</dt><dd class="fine-amt">新臺幣 <b>1,500</b> 元以上 <b>7,500</b> 元以下</dd>
          </dl>
        </div>
        <div class="col col-r">
          <div class="tk-act">處置：請於本站下車</div>
          <p class="tk-note">${res.failBumps || res.failBlocks ? `${res.failBumps ? '背包撞人' : '擋門'}${res.failBumps && res.failBlocks ? '、擋門' : ''}不在這一款裡，但保全還是請你下車了。` : ''}這張單子是遊戲裡的玩笑，沒有任何效力；條號與金額出自全國法規資料庫，真的在捷運上吃東西，就是照這個罰。</p>
          <div class="stat">${esc(stat)}</div>
          <div class="end">遊戲中止：你被請下車了</div>
          <div class="btn-row"><button class="go again" type="button">再搭一次 ▶</button>${coverBtn(onCover)}</div>
        </div>
      </div>`, 'ending');
      el.querySelector('.again').addEventListener('click', onAgain, { once: true });
      wireCover(el, onCover);
    },
    showResults(res, info, onAgain, onCover) {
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
        <div class="btn-row"><button class="go again" type="button">再搭一次 ▶</button>${coverBtn(onCover)}</div>
      </div>`, 'results');
      el.querySelector('.again').addEventListener('click', onAgain, { once: true });
      wireCover(el, onCover);
    },
    showEnding(kind, res, info, onAgain, onCover) {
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
          <div class="btn-row"><button class="go again" type="button">再搭一次 ▶</button>${coverBtn(onCover)}</div>
        </div>
      </div>`, 'ending');
      el.querySelector('.again').addEventListener('click', onAgain, { once: true });
      wireCover(el, onCover);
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
