// AI 연구실의 '귀' — 마이크 소리에서 낱말 하나(1초)를 잘라 내고, 음성 모델로 2000차원 특징을 뽑는다. 인터넷 불필요.
//   await AiEar.load()                     모델 준비
//   await AiEar.open()                     마이크 켜기(권한) · AiEar.close()
//   AiEar.onword = (pcm) => {}             말소리가 들릴 때마다 1초짜리 소리(44.1kHz)를 준다. 가르칠 때와 알아들을 때가 같은 자르기를 쓴다.
//   AiEar.recent()                         방금 1초(잡음 가르치기용) · AiEar.level() 0~1 소리 크기
//   AiEar.embed(pcm)                       → Float32Array(2000)
// 소리 → 그림(스펙트로그램) 만드는 법은 모델이 배운 것(브라우저 AnalyserNode: 2048 표본 블랙먼 창을 1024 씩 밀기, dB, 앞 232칸 × 43줄)과 같아야 한다.
// 창을 1024 로 하면 원래 모델의 정확도가 20% 아래로 떨어진다(2026-12-30 mini_speech_commands 로 확인).
'use strict';
(function (root) {
  const SR = 44100, HOP = 1024, FFT = 2048, FRAMES = 43, BINS = 232, CLIP = HOP * FRAMES;
  const win = new Float32Array(FFT), cosT = new Float32Array(FFT / 2), sinT = new Float32Array(FFT / 2);
  for (let i = 0; i < FFT; i++) win[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / FFT) + 0.08 * Math.cos(4 * Math.PI * i / FFT);
  for (let i = 0; i < FFT / 2; i++) { cosT[i] = Math.cos(2 * Math.PI * i / FFT); sinT[i] = Math.sin(2 * Math.PI * i / FFT); }
  const re = new Float32Array(FFT), im = new Float32Array(FFT);
  function fft() {
    for (let i = 1, j = 0; i < FFT; i++) { let b = FFT >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; const u = im[i]; im[i] = im[j]; im[j] = u; } }
    for (let len = 2; len <= FFT; len <<= 1) { const h = len >> 1, st = FFT / len; for (let i = 0; i < FFT; i += len) for (let k = 0; k < h; k++) {
      const c = cosT[k * st], s = -sinT[k * st], a = i + k, b = a + h, xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; } }
  }
  function spectrogram(pcm) {
    const out = new Float32Array(FRAMES * BINS); let sum = 0;
    for (let f = 0; f < FRAMES; f++) {
      for (let i = 0; i < FFT; i++) { re[i] = (pcm[(f - 1) * HOP + i] || 0) * win[i]; im[i] = 0; }
      fft();
      for (let k = 0; k < BINS; k++) { const v = 20 * Math.log10(Math.max(1e-7, Math.hypot(re[k], im[k]) / FFT)); out[f * BINS + k] = v; sum += v; }
    }
    const mu = sum / out.length; let va = 0; for (const v of out) va += (v - mu) * (v - mu);
    const sd = Math.sqrt(va / out.length + 1e-7); for (let i = 0; i < out.length; i++) out[i] = (out[i] - mu) / sd;
    return out;
  }

  // ── 말소리 잘라 내기: 조용할 때 크기(바닥)를 따라가다가, 그보다 뚜렷이 커지면 그 앞 0.2초부터 1초를 자른다 ──
  function createCutter(onword) {
    const RING = HOP * 130, ring = new Float32Array(RING), PRE = 9, UP = 12, MINDB = -52;
    let at = 0, frame = 0, floor = null, loud = 0, onset = -1, quiet = 0, lv = 0; const hold = new Float32Array(HOP); let hn = 0;
    const clip = (endFrame) => { const o = new Float32Array(CLIP), s = endFrame * HOP - CLIP; for (let i = 0; i < CLIP; i++) { const p = s + i; o[i] = p < 0 ? 0 : ring[p % RING]; } return o; };
    function one(b) {
      let e = 0; for (let i = 0; i < HOP; i++) { ring[at % RING] = b[i]; at++; e += b[i] * b[i]; } frame++;
      const db = 10 * Math.log10(e / HOP + 1e-10); lv = Math.max(0, Math.min(1, (db + 65) / 55));
      if (floor === null) floor = db;
      const hot = db > MINDB && db > floor + UP;
      if (onset < 0) {
        floor += (db - floor) * (db < floor ? 0.3 : 0.02);
        loud = hot ? loud + 1 : 0;
        if (loud >= 2 && quiet <= 0) { onset = frame - loud; }
        if (!hot) quiet--;
      } else if (frame >= onset + FRAMES - PRE) {
        const c = clip(frame); onset = -1; loud = 0; quiet = 5;      // 다음 말은 0.1초 조용해진 뒤부터
        floor += Math.min(3, Math.max(0, db - floor));               // 계속 시끄러우면(모터 소리) 바닥을 올린다
        try { onword(c); } catch (err) { console.error(err); }
      }
    }
    return {
      push(b) { for (let i = 0; i < b.length; i++) { hold[hn++] = b[i]; if (hn === HOP) { one(hold); hn = 0; } } },
      recent: () => (frame >= FRAMES ? clip(frame) : null), level: () => lv, hearing: () => onset >= 0,
    };
  }
  function resample(b, from) {
    if (from === SR) return b;
    const n = Math.round(b.length * SR / from), o = new Float32Array(n), r = (b.length - 1) / Math.max(1, n - 1);
    for (let i = 0; i < n; i++) { const p = i * r, k = p | 0, f = p - k; o[i] = b[k] * (1 - f) + (k + 1 < b.length ? b[k + 1] : b[k]) * f; }
    return o;
  }

  let model = null, ctx = null, stream = null, node = null, src = null;
  const cutter = createCutter((c) => { if (ear.onword) ear.onword(c); });
  const ear = {
    SR, CLIP, spectrogram, createCutter, resample, onword: null,
    async load() {
      if (model) return;
      const d = root.CAMP_SPEECH; if (!root.tf || !d) throw new Error('음성 AI 파일이 없어요');
      await tf.ready();
      const bin = atob(d.b64), buf = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      model = await tf.loadLayersModel(tf.io.fromMemory({ modelTopology: d.topology, weightSpecs: d.specs, weightData: buf.buffer }));
      ear.embed(new Float32Array(CLIP));
    },
    embed(pcm) { if (!model) return null; return tf.tidy(() => model.predict(tf.tensor4d(spectrogram(pcm), [1, FRAMES, BINS, 1])).dataSync().slice()); },
    async open() {
      if (stream) { if (ctx.state === 'suspended') await ctx.resume(); return; }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('이 기기에서는 마이크를 쓸 수 없어요');
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      const AC = root.AudioContext || root.webkitAudioContext;
      try { ctx = new AC({ sampleRate: SR }); src = ctx.createMediaStreamSource(s); } catch (e) { ctx = new AC(); src = ctx.createMediaStreamSource(s); }
      // AudioWorklet 은 파일을 따로 불러와야 해서 앱(file://)에서 막힐 수 있다 → 예전 방식(ScriptProcessor)을 쓴다
      node = ctx.createScriptProcessor(2048, 1, 1);
      node.onaudioprocess = (e) => cutter.push(resample(e.inputBuffer.getChannelData(0), ctx.sampleRate));
      src.connect(node); node.connect(ctx.destination); stream = s;
      if (ctx.state === 'suspended') await ctx.resume();
    },
    close() { if (!stream) return; stream.getTracks().forEach(t => t.stop()); try { src.disconnect(); node.disconnect(); ctx.close(); } catch (e) {} stream = ctx = node = src = null; },
    recent: () => cutter.recent(), level: () => (stream ? cutter.level() : 0), hearing: () => !!stream && cutter.hearing(),
    get on() { return !!stream; }, get ready() { return !!model; },
  };
  root.AiEar = ear;
})(typeof window !== 'undefined' ? window : globalThis);
