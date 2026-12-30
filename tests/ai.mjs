// AI 연구실(ai.html) 시험 — 가짜 무선 카메라(MJPEG)·가짜 로봇으로 배우기→운전→끊기면 멈춤까지.  node tests/ai.mjs
import http from 'node:http'; import net from 'node:net'; import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), SHOTS = path.join(ROOT, 'tests', 'shots'); fs.mkdirSync(SHOTS, { recursive: true });
const STUB = fs.readFileSync(path.join(ROOT, 'tests', 'stub.js'), 'utf8');
let fail = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fail++; };
const PORT = 8100 + (process.pid % 800);
const srv = spawn(process.execPath, [path.join(ROOT, 'tools/serve.mjs'), String(PORT)], { stdio: 'ignore' });
const BASE = `http://localhost:${PORT}`;
const br = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const opt = { viewport: { width: 1280, height: 800 }, permissions: ['camera', 'microphone'] };
const newPage = async (init) => { const ctx = await br.newContext(opt); if (init) await ctx.addInitScript(init); const p = await ctx.newPage(); p._errs = []; p.on('pageerror', e => p._errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p._errs.push(m.text()); }); return p; };
const motor = (p) => p.evaluate(() => { const s = window.__altinoKit.state; return [s.motorA, s.steering]; });
for (let i = 0; i < 50; i++) { try { await fetch(BASE); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }

// 가짜 무선 카메라 — 그림 네 가지를 브라우저로 그려 JPEG 로 만들어 둔다. 살짝 흔들리는 8장씩
const mk = await newPage(); await mk.goto('about:blank');
const imgs = await mk.evaluate(() => { const c = document.createElement('canvas'); c.width = 320; c.height = 240; const g = c.getContext('2d'), o = {};
  for (const k of ['green', 'red', 'left', 'none']) o[k] = Array.from({ length: 8 }, (_, i) => { g.fillStyle = '#cfc8bd'; g.fillRect(0, 0, 320, 240); const x = 160 + i * 4 - 14, y = 120 + (i % 3) * 6;
    if (k === 'green') { g.fillStyle = '#18a050'; g.fillRect(x - 60, y - 60, 120, 120); } if (k === 'red') { g.fillStyle = '#d02020'; g.beginPath(); g.arc(x, y, 65, 0, 7); g.fill(); }
    if (k === 'left') { g.fillStyle = '#111'; g.beginPath(); g.moveTo(x - 80, y); g.lineTo(x, y - 60); g.lineTo(x, y - 20); g.lineTo(x + 80, y - 20); g.lineTo(x + 80, y + 20); g.lineTo(x, y + 20); g.lineTo(x, y + 60); g.fill(); }
    return c.toDataURL('image/jpeg', .8).split(',')[1]; }); return o; });
await mk.context().close();
let scene = 'none', frozen = false, n = 0;
const camSrv = http.createServer((q, r) => { if (q.url !== '/stream') { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=f' });
  const h = setInterval(() => { if (frozen) return; const b = Buffer.from(imgs[scene][n++ % 8], 'base64'); r.write(`--f\r\nContent-Type: image/jpeg\r\nContent-Length: ${b.length}\r\n\r\n`); const m = b.length >> 1; r.write(b.subarray(0, m)); r.write(b.subarray(m)); r.write('\r\n'); }, 60);
  r.on('close', () => clearInterval(h)); }); await new Promise(r => camSrv.listen(0, '127.0.0.1', r));
const CAM = `127.0.0.1:${camSrv.address().port}`;
// 가짜 알티노 IP카메라 — 0xFF 를 받을 때마다 [길이 LE][JPEG]. 길이와 그림을 여러 조각으로 나눠 보낸다
const socks = new Set(); const altSrv = net.createServer((s) => { socks.add(s); s.on('close', () => socks.delete(s)); s.on('error', () => {}); s.on('data', (d) => { for (const b of d) if (b === 0xFF && !frozen) { const j = Buffer.from(imgs[scene][n++ % 8], 'base64'), h = Buffer.alloc(4); h.writeUInt32LE(j.length); s.write(h.subarray(0, 2)); setTimeout(() => { s.write(h.subarray(2)); s.write(j.subarray(0, 700)); setTimeout(() => s.write(j.subarray(700)), 8); }, 8); } }); });
await new Promise(r => altSrv.listen(0, '127.0.0.1', r)); const ALT = `altino://127.0.0.1:${altSrv.address().port}`;

async function browserFlow() {
  console.log('■ 이어 주기(relay) 안전');
  const st = async (u, h) => (await fetch(BASE + '/cam?url=' + encodeURIComponent(u), { headers: h || {} })).status;
  ok(await st('http://8.8.8.8/') === 400 && await st('http://example.com/') === 400 && await st('file:///etc/passwd') === 400, '바깥 주소·이름·파일은 거절');
  ok(await st(`http://${CAM}/stream`, { 'sec-fetch-site': 'cross-site' }) === 403, '다른 누리집에서 부르면 거절');

  console.log('■ 눈: 무선 카메라 → 배우기 → 운전');
  const p = await newPage(); await p.goto(BASE + '/ai.html'); await p.waitForFunction(() => window.__ai && window.__ai.ready, null, { timeout: 40000 });
  await p.screenshot({ path: path.join(SHOTS, 'ai_link.png') });
  await p.click('#netGo'); ok((await p.textContent('#camErr')).includes('주소를 적어'), '주소가 비면 알려 줌');
  await p.fill('#netUrl', ALT); await p.click('#netGo'); await p.waitForFunction(() => document.getElementById('camInfo').textContent.includes('무선'), null, { timeout: 8000 });
  ok(true, '알티노 IP카메라 그림이 들어옴');
  scene = 'left'; await p.waitForTimeout(500); const side = () => p.evaluate(() => { const d = document.getElementById('view').getContext('2d').getImageData(0, 0, 320, 240).data; let l = 0, r = 0; for (let y = 60; y < 180; y++) for (let x = 0; x < 320; x++) if (d[(y * 320 + x) * 4] < 80) { if (x < 160) l++; else r++; } return l > r; });
  const s0 = await side(); await p.click('#flipH'); await p.waitForTimeout(400); ok(s0 && !(await side()), '좌우 뒤집기'); await p.click('#flipH');
  await p.click('[data-t="eye"]');
  const teach = async (id, s) => { scene = s; await p.waitForTimeout(400); const b = await p.locator('#eye-tc-' + id).boundingBox(); await p.mouse.move(b.x + 20, b.y + 10); await p.mouse.down(); await p.waitForFunction((k) => window.__ai.eye.L.count(k) >= 10, id, { timeout: 15000 }); await p.mouse.up(); };
  ok(await p.locator('#eyeTrain').isDisabled(), '본보기가 모자라면 학습 잠김');
  await teach('a', 'green'); await teach('b', 'red'); await teach('c', 'left'); await teach('none', 'none');
  await p.click('#eyeTrain'); await p.waitForFunction(() => window.__ai.eye.L.trained, null, { timeout: 20000 }); await p.waitForTimeout(300);
  ok(/100%/.test(await p.textContent('#eyeSay')), '학습 결과: ' + await p.textContent('#eyeSay')); await p.screenshot({ path: path.join(SHOTS, 'ai_eye.png') });
  await p.click('[data-t="drive"]'); scene = 'green'; await p.waitForTimeout(900); await p.click('#start'); await p.waitForTimeout(700);
  let m = await motor(p); ok(m[0] > 0 && m[1] === 0, '초록 카드 → 전진 ' + m); await p.screenshot({ path: path.join(SHOTS, 'ai_drive.png') });
  scene = 'left'; await p.waitForTimeout(1500); m = await motor(p); ok(m[0] > 0 && m[1] < 0, '왼쪽 화살표 → 왼쪽 ' + m);
  scene = 'red'; await p.waitForTimeout(1500); ok((await motor(p))[0] === 0, '빨간 카드 → 멈춤');
  scene = 'green'; await p.waitForTimeout(1500); ok((await motor(p))[0] > 0, '다시 초록 → 전진');
  frozen = true; await p.waitForTimeout(2300); ok((await motor(p))[0] === 0, '무선 영상이 얼어붙으면 멈춤'); ok((await p.textContent('#camMsg')).includes('멈췄어요'), '그림이 멈췄다고 알림'); frozen = false;
  ok(await p.waitForFunction(() => window.__altinoKit.state.motorA > 0, null, { timeout: 6000 }).then(() => true, () => false), '영상이 돌아오면 6초 안에 이어서 전진'); await p.click('#stop'); await p.waitForTimeout(200); ok((await motor(p))[0] === 0, '■ 멈춰');
  const f0 = await p.evaluate(() => window.__ai.cam.frames); for (const s of socks) s.destroy(); await p.waitForTimeout(2600); ok(await p.evaluate((f) => window.__ai.cam.frames > f + 5 && window.__ai.cam.age() < 1000, f0), '카메라 연결이 끊겨도 스스로 다시 이음');
  await p.reload(); await p.waitForFunction(() => window.__ai && window.__ai.eye.L.trained, null, { timeout: 40000 }); ok(true, '다시 열어도 배운 것이 남아 있음');

  console.log('■ 귀: 배우기 → 말로 운전');
  await p.click('[data-t="link"]'); await p.click('#micGo'); await p.waitForFunction(() => AiEar.on); ok(true, '마이크 켜짐');
  await p.click('[data-t="ear"]');
  // 낱말 흉내: 높낮이가 다르게 움직이는 소리. 실제 사람 목소리 시험 결과는 docs/AI_LAB.md
  await p.evaluate(() => { AiEar.close(); window.__say = (k, i) => { const x = new Float32Array(AiEar.CLIP); let ph = 0; for (let j = 0; j < x.length; j++) { const t = j / 44100, f = k === 'a' ? 300 + 900 * t : k === 'b' ? 1500 - 1100 * t : 700; ph += 2 * Math.PI * (f + i * 6) / 44100; const e = t > .2 && t < .7 ? Math.sin((t - .2) / .5 * Math.PI) : 0; x[j] = (k === 'n' ? 0 : e * .4 * (Math.sin(ph) + .5 * Math.sin(2 * ph))) + (Math.random() - .5) * (k === 'n' ? .02 + i * .01 : .004); } return x; };
    for (const [id, k] of [['a', 'a'], ['b', 'b'], ['none', 'n']]) for (let i = 0; i < 10; i++) window.__ai.ear.L.add(id, AiEar.embed(window.__say(k, i))); window.__ai.ear.paint(); });
  await p.click('#earTrain'); await p.waitForFunction(() => window.__ai.ear.L.trained && !window.__ai.ear.busy, null, { timeout: 30000 }); ok(/100%/.test(await p.textContent('#earSay')), '학습 결과: ' + await p.textContent('#earSay')); await p.screenshot({ path: path.join(SHOTS, 'ai_ear.png') });
  await p.click('[data-t="drive"]'); await p.click('[data-m="ear"]'); await p.click('#start'); await p.waitForTimeout(150); ok(await p.locator('#stop').isHidden(), '마이크가 꺼져 있으면 시작 안 함');
  await p.click('[data-t="link"]'); await p.click('#micGo'); await p.waitForFunction(() => AiEar.on); await p.evaluate(() => { const f = AiEar.onword; AiEar.onword = null; window.__hear = (k) => f(window.__say(k, 3.5)); });   // 가짜 마이크의 삑 소리는 끊고 우리가 들려준다
  await p.click('[data-t="drive"]'); await p.click('#start'); await p.waitForTimeout(400); ok((await motor(p))[0] === 0, '말하기 전에는 가만히');
  await p.evaluate(() => window.__hear('a')); await p.waitForTimeout(400); ok((await motor(p))[0] > 0, "'출발' → 전진"); await p.waitForTimeout(2300); ok((await motor(p))[0] === 0, '2초가 지나면 스스로 멈춤');
  await p.evaluate(() => window.__hear('a')); await p.waitForTimeout(400); await p.evaluate(() => window.__hear('b')); await p.waitForTimeout(300); ok((await motor(p))[0] === 0, "가는 중에 '멈춰' → 바로 멈춤"); await p.click('#stop');
  ok(await p.evaluate(() => { let c = 0, len = 0; const k = AiEar.createCutter(x => { c++; len = x.length; }); const q = () => Float32Array.from({ length: 44100 }, () => (Math.random() - .5) * .002); k.push(q()); k.push(window.__say('a', 1)); k.push(q()); k.push(window.__say('b', 1)); k.push(q()); return c === 2 && len === AiEar.CLIP; }), '말 두 번 → 두 조각으로 자름');
  await p.click('[data-t="link"]'); await p.click('#micGo'); 
  await p.fill('#netUrl', `${CAM}/stream`); await p.click('#netGo'); await p.waitForFunction(() => document.getElementById('camInfo').textContent.includes('무선')); ok(true, 'http MJPEG 카메라도 됨'); await p.click('#micGo'); await p.waitForFunction(() => AiEar.on); await p.evaluate(() => { AiEar.onword = null; }); scene = 'red'; await p.waitForTimeout(1200);
  await p.click('[data-t="drive"]'); await p.click('[data-m="both"]'); await p.click('#start'); await p.evaluate(() => window.__hear('a')); await p.waitForTimeout(500); ok((await motor(p))[0] === 0, "둘 다: '출발'이라고 해도 빨간 카드가 보이면 멈춤");
  scene = 'none'; await p.waitForTimeout(1300); await p.evaluate(() => window.__hear('a')); await p.waitForTimeout(400); ok((await motor(p))[0] > 0, "둘 다: 아무것도 없으면 '출발' → 전진");
  await p.click('[data-t="link"]'); await p.waitForTimeout(200); ok((await motor(p))[0] === 0, '운전 화면을 벗어나면 멈춤');
  ok(!p._errs.length, '오류 없음 ' + p._errs.join(' | ')); await p.context().close();
}
async function appFlow() {
  console.log('■ 태블릿 앱(AltinoCam)·웹 블루투스');
  const p = await newPage(STUB + `;window.AltinoCam={open(u){this.u=u;this.all=(this.all||[]).concat(u);return u.includes(':81/stream')?(this.on=true):(this.on=false,true)},close(){this.on=false},status(){return this.on?'':'응답 404'},frame(s){return this.on?(s+1)+'|${imgs.red[0]}':''}};`);
  await p.goto(BASE + '/ai.html'); await p.fill('#netUrl', '192.168.4.1'); await p.click('#netGo'); await p.waitForFunction(() => document.getElementById('camInfo').textContent.includes(':81/stream'), null, { timeout: 8000 });
  ok(await p.evaluate(() => AltinoCam.all.join() === 'altino://192.168.4.1,http://192.168.4.1:81/stream'), '주소만 적으면 알티노 방식 → 흔한 길 순서로 찾음'); ok(await p.locator('#scrGo').isDisabled(), '앱에서는 창 나누기 잠김'); ok(!p._errs.length, '오류 없음 ' + p._errs.join(' | ')); await p.context().close();
  // 와이파이 넣기(USB 시리얼 흉내)
  const w = await newPage(`(()=>{let c;const e=new TextEncoder(),say=(t,ms)=>setTimeout(()=>c&&c.enqueue(e.encode(t)),ms);window.__tx=[];
    const port={open:async(o)=>{window.__baud=o.baudRate;port.readable=new ReadableStream({start(k){c=k},cancel(){c=null}});port.writable=new WritableStream({write(b){const t=new TextDecoder().decode(b);window.__tx.push(t);say('SET_WIFI_INFO_OK\\r\\n',50);say('WIFI_CONN_SUCCESS 192.168.0.',150);say('57\\r\\n',300)}});say('boot SYSTEM_',50);say('INIT_OK\\r\\n',120)},setSignals:async()=>{},close:async()=>{window.__closed=true}};
    Object.defineProperty(navigator,'serial',{value:{requestPort:async()=>port}})})();`);
  await w.goto(BASE + '/ai.html'); await w.click('#wifiOpen'); await w.click('#wGo'); ok((await w.textContent('#wSay')).includes('이름을 적어'), '와이파이 이름이 비면 알려 줌');
  await w.fill('#wSsid', '교실 AP'); await w.fill('#wPw', 'pw/12 34'); await w.screenshot({ path: path.join(SHOTS, 'ai_wifi.png') }); await w.click('#wGo'); await w.waitForFunction(() => document.getElementById('wSay').textContent.includes('✓'), null, { timeout: 6000 });
  ok(await w.evaluate(() => __baud === 115200 && __tx.join() === 'SET_WIFI_INFO:교실 AP/pw/12 34\r\n' && netUrl.value === '192.168.0.57' && __closed && wPw.value === ''), '와이파이 넣기 → 카메라 주소가 저절로 적힘');
  ok(await w.evaluate(() => !JSON.stringify(localStorage).includes('pw/12')), '암호는 저장하지 않음'); ok(!w._errs.length, '오류 없음 ' + w._errs.join(' | ')); await w.context().close();
  // 웹 블루투스: 구형 알티노 흉내(28바이트에 56바이트로 답)
  const q = await newPage(`(()=>{window.__w=[];const L={},n={startNotifications:async()=>{},addEventListener:(e,f)=>{n.f=f}},w={properties:{writeWithoutResponse:true},writeValueWithoutResponse:async(b)=>{window.__w.push(b.length);if(b.length===28){const f=new Uint8Array(56);f[0]=2;f[55]=3;f[8]=77;let k=0;for(let i=0;i<56;i++)if(i!==2)k+=f[i];f[2]=k&255;n.f({target:{value:new DataView(f.buffer)}})}}};
    const d={id:'x1',name:'ALTINO-B7CE',addEventListener:(e,f)=>{L[e]=f},gatt:{connect:async()=>({getPrimaryService:async()=>({getCharacteristic:async(u)=>u.startsWith('49535343-1e4d')?n:w})}),disconnect(){}}};
    window.__drop=()=>L.gattserverdisconnected();Object.defineProperty(navigator,'bluetooth',{value:{requestDevice:async()=>{if(window.__cancel)throw new Error('x');return d}}})})();`);
  await q.goto(BASE + '/ai.html'); await q.evaluate(() => { window.__cancel = true; }); await q.click('#botGo'); await q.waitForTimeout(200); ok(await q.evaluate(() => window.__altinoKit.connected && !window.__altinoKit.robotInfo().address), '고르기를 취소하면 가짜 로봇 그대로');
  await q.evaluate(() => { window.__cancel = false; }); await q.click('#botGo'); await q.waitForFunction(() => window.__altinoKit.sensor.ir1 === 77, null, { timeout: 5000 });
  ok(await q.evaluate(() => window.__altinoKit.robotInfo().name === 'ALTINO-B7CE' && AltinoProtocol.getModel() === 'classic' && window.__w.slice(-1)[0] === 28), '웹 블루투스로 구형 연결 · 28바이트로 보내고 센서 읽음');
  await q.evaluate(() => window.__drop()); await q.waitForTimeout(100); ok(await q.evaluate(() => !window.__altinoKit.connected), '끊김 감지'); await q.waitForFunction(() => window.__altinoKit.connected, null, { timeout: 4000 }); ok(true, '스스로 다시 연결');
  await q.goto(BASE + '/c01.html'); await q.click('#kitStatus'); await q.waitForTimeout(150); ok(await q.evaluate(() => !window.__altinoKit.robotInfo().address), '캠프 화면은 그대로 가짜 로봇만'); ok(!q._errs.length, '오류 없음 ' + q._errs.join(' | ')); await q.context().close();
}
try { await Promise.all([browserFlow(), appFlow()]); } catch (e) { fail++; console.log('  ✗ 시험이 중간에 멈춤: ' + e.message.split('\n')[0]); }
await br.close(); camSrv.closeAllConnections(); camSrv.close(); for (const s of socks) s.destroy(); altSrv.close(); srv.kill(); console.log(fail ? `\n실패 ${fail}건` : '\n모두 통과'); process.exit(fail ? 1 : 0);
