// 알티노 IP카메라에 와이파이 넣기 — USB 시리얼 115200(Web Serial, PC 크롬). 새온 OrchestraCameraServer 2.6.0 과 같은 순서:
//   포트를 열면 카메라가 다시 켜지며 'SYSTEM_INIT_OK' → 1초 뒤 'SET_WIFI_INFO:이름/암호\r\n' → 'SET_WIFI_INFO_OK' → 'WIFI_CONN_SUCCESS 주소'
//   const ip = await CamWifi.setup(이름, 암호, (말) => {});
// 포트를 열어도 안 켜지는 카메라가 있을 수 있어, 3초 기다려도 말이 없으면 DTR/RTS 로 한 번 다시 켠다(ESP32 계열의 흔한 방식 — 실물 미검증).
'use strict';
window.CamWifi = (function () {
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  async function setup(ssid, pw, say) {
    ssid = String(ssid || '').trim(); pw = String(pw || '');
    if (!ssid) throw new Error('와이파이 이름을 적어 주세요');
    if (/[\r\n]/.test(ssid + pw)) throw new Error('이름과 암호에 줄바꿈은 쓸 수 없어요');
    if (ssid.includes('/')) throw new Error("이름에 '/' 가 있으면 카메라가 알아듣지 못해요");
    let port; try { port = await navigator.serial.requestPort(); } catch (e) { throw new Error('카메라를 고르지 않았어요'); }
    try { await port.open({ baudRate: 115200 }); } catch (e) { throw new Error('카메라를 열지 못했어요. 새온 프로그램이 켜져 있으면 끄고 다시 해 주세요'); }
    let text = '', alive = true; const reader = port.readable.getReader(), dec = new TextDecoder();
    const loop = (async () => { try { while (alive) { const { value, done } = await reader.read(); if (done) break; text += dec.decode(value, { stream: true }); } } catch (e) {} })();
    const until = async (re, ms, err) => { const t = Date.now(); for (;;) { const m = text.match(re); if (m) return m; if (Date.now() - t > ms) { if (err) throw new Error(err); return null; } await wait(50); } };
    try {
      say('카메라가 켜지기를 기다리는 중…');
      if (!await until(/SYSTEM_INIT_OK/, 3000)) { try { await port.setSignals({ dataTerminalReady: false, requestToSend: true }); await wait(100); await port.setSignals({ dataTerminalReady: false, requestToSend: false }); } catch (e) {} }
      await until(/SYSTEM_INIT_OK/, 10000, '카메라가 답하지 않아요. USB 선을 뺐다 꽂고 다시 해 주세요');
      await wait(1000); say('와이파이 정보를 보내는 중…'); text = '';
      const w = port.writable.getWriter(); await w.write(new TextEncoder().encode(`SET_WIFI_INFO:${ssid}/${pw}\r\n`)); w.releaseLock();
      await until(/SET_WIFI_INFO_OK/, 10000, '카메라가 와이파이 정보를 받지 못했어요'); say('와이파이에 연결하는 중…');
      const m = await until(/WIFI_CONN_SUCCESS\D{0,4}(\d+\.\d+\.\d+\.\d+)\s/, 20000, '와이파이에 연결하지 못했어요. 이름·암호와 2.4GHz 와이파이인지 확인해 주세요');
      return m[1];
    } finally { alive = false; try { await reader.cancel(); } catch (e) {} await loop; try { reader.releaseLock(); } catch (e) {} try { await port.close(); } catch (e) {} }
  }
  return { setup, get supported() { return !!(navigator.serial && navigator.serial.requestPort); } };
})();
