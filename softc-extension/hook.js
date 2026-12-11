// softc.one 페이지(MAIN world)에서 fetch / XHR 응답을 기록한다.
// 목적: 사이트가 내부적으로 호출하는 JSON API 엔드포인트를 찾아내기 위한 탐지용.
(() => {
  if (window.__SOFTC_HOOKED__) return;
  window.__SOFTC_HOOKED__ = true;
  const CAP = (window.__SOFTC_CAPTURES__ = []);
  const MAX = 60;

  const interesting = (url, ct) => {
    if (!url) return false;
    if (/\.(js|css|png|jpe?g|gif|svg|webp|woff2?|ico)(\?|$)/i.test(url)) return false;
    return /json|x-component|text\/plain/i.test(ct || '') || /\/api\//i.test(url);
  };

  // 관계도 등 데이터 추출용 전체 본문 (최대 20개 · 2MB)
  const BODIES = (window.__SOFTC_BODIES__ = []);
  const keepBody = (url, ct, body) => {
    if (!body || body.length > 2_000_000) return;
    if (!/json|x-component/i.test(ct || '') && !/^\s*[\[{]/.test(body)) return;
    if (BODIES.length >= 20) BODIES.shift();
    BODIES.push({ url, body, at: Date.now() });
  };

  const push = (entry) => {
    if (CAP.length >= MAX) CAP.shift();
    CAP.push(entry);
  };

  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const res = await origFetch.apply(this, args);
    try {
      const req = args[0];
      const url = typeof req === 'string' ? req : (req && req.url) || String(req);
      const method = (args[1] && args[1].method) || (req && req.method) || 'GET';
      const ct = res.headers.get('content-type') || '';
      if (interesting(url, ct)) {
        res.clone().text().then((body) => {
          keepBody(url, ct, body);
          push({ via: 'fetch', url: new URL(url, location.href).href, method, status: res.status, contentType: ct, size: body.length, preview: body.slice(0, 3000), at: Date.now() });
        }).catch(() => {});
      }
    } catch (_) {}
    return res;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__softcMeta = { method, url };
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      try {
        const m = this.__softcMeta || {};
        const ct = this.getResponseHeader('content-type') || '';
        if (interesting(m.url, ct) && (this.responseType === '' || this.responseType === 'text')) {
          const body = this.responseText || '';
          keepBody(m.url, ct, body);
          push({ via: 'xhr', url: new URL(m.url, location.href).href, method: m.method, status: this.status, contentType: ct, size: body.length, preview: body.slice(0, 3000), at: Date.now() });
        }
      } catch (_) {}
    });
    return origSend.apply(this, args);
  };
})();
