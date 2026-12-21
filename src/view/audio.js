// Web Audio（SPEC §8）：AudioContext 在「上車」按下時才建立。短劇外放以 PannerNode 掛在手機位置；
// 啪、嘖、關門警示、行駛低頻噪音、到站提示音全部程式合成；到站廣播讀 audio/announce/manifest.json，四語都在才依序播放，否則播提示音。
// export createAudio({ base }) → { unlock(), setPaused(b), setListener(pos, forward), syncDrama([{id, pos}]), stopAll(),
//   setSpeed(mps), setRate(k), whoosh(slow), slap(), tsk(), doorWarning(), ding(), chime(), announce(code) }
// setRate(k)：子彈時間時外放短劇與行駛聲的播放速率（音高跟著降），1 = 正常。
// 座標：Babylon 為左手系、Web Audio 為右手系，傳進來的位置與方向一律把 z 取負。

const DRAMA_LINES = 12;

export function createAudio({ base = './audio' } = {}) {
  let ctx = null, master = null, rumble = null, rumbleGain = null, noiseBuf = null;
  const drama = new Map(); // id → { panner, gain, src, timer }
  const buffers = []; let manifest = null;
  let announcing = false, rate = 1;

  function unlock() {
    if (ctx) { ctx.resume?.(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = .9; master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0); let last = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; d[i] = w; }
    // Running rumble: looping brown-ish noise through a low-pass, gain follows train speed.
    const brown = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate), bd = brown.getChannelData(0);
    for (let i = 0; i < bd.length; i++) { last = (last + .02 * (Math.random() * 2 - 1)) / 1.02; bd[i] = last * 3.5; }
    rumble = ctx.createBufferSource(); rumble.buffer = brown; rumble.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 220;
    rumbleGain = ctx.createGain(); rumbleGain.gain.value = 0;
    rumble.connect(lp).connect(rumbleGain).connect(master); rumble.start();
    ctx.resume?.();
    loadDrama();
    fetch(`${base}/announce/manifest.json`).then(r => r.ok ? r.json() : { files: [] }).catch(() => ({ files: [] }))
      .then(m => { manifest = new Set(m.files || []); });
  }

  function loadDrama() {
    for (let i = 1; i <= DRAMA_LINES; i++) {
      const url = `${base}/drama/line${String(i).padStart(2, '0')}.mp3`;
      fetch(url).then(r => r.ok ? r.arrayBuffer() : null).then(b => b && ctx.decodeAudioData(b)).then(buf => { if (buf) buffers.push(buf); }).catch(() => {});
    }
  }

  const now = () => ctx.currentTime;
  function env(gainNode, t0, peak, attack, decay) {
    gainNode.gain.setValueAtTime(0, t0); gainNode.gain.linearRampToValueAtTime(peak, t0 + attack); gainNode.gain.exponentialRampToValueAtTime(.0001, t0 + attack + decay);
  }
  function noise(t0, dur, { type = 'bandpass', freq = 1500, q = 1, peak = .8, attack = .003, decay = dur } = {}) {
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain(); env(g, t0, peak, attack, decay);
    src.connect(f).connect(g).connect(master); src.start(t0, Math.random()); src.stop(t0 + attack + decay + .05);
  }
  function tone(t0, freq, dur, { type = 'sine', peak = .25, attack = .01 } = {}) {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = ctx.createGain(); env(g, t0, peak, attack, dur);
    o.connect(g).connect(master); o.start(t0); o.stop(t0 + attack + dur + .05);
  }

  // ---------- drama (loud phone) ----------
  function playLine(id) {
    const d = drama.get(id); if (!d || !ctx) return;
    if (!buffers.length) { d.timer = setTimeout(() => playLine(id), 500); return; }
    const src = ctx.createBufferSource(); src.buffer = buffers[(Math.random() * buffers.length) | 0];
    src.playbackRate.value = rate;
    src.connect(d.gain); d.src = src;
    src.onended = () => { if (drama.get(id) === d) d.timer = setTimeout(() => playLine(id), 250 + Math.random() * 600); };
    src.start();
  }
  function startDrama(id) {
    const panner = ctx.createPanner();
    Object.assign(panner, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: .8, maxDistance: 40, rolloffFactor: 1.4 });
    const gain = ctx.createGain(); gain.gain.value = 1.6;
    gain.connect(panner).connect(master);
    const d = { panner, gain, src: null, timer: null };
    drama.set(id, d); playLine(id);
    return d;
  }
  function stopDrama(id) {
    const d = drama.get(id); if (!d) return;
    drama.delete(id); clearTimeout(d.timer);
    try { d.src?.stop(); } catch {}
    d.gain.disconnect(); d.panner.disconnect();
  }
  const setPos = (param3, x, y, z, t) => {
    if (param3.positionX) { param3.positionX.setTargetAtTime(x, t, .03); param3.positionY.setTargetAtTime(y, t, .03); param3.positionZ.setTargetAtTime(-z, t, .03); }
    else param3.setPosition(x, y, -z);
  };

  return {
    unlock,
    get ready() { return !!ctx; },
    setPaused(b) { if (!ctx) return; b ? ctx.suspend() : ctx.resume(); },
    /** pos {x,y,z} and forward {x,y,z} in Babylon space. */
    setListener(pos, fwd) {
      if (!ctx) return; const L = ctx.listener, t = now();
      if (L.positionX) {
        L.positionX.setTargetAtTime(pos.x, t, .02); L.positionY.setTargetAtTime(pos.y, t, .02); L.positionZ.setTargetAtTime(-pos.z, t, .02);
        L.forwardX.setTargetAtTime(fwd.x, t, .02); L.forwardY.setTargetAtTime(fwd.y, t, .02); L.forwardZ.setTargetAtTime(-fwd.z, t, .02);
        L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
      } else { L.setPosition(pos.x, pos.y, -pos.z); L.setOrientation(fwd.x, fwd.y, -fwd.z, 0, 1, 0); }
    },
    /** list: loud-phone violators currently on screen, [{ id, pos:{x,y,z} }]. Starts/stops loops to match. */
    syncDrama(list) {
      if (!ctx) return;
      const seen = new Set();
      for (const { id, pos } of list) { seen.add(id); const d = drama.get(id) || startDrama(id); setPos(d.panner, pos.x, pos.y, pos.z, now()); }
      for (const id of [...drama.keys()]) if (!seen.has(id)) stopDrama(id);
    },
    stopAll() { for (const id of [...drama.keys()]) stopDrama(id); if (rumbleGain) rumbleGain.gain.value = 0; },
    setSpeed(v) { if (rumbleGain) rumbleGain.gain.setTargetAtTime(.05 + Math.min(1, v / 16) * .35, now(), .3); },
    setRate(k) {
      if (!ctx || Math.abs(k - rate) < .01) return;
      rate = k; const t = now();
      for (const d of drama.values()) d.src?.playbackRate.setTargetAtTime(k, t, .04);
      rumble?.playbackRate.setTargetAtTime(k, t, .04);
    },
    /** 子彈時間進出：一聲往下（slow）或往上的濾波噪音掃頻。 */
    whoosh(slow) {
      if (!ctx) return; const t = now(), src = ctx.createBufferSource(); src.buffer = noiseBuf;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2.5;
      f.frequency.setValueAtTime(slow ? 2400 : 500, t); f.frequency.exponentialRampToValueAtTime(slow ? 300 : 2200, t + .28);
      const g = ctx.createGain(); env(g, t, slow ? .5 : .3, .02, .3);
      src.connect(f).connect(g).connect(master); src.start(t, Math.random()); src.stop(t + .4);
    },
    slap() { if (!ctx) return; const t = now(); noise(t, .12, { type: 'highpass', freq: 900, peak: 1, decay: .12 }); noise(t, .2, { type: 'lowpass', freq: 400, peak: .7, decay: .18 }); },
    /** 「嘖」：短促的齒間吸氣聲。 */
    tsk() { if (!ctx) return; const t = now(); noise(t, .05, { type: 'bandpass', freq: 3800, q: 3, peak: .9, attack: .002, decay: .05 }); noise(t + .07, .04, { type: 'bandpass', freq: 3200, q: 3, peak: .5, attack: .002, decay: .04 }); },
    doorWarning() { if (!ctx) return; const t = now(); for (let i = 0; i < 4; i++) tone(t + i * .12, i % 2 ? 880 : 1175, .1, { type: 'square', peak: .07 }); },
    /** 到站開門提示：兩聲短音。 */
    ding() { if (!ctx) return; const t = now(); tone(t, 1319, .35, { peak: .14 }); tone(t + .18, 988, .5, { peak: .14 }); },
    chime() { if (!ctx) return; const t = now(); tone(t, 784, .7, { peak: .22 }); tone(t + .35, 1047, .9, { peak: .2 }); tone(t + .7, 1319, 1.1, { peak: .16 }); },
    /** 到站廣播：manifest 列出 <code>_zh/_tw/_hak/_en.mp3 四個都在才依序播放，否則（或任何載入失敗）播提示音。 */
    async announce(code) {
      if (!ctx || announcing) return;
      const names = ['zh', 'tw', 'hak', 'en'].map(l => `${code}_${l}.mp3`);
      if (!manifest || !names.every(n => manifest.has(n))) { this.chime(); return; }
      announcing = true;
      try {
        for (const n of names) {
          const r = await fetch(`${base}/announce/${n}`); if (!r.ok) throw new Error(n);
          const buf = await ctx.decodeAudioData(await r.arrayBuffer());
          await new Promise(res => { const s = ctx.createBufferSource(); s.buffer = buf; s.connect(master); s.onended = res; s.start(); });
        }
      } catch { this.chime(); } finally { announcing = false; }
    },
  };
}
