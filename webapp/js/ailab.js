// AI 연구실(ai.html) — 무선 카메라(눈)와 마이크(귀)를 화면에서 가르치고, 알아본 것으로 알티노를 움직인다.
// 특징 뽑기: gesture.js(MobileNet)·ear.js(speech-commands) → 학습: learner.js → 여기서 '무엇을 할지'를 정해 kit.run 안에서만 움직인다.
'use strict';
(function () {
  const $ = (id) => document.getElementById(id);
  const TURN = 100, SEE_MS = 200, SEE_STALE = 800, CAM_STALE = 1000, EAR_CONF = 0.85, STOP_CONF = 0.5, RUN_LIMIT_MS = 120000;
  const kit = AltinoKit.create({ appId: 'c10', title: 'AI 연구실', onRunEnd: endRun, onStatus: paintBot, webBle: true });
  // 할 일: [표시, 이름, 앞뒤, 좌우]. 소리·불빛은 한 번 하고 끝나는 일이라 움직임을 바꾸지 않는다.
  const ACT = {
    stop: ['■', '멈춤', 0, 0], go: ['▲', '전진', 1, 0], left: ['◀', '왼쪽', 1, -1], right: ['▶', '오른쪽', 1, 1], back: ['▼', '뒤로', -1, 0],
    horn: ['📢', '소리 내기'], light: ['💡', '불빛 켜기'],
  };
  const EYE = [
    { id: 'a', nm: '초록 카드', act: 'go' }, { id: 'b', nm: '빨간 카드', act: 'stop' }, { id: 'c', nm: '왼쪽 화살표', act: 'left' },
    { id: 'd', nm: '오른쪽 화살표', act: 'right' }, { id: 'e', nm: '알티노 친구', act: 'horn' },
    { id: 'none', nm: '아무것도 없음', fixed: '카드 없이 바닥·벽만 보여 줘요. 이 칸으로 보이면 멈춰요.' }];
  const EAR = [
    { id: 'a', nm: '출발', act: 'go' }, { id: 'b', nm: '멈춰', act: 'stop' }, { id: 'c', nm: '왼쪽', act: 'left' },
    { id: 'd', nm: '오른쪽', act: 'right' }, { id: 'e', nm: '뒤로', act: 'back' },
    { id: 'none', nm: '다른 소리', fixed: '모터 소리, 손뼉, 명령이 아닌 말을 들려줘요. 여기로 들리면 무시해요.' }];
  const num = (k, d, lo, hi) => kit.store.num(k, d, lo, hi);
  const set = { spd: num('spd', 300, 300, 500), hold: num('hold', 2, 1, 5), conf: num('conf', 70, 50, 95) };
  let mode = ['eye', 'ear', 'both'].includes(kit.store.get('mode', 'eye')) ? kit.store.get('mode', 'eye') : 'eye';
  const cam = AiCam.create($('view'));
  let see = null, lastSee = '', sameN = 0, said = null, teachEar = '', tab = 'link', aiErr = '';

  // ── 가르치는 칸(눈·귀 공용) ──
  function makeSense(key, defs, max) {
    const L = AiLearner.create({ max }), cfg = kit.store.get(key + 'Cfg', {});
    const cls = defs.map(d => { const c = cfg[d.id] || {}; return { ...d, nm: d.fixed ? d.nm : String(c.nm || d.nm).slice(0, 10), act: d.fixed ? null : (ACT[c.act] ? c.act : d.act) }; });
    const S = { key, L, cls, byId: (id) => cls.find(c => c.id === id), icon: (c) => (c.act ? ACT[c.act][0] : '∅'), busy: false };
    const saveCfg = () => { const o = {}; cls.forEach(c => { if (!c.fixed) o[c.id] = { nm: c.nm, act: c.act }; }); kit.store.set(key + 'Cfg', o); };
    S.save = () => { try { localStorage.setItem('altino.c10.' + key, JSON.stringify(L.dump())); } catch (e) { kit.toast('⚠ 저장 공간이 모자라 이번에 배운 것은 화면을 닫으면 사라져요', 3500); } };
    S.paint = () => {
      cls.forEach(c => { const n = L.count(c.id); $(`${key}-ct-${c.id}`).textContent = n; $(`${key}-ic-${c.id}`).textContent = S.icon(c); });
      const need = cls.filter(c => L.count(c.id) && L.count(c.id) < L.MIN).map(c => c.nm), t = $(key + 'Train');
      t.disabled = S.busy || L.ready().length < 2;
      if (S.busy) return;
      $(key + 'Say').textContent = L.ready().length < 2 ? `두 칸 이상을 ${L.MIN}개씩 가르치면 학습할 수 있어요` : L.dirty ? '본보기가 바뀌었어요. 학습을 눌러야 새로 배운 것이 쓰여요' + (need.length ? ` (${need.join(', ')} 칸은 ${L.MIN}개보다 적어 빠져요)` : '') : (S.result || '학습했어요');
    };
    cls.forEach(c => {
      const d = document.createElement('div'); d.className = 'cl'; d.id = `${key}-cl-${c.id}`;
      d.innerHTML = `<div class="top"><span id="${key}-ic-${c.id}"></span>${c.fixed ? `<b>${c.nm}</b>` : '<input type="text" maxlength="10" aria-label="이름" />'}</div>
        ${c.fixed ? `<div class="fix">${c.fixed}</div>` : `<select aria-label="할 일">${Object.keys(ACT).map(a => `<option value="${a}">${ACT[a][0]} ${ACT[a][1]}</option>`).join('')}</select>`}
        <div class="ct"><span><b id="${key}-ct-${c.id}">0</b>개</span><button class="del">지우기</button></div>
        <button class="btn teach" id="${key}-tc-${c.id}">${key === 'eye' ? '📸 꾹 눌러 가르치기' : '🎤 말하기 켜기'}</button>`;
      $(key + 'Cls').appendChild(d);
      if (!c.fixed) {
        const i = d.querySelector('input'), s = d.querySelector('select'); i.value = c.nm; s.value = c.act;
        i.onchange = () => { c.nm = i.value.trim().slice(0, 10) || c.nm; i.value = c.nm; saveCfg(); };
        s.onchange = () => { c.act = s.value; saveCfg(); S.paint(); };
      }
      d.querySelector('.del').onclick = async () => {
        if (!L.count(c.id) || S.busy) return;
        if (!await kit.confirm({ title: `'${c.nm}' 칸을 비울까요?`, lines: [`본보기 ${L.count(c.id)}개를 지워요. 학습도 다시 해야 해요.`], okText: '지우기', danger: true })) return;
        kit.stop(); L.clear(c.id); S.result = ''; S.save(); S.paint();
      };
    });
    S.train = async (quiet) => {
      if (S.busy) return; S.busy = true; S.paint(); $(key + 'Say').textContent = '배우는 중…';
      try {
        const r = await L.train((p) => { $(key + 'Prog').style.width = Math.round(p * 100) + '%'; });
        const weak = Object.keys(r.perClass).filter(k => r.perClass[k].n && r.perClass[k].ok < r.perClass[k].n).map(k => S.byId(k).nm);
        S.result = `학습에 쓰지 않은 ${r.tested}개로 시험해서 ${Math.round(r.acc * r.tested)}개를 맞혔어요 (${Math.round(r.acc * 100)}%).` + (weak.length ? ` 헷갈린 칸: ${weak.join(', ')} → 더 가르쳐 보세요` : '');
        if (!quiet) kit.toast('🧠 학습 끝! ' + Math.round(r.acc * 100) + '%');
      } catch (e) { console.error(e); S.result = '⚠ ' + (e && e.message || e); }
      S.busy = false; S.paint();
    };
    $(key + 'Train').onclick = () => { kit.stop(); S.train(); };
    S.restore = async () => { try { const o = JSON.parse(localStorage.getItem('altino.c10.' + key) || '{}'); L.restore(o); } catch (e) { L.clear(); } S.paint(); if (L.ready().length >= 2) await S.train(true); };
    return S;
  }
  const eye = makeSense('eye', EYE, 40), ear = makeSense('ear', EAR, 25);

  // 눈: 누르고 있는 동안 0.16초마다 한 장
  EYE.forEach(({ id }) => {
    let h = null; const b = $('eye-tc-' + id);
    const snap = () => { if (kit.running || eye.busy) return; if (!CampAI.ready) { kit.toast('AI를 준비하고 있어요'); return; } if (cam.age() > CAM_STALE) { kit.toast('카메라 그림이 없어요. ① 연결을 확인해 주세요'); return; } eye.L.add(id, CampAI.embed(cam.canvas)); eye.paint(); };
    const up = () => { if (!h) return; clearInterval(h); h = null; b.classList.remove('pressed'); eye.save(); };
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); if (h) return; try { b.setPointerCapture(e.pointerId); } catch (x) {} b.classList.add('pressed'); snap(); h = setInterval(snap, 160); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(n => b.addEventListener(n, up)); window.addEventListener('blur', up);
  });
  // 귀: 칸 하나를 켜 두면 들리는 말마다 그 칸에 하나씩. '다른 소리' 칸은 조용한 소리·모터 소리도 0.5초마다 담는다
  let noiseT = null;
  function setTeach(id) {
    teachEar = (id && teachEar !== id) ? id : ''; clearInterval(noiseT);
    ear.cls.forEach(c => { const on = teachEar === c.id; $('ear-cl-' + c.id).classList.toggle('on', on); $('ear-tc-' + c.id).textContent = on ? '■ 듣는 중 — 끄기' : '🎤 말하기 켜기'; $('ear-tc-' + c.id).classList.toggle('coral', on); });
    if (teachEar === 'none') noiseT = setInterval(() => { if (ear.L.count('none') >= 10 || AiEar.hearing()) return; addEar(AiEar.recent()); }, 500);
  }
  function addEar(pcm) { if (!pcm || !teachEar || kit.running || ear.busy || !AiEar.ready) return; ear.L.add(teachEar, AiEar.embed(pcm)); ear.paint(); ear.save(); }
  EAR.forEach(({ id }) => { $('ear-tc-' + id).onclick = async () => { if (!AiEar.on && !await micOn()) return; setTeach(id); }; });

  // ── 알아보기 ──
  function showSense(k, S, p, ok) {
    const c = p && S.byId(p.cls);
    $(k + 'Ic').textContent = c ? (ok ? S.icon(c) : '?') : '–';
    $(k + 'Nm').textContent = c ? (ok ? c.nm : '잘 모르겠어요') : S.L.trained ? '기다리는 중' : '아직 안 배웠어요';
    $(k + 'Bar').style.width = $(k + 'Pc').textContent = p ? Math.round(p.conf * 100) + '%' : ''; if (!p) $(k + 'Bar').style.width = '0%';
    S.cls.forEach(x => $(`${k}-cl-${x.id}`).classList.toggle('hit', !!(ok && c === x)));
  }
  function lookLoop() {
    try {
      const live = cam.age() < CAM_STALE;
      if (cam.info) { $('camMsg').style.display = live ? 'none' : ''; if (!live) $('camMsg').textContent = '⚠ 카메라 그림이 멈췄어요'; }
      if (live && CampAI.ready && eye.L.trained && !eye.busy) {
        const p = eye.L.predict(CampAI.embed(cam.canvas)), ok = p.known && p.conf * 100 >= set.conf;
        const key = ok ? p.cls : '?'; sameN = key === lastSee ? sameN + 1 : 1; lastSee = key;
        see = (ok && sameN >= 2) ? { cls: p.cls, at: Date.now() } : { cls: null, at: Date.now() };   // 같은 것이 두 번 이어져야 믿는다
        showSense('eye', eye, p, ok);
      } else { see = null; showSense('eye', eye, null, false); }
    } catch (e) { console.error(e); }
    setTimeout(lookLoop, SEE_MS);
  }
  let heardAt = 0;
  AiEar.onword = (pcm) => {
    if (teachEar) { addEar(pcm); return; }
    if (!AiEar.ready || !ear.L.trained || ear.busy) return;
    const p = ear.L.predict(AiEar.embed(pcm)), c = ear.byId(p.cls);
    // '멈춤'은 덜 확실해도 따른다 — 잘못 멈추는 것이 잘못 달리는 것보다 낫다
    const ok = c.act === 'stop' ? p.conf >= STOP_CONF : (p.known && p.conf >= EAR_CONF);
    showSense('ear', ear, p, ok); heardAt = Date.now();
    if (ok && c.act) { said = { act: c.act, nm: c.nm, at: Date.now(), used: false }; }
  };
  setInterval(() => { $('micBar').style.width = Math.round(AiEar.level() * 100) + '%'; if (heardAt && Date.now() - heardAt > 2500) { heardAt = 0; showSense('ear', ear, null, false); } }, 100);

  // ── 무엇을 할지 정하기 ──  눈: 보이는 동안만 · 귀: 말 한 번에 정한 시간만 · 둘 다: 멈춤이 먼저, 그다음 말, 그다음 눈
  let honked = '';
  function decide() {
    const eyeAct = (mode !== 'ear' && see && Date.now() - see.at < SEE_STALE && see.cls) ? eye.byId(see.cls).act : null;
    const eyeNm = eyeAct ? eye.byId(see.cls).nm : '';
    const fresh = mode !== 'eye' && said && Date.now() - said.at < set.hold * 1000 ? said : null;
    if (fresh && fresh.act === 'stop') return ['stop', `👂 ${fresh.nm}`];
    if (eyeAct === 'stop') return ['stop', `👁 ${eyeNm}`];
    if (fresh && ACT[fresh.act].length === 4) return [fresh.act, `👂 ${fresh.nm}`];
    if (fresh && !fresh.used) { fresh.used = true; once(fresh.act, `👂 ${fresh.nm}`); }
    if (eyeAct && ACT[eyeAct].length < 4) { if (honked !== see.cls) { honked = see.cls; once(eyeAct, `👁 ${eyeNm}`); } return ['stop', `👁 ${eyeNm}`]; }
    honked = '';
    return eyeAct ? [eyeAct, `👁 ${eyeNm}`] : ['stop', ''];
  }
  let ledT = null;
  function once(act, why) { log(ACT[act][0] + ' ' + ACT[act][1], why); if (act === 'horn') kit.beep(49, 400); else { kit.led(15); clearTimeout(ledT); ledT = setTimeout(() => kit.led(0), 1200); } }
  function log(t, why) { const d = document.createElement('div'); d.textContent = `${t}  ${why}`; $('log').prepend(d); while ($('log').children.length > 8) $('log').lastChild.remove(); }
  let shown = '';
  function show(a, why) { $('cmd').textContent = ACT[a][0]; $('cmdNm').textContent = ACT[a][1]; $('cmdWhy').textContent = why; const k = a + why; if (kit.running && k !== shown && (a !== 'stop' || why)) log(ACT[a][0] + ' ' + ACT[a][1], why); shown = k; }
  const missing = () => {
    if (mode !== 'ear') { if (cam.age() > CAM_STALE) return '카메라 그림이 없어요. ① 연결을 확인해 주세요'; if (!eye.L.trained) return '② 눈을 먼저 학습시켜 주세요'; }
    if (mode !== 'eye') { if (!AiEar.on) return '마이크를 켜 주세요. ① 연결에 있어요'; if (!ear.L.trained) return '③ 귀를 먼저 학습시켜 주세요'; }
    return '';
  };
  $('start').onclick = () => {
    const m = missing(); if (m) { kit.toast(m, 2600); return; }
    if (eye.busy || ear.busy) { kit.toast('배우는 중이에요. 잠깐만 기다려 주세요'); return; }
    setTeach(''); said = null; shown = ''; honked = '';
    const t0 = Date.now();
    const ok = kit.run(async (r) => {
      while (r.alive()) {
        if (Date.now() - t0 > RUN_LIMIT_MS) { kit.toast('2분이 지나 멈췄어요. 다시 시작할 수 있어요', 3000); return; }
        if (mode !== 'eye' && !AiEar.on) return;
        const [a, why] = decide(), v = ACT[a]; r.drive(v[2] * set.spd, v[3] * TURN); show(a, why);
        if (!await r.sleep(100)) return;
      }
    });
    if (ok) { $('start').classList.add('hidden'); $('stop').classList.remove('hidden'); }
  };
  $('stop').onclick = () => kit.stop();
  function endRun() { clearTimeout(ledT); kit.led(0); $('start').classList.remove('hidden'); $('stop').classList.add('hidden'); said = null; show('stop', ''); }

  // ── 연결 ──
  async function openCam(o, btn) {
    kit.stop(); const old = btn.textContent; btn.disabled = true; btn.textContent = '켜는 중…'; $('camErr').textContent = ''; $('camMsg').style.display = ''; $('camMsg').textContent = '카메라를 켜는 중…'; $('camInfo').textContent = '';
    ['net', 'device', 'screen'].forEach(k => $('s-' + k).classList.remove('on'));
    try {
      const u = await cam.open(o, (url) => { btn.textContent = '찾는 중…'; $('camMsg').textContent = url.replace(/^\w+:\/\//, '') + ' 확인 중…'; });
      if (u === null) return false;
      if (o.kind === 'net') { const v = u.replace(/^(altino|http):\/\//, ''); kit.store.set('netUrl', v); $('netUrl').value = v; }
      if (o.kind !== 'screen') kit.store.set('camKind', o.kind);
      $('camInfo').textContent = cam.info; $('camMsg').style.display = 'none'; $('s-' + o.kind).classList.add('on'); if (o.kind === 'device') fillDevices();
      return true;
    } catch (e) {
      const m = e && e.name === 'NotAllowedError' ? (o.kind === 'screen' ? '창을 고르지 않았어요' : '카메라 권한을 허용해 주세요') : e && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') ? '카메라를 찾지 못했어요' : (e && e.message || String(e));
      $('camErr').textContent = '⚠ ' + m; $('camMsg').textContent = '카메라가 꺼져 있어요'; return false;
    } finally { btn.disabled = false; btn.textContent = old; }
  }
  $('netGo').onclick = () => { const v = $('netUrl').value.trim(); if (!v) { $('camErr').textContent = '⚠ 카메라 주소를 적어 주세요'; return; } openCam({ kind: 'net', url: v }, $('netGo')); };
  // 알티노 IP카메라에 와이파이 이름·암호 넣기(USB 시리얼, PC 크롬)
  kit.block($('wifiBox'));
  if (!CamWifi.supported) { $('wifiOpen').disabled = true; $('wifiOpen').textContent = '와이파이 넣기는 PC 크롬에서'; }
  $('wifiOpen').onclick = () => { $('wSay').textContent = ''; $('wifiBox').classList.remove('hidden'); };
  $('wClose').onclick = () => { $('wPw').value = ''; $('wifiBox').classList.add('hidden'); };
  $('wGo').onclick = async () => {
    const b = $('wGo'); b.disabled = true;
    try { const ip = await CamWifi.setup($('wSsid').value, $('wPw').value, (m) => { $('wSay').textContent = m; }); $('netUrl').value = ip; kit.store.set('netUrl', ip); $('wPw').value = ''; $('wSay').textContent = `✓ 됐어요! 카메라 주소는 ${ip} 이에요. 닫고 [무선 카메라 켜기]를 눌러요`; }
    catch (e) { $('wSay').textContent = '⚠ ' + (e && e.message || e); }
    b.disabled = false;
  };
  $('devGo').onclick = () => { const v = $('devSel').value; openCam(v === 'user' || !v ? { kind: 'device', facing: v || 'environment' } : { kind: 'device', deviceId: v }, $('devGo')); };
  $('scrGo').onclick = () => openCam({ kind: 'screen' }, $('scrGo'));
  async function fillDevices() { const s = $('devSel'), keep = s.value; [...s.options].slice(2).forEach(o => o.remove()); (await cam.devices()).filter(d => d.deviceId).forEach((d, i) => s.add(new Option(d.label || '카메라 ' + (i + 1), d.deviceId))); s.value = keep; }
  async function micOn() {
    try { await AiEar.open(); $('micInfo').textContent = '듣고 있어요'; $('micGo').textContent = '마이크 끄기'; return true; }
    catch (e) { kit.toast('⚠ 마이크를 켤 수 없어요. 권한을 허용해 주세요', 3000); return false; }
  }
  $('micGo').onclick = () => { if (!AiEar.on) { micOn(); return; } kit.stop(); setTeach(''); AiEar.close(); $('micInfo').textContent = '마이크 꺼짐'; $('micGo').textContent = '마이크 켜기'; };
  $('botGo').onclick = () => kit.openConnect();
  function paintBot() {
    const s = $('botSay'); if (!s) return; const i = kit.robotInfo();
    s.textContent = i.address ? (kit.connected ? `${i.name || '알티노'} 연결됨` : '연결하는 중이에요') : window.AltinoNative ? '차 바닥 번호를 보고 골라요.' : AltinoTransport.WebBluetoothTransport.supported ? '지금은 가짜 로봇이에요. 버튼을 눌러 진짜 알티노를 골라요.' : '이 브라우저에서는 가짜 로봇으로만 움직여요. PC·안드로이드 크롬이나 태블릿 앱을 써 주세요.';
  }
  if (window.AltinoNative || !(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia)) $('s-screen').style.opacity = .5, $('scrGo').disabled = true;

  // ── 화면 ──
  function go(t) { tab = t; [...$('tabs').children].forEach(b => b.classList.toggle('on', b.dataset.t === t)); ['link', 'eye', 'ear', 'drive'].forEach(k => $('p-' + k).classList.toggle('hidden', k !== t)); if (t !== 'ear') setTeach(''); if (t !== 'drive') kit.stop(); }
  $('tabs').onclick = (e) => { if (e.target.dataset.t) go(e.target.dataset.t); };
  const SAY = { eye: '배운 것이 보이는 동안만 움직이고, 안 보이거나 헷갈리면 멈춰요.', ear: '말을 알아들으면 정한 시간만 움직이고 멈춰요.', both: '말한 대로 움직이다가, 눈에 멈춤이 보이면 바로 멈춰요. 말이 없으면 눈으로 운전해요.' };
  function paintMode() { [...$('mode').children].forEach(b => b.classList.toggle('on', b.dataset.m === mode)); $('modeSay').textContent = SAY[mode]; }
  $('mode').onclick = (e) => { if (!e.target.dataset.m) return; kit.stop(); mode = e.target.dataset.m; kit.store.set('mode', mode); paintMode(); };
  const UNIT = { spd: '', hold: '초', conf: '%' };
  Object.keys(set).forEach(k => { const i = $(k), f = () => { $(k + 'V').textContent = set[k] + UNIT[k]; }; i.value = set[k]; f(); i.oninput = () => { set[k] = +i.value; f(); kit.store.set(k, set[k]); }; });
  const z = num('zoom', 1, 1, 4), zf = () => { cam.zoom($('zoom').value); $('zoomV').textContent = (+$('zoom').value).toFixed(1) + '배'; }; $('zoom').value = z; zf(); $('zoom').oninput = () => { zf(); kit.store.set('zoom', +$('zoom').value); };
  const flip = kit.store.get('flip', [false, false]), ff = () => { cam.flip(flip[0], flip[1]); $('flipH').classList.toggle('on', flip[0]); $('flipV').classList.toggle('on', flip[1]); };
  ['flipH', 'flipV'].forEach((id, i) => { $(id).onclick = () => { flip[i] = !flip[i]; ff(); kit.store.set('flip', flip); }; }); ff();
  window.addEventListener('pagehide', () => { cam.close(); AiEar.close(); });

  $('netUrl').value = kit.store.get('netUrl', '');
  go('link'); paintMode(); paintBot(); show('stop', ''); eye.paint(); ear.paint(); showSense('ear', ear, null, false); fillDevices(); lookLoop();
  (async () => {
    try { await CampAI.load(); await eye.restore(); } catch (e) { console.error(e); aiErr = '눈'; }
    try { await AiEar.load(); await ear.restore(); } catch (e) { console.error(e); aiErr += (aiErr ? '·' : '') + '귀'; }
    if (aiErr) kit.toast('⚠ AI(' + aiErr + ')를 준비하지 못했어요. 화면을 다시 열어 주세요', 5000);
    window.__ai = { eye, ear, cam, ready: !aiErr, see: () => see };          // 시험 도구용
  })();
})();
