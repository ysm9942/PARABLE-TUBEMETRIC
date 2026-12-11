// TubeMetric 대시보드 페이지 <-> 확장 프로그램(background) 중계.
// 대시보드는 window.postMessage({ __softcExt: 'req', id, action, payload }) 로 요청한다.
(() => {
  const host = location.hostname;
  const allowed =
    host === 'localhost' || host === '127.0.0.1' ||
    (host.endsWith('.vercel.app') && host.startsWith('parable-tubemetric'));
  if (!allowed) return;

  const VERSION = chrome.runtime.getManifest().version;
  const post = (msg) => window.postMessage({ ...msg, __softcExtFrom: 'ext' }, location.origin);

  const announce = () => post({ __softcExt: 'hello', version: VERSION });
  announce();
  document.addEventListener('DOMContentLoaded', announce);

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || ev.origin !== location.origin) return;
    const d = ev.data;
    if (!d || d.__softcExtFrom === 'ext') return;

    if (d.__softcExt === 'ping') {
      post({ __softcExt: 'pong', id: d.id, version: VERSION });
      return;
    }
    if (d.__softcExt !== 'req') return;

    // 장시간 작업이므로 port 로 연결해 진행 상황을 받는다 (service worker 유지 목적도 있음)
    const port = chrome.runtime.connect({ name: 'softc-job' });
    port.onMessage.addListener((m) => {
      if (m.type === 'progress') post({ __softcExt: 'progress', id: d.id, ...m.data });
      if (m.type === 'result') { post({ __softcExt: 'res', id: d.id, ok: true, data: m.data }); port.disconnect(); }
      if (m.type === 'error')  { post({ __softcExt: 'res', id: d.id, ok: false, error: m.error }); port.disconnect(); }
    });
    port.onDisconnect.addListener(() => {
      if (chrome.runtime.lastError) post({ __softcExt: 'res', id: d.id, ok: false, error: '확장 프로그램 연결이 끊어졌습니다: ' + chrome.runtime.lastError.message });
    });
    port.postMessage({ action: d.action, payload: d.payload });
  });
})();
