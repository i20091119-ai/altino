// 화면에서 바로 배우는 분류기 — 특징 벡터(눈 256차원·귀 2000차원)를 받아 '이름 붙은 본보기'로 학습한다.
// 티처블머신과 같은 전이학습: 특징은 이미 배운 모델이 뽑고, 마지막 한 층(소프트맥스)만 여기서 새로 배운다.
//   const L = AiLearner.create({ max: 40 });
//   L.add(cls, vec)                 본보기 추가(길이 1로 맞춰 8비트로 저장)
//   await L.train(onProgress)       학습 → { acc, tested, perClass, ms } (본보기의 1/5 은 시험용으로 빼 두고 맞힌 비율을 잰다)
//   L.predict(vec)                  → { cls, conf, known, probs } · 배우지 않았으면 null
//   known=false 는 '배운 것 중 어느 것과도 충분히 닮지 않음' — 소프트맥스는 처음 보는 것도 자신 있게 고르기 때문에 따로 본다.
// 화면(DOM)과 tf.js 를 쓰지 않는다 → Node 에서 그대로 시험한다(tests/ai.mjs).
'use strict';
(function (root) {
  const EPOCHS = 80, LR = 0.08, L2 = 1e-4, SCALE = 8;    // SCALE: 길이 1 벡터는 값이 작아 키워서 넣는다
  const norm = (v) => { let n = 0; for (let i = 0; i < v.length; i++) n += v[i] * v[i]; n = Math.sqrt(n) || 1; const o = new Float32Array(v.length); for (let i = 0; i < v.length; i++) o[i] = v[i] / n; return o; };
  const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  function pack(v) {                                     // Float32 → 최댓값 기준 int8 → base64
    let m = 0; for (const x of v) m = Math.max(m, Math.abs(x)); m = m || 1;
    let s = ''; for (const x of v) s += String.fromCharCode(Math.round(x / m * 127) + 128);
    return btoa(s);
  }
  function unpack(b) { const s = atob(b), v = new Float32Array(s.length); for (let i = 0; i < s.length; i++) v[i] = s.charCodeAt(i) - 128; return norm(v); }

  function forward(M, x) {
    const C = M.classes.length, D = x.length, z = new Float64Array(C); let hi = -Infinity;
    for (let c = 0; c < C; c++) { let s = M.b[c]; const o = c * D; for (let i = 0; i < D; i++) s += M.w[o + i] * x[i] * SCALE; z[c] = s; if (s > hi) hi = s; }
    let sum = 0; for (let c = 0; c < C; c++) { z[c] = Math.exp(z[c] - hi); sum += z[c]; }
    for (let c = 0; c < C; c++) z[c] /= sum;
    return z;
  }
  // 전체 본보기로 한 걸음씩(Adam). 본보기 수가 다른 칸은 무게를 맞춘다.
  async function fit(classes, data, tick) {
    const C = classes.length, D = data[0].x.length, n = new Array(C).fill(0); data.forEach(d => n[d.y]++);
    const M = { classes, w: new Float32Array(C * D), b: new Float32Array(C) };
    const mw = new Float32Array(C * D), vw = new Float32Array(C * D), mb = new Float32Array(C), vb = new Float32Array(C), gw = new Float32Array(C * D), gb = new Float32Array(C);
    for (let e = 1; e <= EPOCHS; e++) {
      gw.fill(0); gb.fill(0); let loss = 0;
      for (const d of data) {
        const p = forward(M, d.x), k = 1 / (C * n[d.y]); loss -= Math.log(Math.max(1e-9, p[d.y])) * k;
        for (let c = 0; c < C; c++) { const g = (p[c] - (c === d.y ? 1 : 0)) * k; gb[c] += g; const o = c * D, gs = g * SCALE; for (let i = 0; i < D; i++) gw[o + i] += gs * d.x[i]; }
      }
      const c1 = 1 - Math.pow(0.9, e), c2 = 1 - Math.pow(0.999, e);
      const step = (w, g, m, v, i, r) => { const q = g[i] + r * w[i]; m[i] = 0.9 * m[i] + 0.1 * q; v[i] = 0.999 * v[i] + 0.001 * q * q; w[i] -= LR * (m[i] / c1) / (Math.sqrt(v[i] / c2) + 1e-8) * 0.25; };
      for (let i = 0; i < M.w.length; i++) step(M.w, gw, mw, vw, i, L2);
      for (let c = 0; c < C; c++) step(M.b, gb, mb, vb, c, 0);
      if (tick && e % 8 === 0) { tick(e / EPOCHS, loss); await new Promise(r => setTimeout(r, 0)); }   // 화면(정지 버튼·전송 루프)이 멈추지 않게 숨을 돌린다
    }
    return M;
  }

  function create(opt) {
    const MAX = (opt && opt.max) || 40, MIN = (opt && opt.min) || 5;
    const ex = {}; let model = null, near = {}, dirty = false;
    const count = (c) => (ex[c] ? ex[c].length : 0);
    const ready = () => Object.keys(ex).filter(c => count(c) >= MIN);
    async function train(onProgress) {
      const classes = ready(); if (classes.length < 2) throw new Error('두 칸 이상을 ' + MIN + '개씩 가르쳐 주세요');
      const t0 = Date.now(), tr = [], te = [], all = [];
      classes.forEach((c, y) => ex[c].forEach((x, i) => { const d = { x, y }; all.push(d); (i % 5 === 4 ? te : tr).push(d); }));
      const A = await fit(classes, tr, onProgress && ((p, l) => onProgress(p / 2, l)));
      const perClass = {}; classes.forEach(c => { perClass[c] = { ok: 0, n: 0 }; });
      let ok = 0; for (const d of te) { const p = forward(A, d.x); let b = 0; for (let c = 1; c < p.length; c++) if (p[c] > p[b]) b = c; perClass[classes[d.y]].n++; if (b === d.y) { ok++; perClass[classes[d.y]].ok++; } }
      const M = await fit(classes, all, onProgress && ((p, l) => onProgress(0.5 + p / 2, l)));
      const nr = {};                                       // 칸마다 '본보기끼리 얼마나 닮았나' → 이보다 많이 낮으면 모르는 것
      for (const c of classes) {
        const s = ex[c].map((a, i) => { let m = -1; ex[c].forEach((b, j) => { if (i !== j) m = Math.max(m, dot(a, b)); }); return m; });
        const mu = s.reduce((a, b) => a + b, 0) / s.length, sd = Math.sqrt(s.reduce((a, b) => a + (b - mu) * (b - mu), 0) / s.length);
        nr[c] = mu - 3 * sd - 0.05;
      }
      model = M; near = nr; dirty = false;
      return { acc: te.length ? ok / te.length : null, tested: te.length, perClass, ms: Date.now() - t0 };
    }
    function predict(v) {
      if (!model || !v) return null;
      const x = norm(v), p = forward(model, x); let b = 0; for (let c = 1; c < p.length; c++) if (p[c] > p[b]) b = c;
      const cls = model.classes[b]; let sim = -1; for (const e of ex[cls] || []) sim = Math.max(sim, dot(e, x));
      const probs = {}; model.classes.forEach((c, i) => { probs[c] = p[i]; });
      return { cls, conf: p[b], sim, known: sim >= near[cls], probs };
    }
    return {
      MIN, MAX, count, ready, train, predict,
      add(c, v) { if (!v) return 0; const a = ex[c] || (ex[c] = []); if (a.length >= MAX) a.shift(); a.push(norm(v)); dirty = true; return a.length; },
      clear(c) { if (c) delete ex[c]; else for (const k in ex) delete ex[k]; model = null; dirty = true; },
      get trained() { return !!model; }, get dirty() { return dirty; },
      dump() { const o = {}; for (const c in ex) o[c] = ex[c].map(pack); return o; },
      restore(o) { for (const k in ex) delete ex[k]; for (const c in (o || {})) ex[c] = o[c].map(unpack); model = null; dirty = true; },
    };
  }
  root.AiLearner = { create };
})(typeof window !== 'undefined' ? window : globalThis);
