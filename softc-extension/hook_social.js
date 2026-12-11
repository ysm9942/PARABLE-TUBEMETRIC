// Instagram / TikTok 페이지(MAIN world)에서 사이트 자체가 호출하는 API 응답 본문을 기록한다.
// 사이트의 서명·토큰 로직을 그대로 쓰므로 우리가 별도로 요청을 위조할 필요가 없다.
(() => {
  if (window.__SOCIAL_HOOKED__) return;
  window.__SOCIAL_HOOKED__ = true;
  const CAP = (window.__SOCIAL_CAPTURES__ = []);
  const MAX = 60;
  const PATTERNS = [
    /\/item_list/i,                     // TikTok 프로필 영상 목록 (/api/post/item_list, /api/creator/item_list)
    /\/graphql\/query/i,                // Instagram GraphQL
    /\/api\/graphql/i,
    /\/api\/v1\/clips\//i,              // Instagram 릴스
    /\/api\/v1\/feed\/user\//i,
  ];
  const match = (url) => !!url && PATTERNS.some((p) => p.test(url));
  const bodyText = (b) => {
    try {
      if (!b) return '';
      if (typeof b === 'string') return b.slice(0, 4000);
      if (b instanceof URLSearchParams) return b.toString().slice(0, 4000);
      if (b instanceof FormData) return [...b.entries()].map(([k, v]) => `${k}=${typeof v === 'string' ? v : ''}`).join('&').slice(0, 4000);
    } catch (_) {}
    return '';
  };
  // reqBody: 요청 본문 (Instagram 최신 doc_id 를 알아내는 데 사용)
  const push = (url, body, reqBody) => {
    if (!body || body.length > 5_000_000) return;
    if (CAP.length >= MAX) CAP.shift();
    CAP.push({ url, body, reqBody: reqBody || '', at: Date.now() });
  };

  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const res = await origFetch.apply(this, args);
    try {
      const req = args[0];
      const url = typeof req === 'string' ? req : (req && req.url) || String(req);
      const rb = bodyText((args[1] && args[1].body) || '');
      if (match(url)) res.clone().text().then((b) => push(url, b, rb)).catch(() => {});
    } catch (_) {}
    return res;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__socialUrl = url;
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    if (match(String(this.__socialUrl || ''))) {
      const rb = bodyText(args[0]);
      this.addEventListener('load', () => {
        try {
          if (this.responseType === '' || this.responseType === 'text') push(String(this.__socialUrl), this.responseText, rb);
          else if (this.responseType === 'json') push(String(this.__socialUrl), JSON.stringify(this.response), rb);
        } catch (_) {}
      });
    }
    return origSend.apply(this, args);
  };
})();
