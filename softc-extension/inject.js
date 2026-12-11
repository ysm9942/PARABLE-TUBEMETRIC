// 크롬 버전 호환용 주입기 (isolated world 에서 실행).
// 크롬 111 미만은 manifest 의 "world": "MAIN" 을 지원하지 않으므로,
// 페이지에 <script src> 로 hook 스크립트를 넣어 MAIN world 에서 실행되게 한다.
// 최신 크롬에서는 manifest 의 MAIN world 스크립트가 먼저 실행되고, hook 내부의 중복 방지 플래그로 두 번 걸리지 않는다.
(() => {
  const file = location.hostname === 'viewership.softc.one' ? 'hook.js' : 'hook_social.js';
  try {
    const s = document.createElement('script');
    s.src = chrome.runtime.getURL(file);
    s.async = false;
    s.onload = () => s.remove();
    (document.head || document.documentElement).appendChild(s);
  } catch (_) {}
})();
