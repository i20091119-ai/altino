// AI 연구실의 '눈'(카메라 입력) — 어디서 온 영상이든 같은 도화지(canvas 320×240)에 그려 준다.
//   AiCam.create(canvas) → cam
//   await cam.open({ kind:'device', deviceId })   태블릿·노트북 카메라, USB 수신기(웹캠으로 잡히는 것)
//   await cam.open({ kind:'net', url })           무선 카메라 — 알티노 IP카메라(altino://주소), 그 밖의 IP카메라(http MJPEG·JPG)
//   await cam.open({ kind:'screen' })             다른 프로그램 창(새온 카메라 프로그램 등)을 나눠 받기 — PC 브라우저만
//   cam.age()   마지막 '새 그림' 뒤 지난 시간(ms). 무선 영상이 얼어붙으면 커진다 → 주행 쪽이 멈춘다
// 알티노 IP카메라는 http 가 아니라 TCP 80 에 0xFF 를 보내면 [길이 4바이트 LE][JPEG] 를 주는 방식이다(docs/AI_LAB.md). 브라우저는 이런 소켓을 못 열어서 길이 셋이다:
//   ① 태블릿 앱: AltinoCam(네이티브)이 대신 받는다  ② node tools/serve.mjs 로 연 화면: 서버가 /cam 으로 이어 준다
//   ③ PC: 새온 카메라서버(OrchestraCameraServer)가 만드는 가상 웹캠을 kind:'device' 로 고른다
'use strict';
(function (root) {
  const W = 320, H = 240, FIRST_MS = 6000;
  // 주소만 적으면 알티노 IP카메라 방식을 먼저 해 보고, 아니면 흔한 소형 무선 카메라의 길을 차례로 두드린다.
  const PATHS = [':81/stream', '/stream', '/video', '/mjpeg', '/mjpeg/1', ':8080/?action=stream', ':8080/video', ':8081/', '/videostream.cgi', '/capture', '/snapshot.jpg', '/jpg', '/'];
  function candidates(text) {
    const t = String(text || '').trim().replace(/\s+/g, ''); if (!t) return [];
    if (/^rtsp:/i.test(t)) throw new Error('rtsp 주소는 아직 받을 수 없어요. http 주소가 있는지 봐 주세요');
    if (/^altino:\/\//i.test(t)) return [t.toLowerCase().replace(/\/$/, '')];
    const u = /^http:\/\//i.test(t) ? t : 'http://' + t.replace(/^https?:\/\//i, '');
    const m = u.match(/^http:\/\/([^/:?]+)(.*)$/i); if (!m) throw new Error('주소를 다시 확인해 주세요');
    return (m[2] && m[2] !== '/') ? [u] : ['altino://' + m[1]].concat(PATHS.map(p => 'http://' + m[1] + p));
  }
  // 이어지는 바이트에서 JPEG 한 장씩 꺼내기(FFD8 … FFD9)
  function jpegSplitter(onjpg) {
    let buf = new Uint8Array(0);
    return (chunk) => {
      const n = new Uint8Array(buf.length + chunk.length); n.set(buf); n.set(chunk, buf.length); buf = n;
      for (;;) {
        let s = -1, e = -1;
        for (let i = 0; i + 1 < buf.length; i++) if (buf[i] === 0xFF && buf[i + 1] === 0xD8) { s = i; break; }
        if (s < 0) { buf = buf.slice(Math.max(0, buf.length - 1)); return; }
        for (let i = s + 2; i + 1 < buf.length; i++) if (buf[i] === 0xFF && buf[i + 1] === 0xD9) { e = i + 2; break; }
        if (e < 0) { buf = s ? buf.slice(s) : buf; if (buf.length > 4e6) buf = new Uint8Array(0); return; }
        onjpg(buf.slice(s, e)); buf = buf.slice(e);
      }
    };
  }

  function create(canvas) {
    canvas.width = W; canvas.height = H;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    let gen = 0, frameAt = 0, frames = 0, closeFn = null, zoom = 1, info = '', fh = false, fv = false;
    function paint(img, w, h) {
      if (!w || !h) return;
      const k = Math.max(W / w, H / h) * zoom, dw = w * k, dh = h * k;
      g.setTransform(fh ? -1 : 1, 0, 0, fv ? -1 : 1, fh ? W : 0, fv ? H : 0); g.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh); frameAt = Date.now(); frames++;
    }
    function close() { gen++; if (closeFn) { try { closeFn(); } catch (e) {} closeFn = null; } frameAt = 0; info = ''; }
    async function paintJpg(bytes) {
      const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
      try { const im = new Image(); im.src = url; await im.decode(); return im; } catch (e) { return null; } finally { URL.revokeObjectURL(url); }
    }
    const waitFrame = async (my, n0, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (my !== gen) return false; if (frames > n0) return true; await new Promise(r => setTimeout(r, 50)); } return false; };

    // ── 웹캠·창 나누기 ──
    async function fromStream(stream, my, label) {
      if (my !== gen) { stream.getTracks().forEach(t => t.stop()); return null; }
      const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.srcObject = stream; await v.play();
      let last = -1, alive = true;
      const tr = stream.getVideoTracks()[0]; tr.addEventListener('ended', () => { alive = false; });
      const h = setInterval(() => { if (alive && v.videoWidth && v.currentTime !== last) { last = v.currentTime; paint(v, v.videoWidth, v.videoHeight); } }, 50);
      closeFn = () => { clearInterval(h); stream.getTracks().forEach(t => t.stop()); v.srcObject = null; };
      if (!await waitFrame(my, frames, FIRST_MS)) { if (my !== gen) return null; close(); throw new Error('카메라 그림이 오지 않아요'); }
      info = label || tr.label || '카메라'; return '';
    }
    // ── 무선 카메라 ──
    async function tryNative(url, my) {
      const N = root.AltinoCam; if (!N.open(url)) throw new Error('같은 와이파이 안의 주소만 받을 수 있어요');
      let seq = 0, busy = false;
      const h = setInterval(async () => {
        if (busy) return; const r = N.frame(seq); if (!r) return; busy = true;
        const k = r.indexOf('|'); seq = +r.slice(0, k); const im = new Image(); im.src = 'data:image/jpeg;base64,' + r.slice(k + 1);
        try { await im.decode(); if (my === gen) paint(im, im.naturalWidth, im.naturalHeight); } catch (e) {} busy = false;
      }, 60);
      closeFn = () => { clearInterval(h); N.close(); };
      return () => N.status();
    }
    async function tryFetch(url, my) {
      const relay = root.AI_CAM_RELAY || (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? '/cam?url=' : '');
      if (!relay && location.protocol === 'https:') throw new Error('이 웹 주소(https)에서는 무선 카메라를 바로 받을 수 없어요. 태블릿 앱을 쓰거나, PC에서 새온 카메라서버를 켜고 [이 기기 카메라]에서 Softcam을 골라 주세요');
      if (!relay && url.startsWith('altino:')) throw new Error('이 화면에서는 알티노 카메라를 바로 받을 수 없어요');
      const ac = new AbortController(); closeFn = () => ac.abort();
      let latest = null, drawing = false, err = '';
      const show = async (b) => { latest = b; if (drawing) return; drawing = true; while (latest) { const x = latest; latest = null; const im = await paintJpg(x); if (im && my === gen) paint(im, im.naturalWidth, im.naturalHeight); } drawing = false; };
      const get = async () => { const r = await fetch(relay ? relay + encodeURIComponent(url) : url, { signal: ac.signal, cache: 'no-store' }); if (!r.ok) throw new Error('응답 ' + r.status); return r; };
      (async () => {
        try {
          const r = await get(), ct = (r.headers.get('content-type') || '').toLowerCase();
          if (ct.startsWith('image/')) { show(new Uint8Array(await r.arrayBuffer())); while (my === gen && !ac.signal.aborted) { await new Promise(q => setTimeout(q, 80)); show(new Uint8Array(await (await get()).arrayBuffer())); } return; }
          if (!ct.startsWith('multipart/')) throw new Error('영상이 아니에요');
          const rd = r.body.getReader(), push = jpegSplitter(show);
          for (;;) { const { value, done } = await rd.read(); if (done || my !== gen) break; push(value); }
          err = '영상이 끊겼어요';
        } catch (e) { err = String(e && e.message || e); }
      })();
      return () => err;
    }
    // 와이파이가 잠깐 끊기면 1.5초마다 다시 잇는다. 그동안 age() 가 커져 주행은 멈춰 있다
    async function keep(url, my, status) {
      while (my === gen) {
        await new Promise(r => setTimeout(r, 500)); if (my !== gen || !status()) continue;
        if (closeFn) { closeFn(); closeFn = null; } await new Promise(r => setTimeout(r, 1000)); if (my !== gen) return;
        try { status = await (root.AltinoCam ? tryNative : tryFetch)(url, my); } catch (e) { status = () => 'x'; }
      }
    }
    async function openNet(text, my, onTry) {
      const list = candidates(text); let last = '';
      for (const url of list) {
        if (my !== gen) return null; if (onTry) onTry(url);
        const n0 = frames; let status = () => '';
        try { status = await (root.AltinoCam ? tryNative : tryFetch)(url, my); } catch (e) { if (list.length === 1 || /https|와이파이/.test(e.message)) throw e; last = e.message; continue; }
        const limit = list.length === 1 ? FIRST_MS : 2500, t = Date.now();
        while (Date.now() - t < limit && my === gen && frames === n0 && !status()) await new Promise(r => setTimeout(r, 50));
        if (my !== gen) return null;
        if (frames > n0) { info = '무선 카메라 ' + url.replace(/^\w+:\/\//, ''); keep(url, my, status); return url; }
        last = status(); if (closeFn) { closeFn(); closeFn = null; }
      }
      throw new Error('무선 카메라를 찾지 못했어요' + (last ? ' (' + last + ')' : ''));
    }
    return {
      async open(o, onTry) {
        close(); const my = gen;
        if (o.kind === 'net') return openNet(o.url, my, onTry);
        const md = navigator.mediaDevices; if (!md || !md.getUserMedia) throw new Error('이 기기에서는 카메라를 쓸 수 없어요');
        if (o.kind === 'screen') { if (!md.getDisplayMedia) throw new Error('창 나누기는 PC 크롬에서만 돼요'); return fromStream(await md.getDisplayMedia({ video: { frameRate: 15 }, audio: false }), my, '나눠 받은 창'); }
        const vid = { width: { ideal: 640 }, height: { ideal: 480 } }; if (o.deviceId) vid.deviceId = { exact: o.deviceId }; else vid.facingMode = o.facing || 'environment';
        return fromStream(await md.getUserMedia({ video: vid, audio: false }), my);
      },
      close, age: () => (frameAt ? Date.now() - frameAt : Infinity), flip: (h, v) => { fh = !!h; fv = !!v; }, zoom: (z) => { zoom = Math.max(1, Math.min(4, +z || 1)); },
      canvas, get frames() { return frames; }, get info() { return info; },
      async devices() { try { return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput'); } catch (e) { return []; } },
    };
  }
  root.AiCam = { create, candidates, jpegSplitter };
})(typeof window !== 'undefined' ? window : globalThis);
