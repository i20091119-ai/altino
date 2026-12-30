// 개발용 정적 서버 — 브라우저에서 앱을 가짜 로봇으로 열어 본다(파이썬 없이).
//   node tools/serve.mjs          → http://localhost:8099/t00.html
//   node tools/serve.mjs 8100     ← 포트를 바꿀 때
// AI 연구실(ai.html)용 무선 카메라 이어 주기: /cam?url=altino://192.168…(알티노 IP카메라) 또는 http://192.168…  — 브라우저는 다른 주소의 그림을 못 읽게 막으므로 여기서 받아 넘긴다.
//   이 컴퓨터에서 연 화면만 쓸 수 있고(localhost), 같은 공유기 안의 주소(사설 IP)만 받는다.
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const WEB = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'webapp');
const PORT = +(process.argv[2] || 8099);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.json': 'application/json' };
const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/;
// 알티노 IP카메라(새온): TCP 80, 0xFF 를 보낼 때마다 [길이 4바이트 LE][JPEG] 한 장 → 브라우저가 읽는 MJPEG 로 바꿔 준다
function altinoCam(host, port, res, bad) {
  let buf = Buffer.alloc(0), gone = false; const s = net.connect({ host, port });
  const end = (m) => { if (gone) return; gone = true; s.destroy(); if (!res.headersSent) bad(502, m); else res.destroy(); };
  const ask = () => { if (!gone) s.write(Buffer.from([0xFF])); };
  s.setTimeout(3000, () => end('카메라가 답하지 않아요')); s.on('error', (e) => end('카메라에 닿지 않아요: ' + e.message)); s.on('close', () => end('카메라가 끊었어요')); res.on('close', () => end(''));
  s.on('connect', ask);
  s.on('data', (d) => {
    buf = Buffer.concat([buf, d]); if (buf.length < 4) return; const n = buf.readUInt32LE(0);
    if (n < 4 || n > 4e6) return end('알티노 카메라가 아니에요'); if (buf.length < n + 4) return;
    const jpg = buf.subarray(4, n + 4); buf = Buffer.alloc(0);
    if (!(jpg[0] === 0xFF && jpg[1] === 0xD8)) return end('그림이 아니에요');
    if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=f', 'Cache-Control': 'no-store' });
    res.write(`--f\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpg.length}\r\n\r\n`); res.write(jpg); res.write('\r\n');
    setTimeout(ask, 40);
  });
}
function relay(req, res) {
  const bad = (n, m) => { res.writeHead(n, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(m); };
  if (!/^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress || '') || !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) return bad(403, '이 컴퓨터에서만 쓸 수 있어요');
  if (/^(cross-site|same-site)$/.test(req.headers['sec-fetch-site'] || '')) return bad(403, '다른 누리집에서는 쓸 수 없어요');
  let u; try { u = new URL(new URL(req.url, 'http://x').searchParams.get('url')); } catch (e) { return bad(400, '주소가 없어요'); }
  const host = u.hostname, al = u.protocol === 'altino:';
  if (!(al || u.protocol === 'http:') || !/^\d+\.\d+\.\d+\.\d+$/.test(host) || !PRIVATE.test(host)) return bad(400, '같은 공유기 안의 http 주소(숫자)만 돼요');
  if (al) return altinoCam(host, +u.port || 80, res, bad);
  const q = http.get(u, { timeout: 5000 }, (r) => { res.writeHead(r.statusCode, { 'Content-Type': r.headers['content-type'] || 'application/octet-stream', 'Cache-Control': 'no-store' }); r.pipe(res); r.on('error', () => res.destroy()); });
  q.on('timeout', () => q.destroy(new Error('시간 초과'))); q.on('error', (e) => { if (!res.headersSent) bad(502, '카메라에 닿지 않아요: ' + e.message); else res.destroy(); });
  res.on('close', () => q.destroy());
}
http.createServer((req, res) => {
  if (req.url.startsWith('/cam?')) return relay(req, res);
  let rel = decodeURIComponent(req.url.split('?')[0]); if (rel === '/') rel = '/index.html';
  const p = path.join(WEB, rel);
  if (!p.startsWith(WEB) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end('없는 파일: ' + rel); console.log('404 ' + rel); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(p).pipe(res);
}).listen(PORT, () => {
  console.log(`webapp/ 을 띄웠습니다 → http://localhost:${PORT}/`);
  console.log('브라우저에서는 가짜 로봇으로 동작합니다. 끝내려면 Ctrl+C');
});
