// Instagram 릴스 / TikTok 영상 수집 (background.js 에서 importScripts 로 불러옴)
//
// 공통 원칙
// - 사용자의 실제 크롬(이미 로그인된 세션)에서 사이트를 연다. undetected_chromedriver 불필요.
// - 1순위: 사이트 자체가 호출하는 API 응답(hook_social.js 가 기록)이나, 같은 출처 fetch 로 받은 JSON.
// - 2순위: 기존 Python 스크래퍼와 같은 DOM 파싱.
// - 라이브 지표처럼 백그라운드 탭에서 조용히 수집한다. 스크롤에 의존하지 않도록
//   Instagram 은 내부 API, TikTok 은 페이지 안에서 영상 목록 API 를 직접 호출한다.
// - 로그인 화면·보안 퍼즐처럼 사람이 직접 해야 할 때, 또는 최후 수단(화면 파싱)일 때만 탭을 앞으로 띄운다.

/* global sleep, rand, run, waitTabComplete, Guard */

async function openWorkWindow(url, opts = {}) {
  if (opts.window) {
    // 작은 별도 창 (포커스는 뺏지 않음). Instagram 은 화면에 보여야 무한 스크롤·지연 로딩이 정상 동작한다.
    const win = await chrome.windows.create({ url, focused: false, type: 'normal', width: 520, height: 900, left: 40, top: 40 });
    const tab = (win.tabs && win.tabs[0]) || (await chrome.tabs.query({ windowId: win.id }))[0];
    return { windowId: win.id, tabId: tab.id, ownWindow: true };
  }
  // 별도 창 대신 현재 창의 백그라운드 탭 (화면에 아무것도 뜨지 않음)
  const tab = await chrome.tabs.create({ url, active: false });
  return { windowId: tab.windowId, tabId: tab.id };
}

async function closeWork(w) {
  try {
    if (w.ownWindow) await chrome.windows.remove(w.windowId);
    else await chrome.tabs.remove(w.tabId);
  } catch (_) {}
}

async function surfaceWindow(w) {
  try {
    await chrome.windows.update(w.windowId, { focused: true });
    await chrome.tabs.update(w.tabId, { active: true });
  } catch (_) {}
}

async function navigate(w, url) {
  await Guard.throttle(/tiktok\.com/.test(url) ? 'tiktok' : /instagram\.com/.test(url) ? 'instagram' : 'softc');
  await chrome.tabs.update(w.tabId, { url });
  await sleep(500);
  await waitTabComplete(w.tabId);
}

function clearSocialCaptures() {
  if (window.__SOCIAL_CAPTURES__) window.__SOCIAL_CAPTURES__.length = 0;
  return true;
}

function scrollDown(px) {
  window.scrollBy(0, px || 1800);
  return { y: window.scrollY, h: document.body.scrollHeight };
}

// ══════════════════════════════════════════════════════════════════════════
// Instagram
// ══════════════════════════════════════════════════════════════════════════

function igPageState() {
  const path = location.pathname;
  const body = (document.body && document.body.innerText) || '';
  const loginWall =
    path.startsWith('/accounts/login') ||
    !!document.querySelector('input[name="username"][type="text"], input[name="password"]');
  const links = document.querySelectorAll("a[href*='/reel/'], a[href*='/p/']").length;
  // '페이지를 사용할 수 없음' 문구가 보여도 릴스·게시물 링크나 프로필 헤더가 있으면 정상 페이지로 본다
  const notFoundText = /죄송합니다\. 페이지를 사용할 수 없습니다|페이지를 사용할 수 없습니다|Sorry, this page isn't available|Page not found/i.test(document.title + ' ' + body.slice(0, 3000));
  const hasProfile = !!document.querySelector('header section, header h2, header h1, img[alt*="프로필 사진"], img[alt*="profile picture"]');
  const notFound = notFoundText && links === 0 && !hasProfile;
  const challenge = path.startsWith('/challenge') || path.startsWith('/accounts/suspended');
  return { path, loginWall, notFound, notFoundText, hasProfile, challenge, links, title: document.title };
}


// 1순위 (2026 방식): 릴스 탭을 실제로 열고, Instagram 웹이 스스로 받은 데이터만 읽는다.
//   - 첫 화면: HTML 안의 <script type="application/json"> (서버 렌더링된 xdt_api__v1__clips__user__connection_v2)
//   - 스크롤 시: 페이지가 보낸 /graphql/query 응답 (hook_social.js 가 기록)
//   - 그리드 화면: 릴스 링크와 썸네일 위 조회수
//   우리가 직접 API 를 호출하지 않으므로 401/429("잠시 후 다시 시도") 같은 자동화 차단을 거의 받지 않는다.
//   product_type 이 clips 인 것만 남겨 릴스만 수집한다.
function igCollectFromPage() {
  const found = new Map();
  const parseNum = (text) => {
    const t = String(text || '').trim().replace(/[,\s]/g, '');
    const m = t.match(/^([\d.]+)([만억천KkMm]?)$/);
    if (!m) return 0;
    let n = parseFloat(m[1]);
    const u = m[2];
    if (u === '만') n *= 1e4; else if (u === '억') n *= 1e8; else if (u === '천' || /k/i.test(u)) n *= 1e3; else if (/m/i.test(u)) n *= 1e6;
    return Math.round(n);
  };
  const visit = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > 30) return;
    if (Array.isArray(o)) { for (const v of o) visit(v, depth + 1); return; }
    if (typeof o.code === 'string' && ('like_count' in o || 'play_count' in o || 'ig_play_count' in o || 'taken_at' in o)) {
      const isReel = o.product_type ? o.product_type === 'clips' : (o.media_type === 2 || 'play_count' in o || 'ig_play_count' in o);
      if (isReel) {
        const prev = found.get(o.code) || {};
        const cands = o.image_versions2 && o.image_versions2.candidates;
        found.set(o.code, {
          media_pk: String(o.pk || o.id || prev.media_pk || ''),
          code: o.code,
          caption_text: (o.caption && o.caption.text) || prev.caption_text || '',
          taken_at: o.taken_at ? new Date(o.taken_at * 1000).toISOString() : (prev.taken_at || ''),
          like_count: o.like_count || prev.like_count || 0,
          comment_count: o.comment_count || prev.comment_count || 0,
          view_count: o.play_count || o.ig_play_count || o.view_count || o.video_view_count || prev.view_count || 0,
          thumbnail_url: (cands && cands[0] && cands[0].url) || prev.thumbnail_url || '',
        });
      }
    }
    for (const k in o) visit(o[k], depth + 1);
  };
  const parseText = (txt) => {
    const t = String(txt || '').replace(/^for \(;;\);/, '');
    for (const part of t.split(/\n(?=\{)/)) { try { visit(JSON.parse(part), 0); } catch (_) {} }
  };
  let ssr = 0;
  for (const sc of document.querySelectorAll('script[type="application/json"]')) {
    const t = sc.textContent || '';
    if (t.length > 50 && /"code":"/.test(t) && /clips|play_count|xdt_api/.test(t)) { ssr++; parseText(t); }
  }
  const caps = window.__SOCIAL_CAPTURES__ || [];
  let blocked = '';
  for (const c of caps) {
    parseText(c.body);
    if (/"require_login":true|login_required|Please wait a few minutes|몇 분 후에 다시/i.test(String(c.body).slice(0, 500))) blocked = String(c.body).slice(0, 160);
  }
  // 그리드: 릴스 링크 + 썸네일 위 조회수 (API 데이터에 조회수가 없을 때 보완)
  const grid = [];
  for (const a of document.querySelectorAll("a[href*='/reel/']")) {
    const m = (a.getAttribute('href') || '').match(/\/reel\/([A-Za-z0-9_-]+)/);
    if (!m) continue;
    const spans = [...a.querySelectorAll('span')].map((x) => (x.textContent || '').trim()).filter((t) => /^[\d.,]+[만억천KkMm]?$/.test(t));
    const img = a.querySelector('img');
    grid.push({ code: m[1], view_count: spans.length ? parseNum(spans[0]) : 0, thumbnail_url: img ? (img.currentSrc || img.src || '') : '' });
  }
  for (const g of grid) {
    const r = found.get(g.code);
    if (r && !r.view_count && g.view_count) r.view_count = g.view_count;
    if (r && !r.thumbnail_url) r.thumbnail_url = g.thumbnail_url;
  }
  return { reels: [...found.values()], grid, ssr, captures: caps.length, blocked, y: window.scrollY, h: document.body ? document.body.scrollHeight : 0 };
}

// 2순위: Instagram 웹이 지금 쓰는 내부 API 를 같은 출처에서 호출 (로그인 쿠키 자동 포함)
//   ① GraphQL clips 커넥션 (doc_id 27234427476213202, xdt_api__v1__clips__user__connection_v2)
//      — 2026년 7월 instaloader 가 조회수(play_count) 수집용으로 채택한 최신 경로
//   ② REST /api/v1/clips/user/ — ①이 바뀌었을 때의 대안
//   doc_id 는 Instagram 이 수시로 바꾸므로, 페이지가 실제로 보낸 요청에서 최신 doc_id 를 먼저 찾아 쓴다.
async function igFetchViaApi(username, amount) {
  const APP_ID = '936619743392459';
  const CLIPS_DOC_ID = '27234427476213202';
  const csrf = (document.cookie.match(/(?:^|; )csrftoken=([^;]+)/) || [])[1] || '';
  const H = { 'x-ig-app-id': APP_ID, 'x-requested-with': 'XMLHttpRequest', 'x-csrftoken': csrf, 'x-asbd-id': '129477' };
  const out = { ok: false, reels: [], step: '', tried: [] };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const mapMedia = (m) => ({
    media_pk: String(m.pk || m.id || ''),
    code: m.code,
    caption_text: (m.caption && m.caption.text) || '',
    taken_at: m.taken_at ? new Date(m.taken_at * 1000).toISOString() : '',
    like_count: m.like_count || 0,
    comment_count: m.comment_count || 0,
    view_count: m.play_count || m.ig_play_count || m.view_count || m.video_view_count || 0,
    thumbnail_url: (m.image_versions2 && m.image_versions2.candidates && m.image_versions2.candidates[0] && m.image_versions2.candidates[0].url) || '',
  });
  const fail = async (res, step) => {
    out.status = res.status;
    out.error = `${step} ${res.status}`;
    try { out.message = ((await res.json()) || {}).message || ''; } catch (_) {}
  };

  try {
    // ── 사용자 ID ──
    out.step = 'profile';
    let userId = '';
    const pr = await fetch(`/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`, { headers: H, credentials: 'include' });
    if (pr.ok) {
      const pj = await pr.json();
      userId = (pj && pj.data && pj.data.user && pj.data.user.id) || '';
    } else if ([401, 403, 429].includes(pr.status)) { await fail(pr, 'profile'); return out; }
    out.diag = [`profile_info=${pr.status}`];
    const esc = username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!userId) {
      // 대안 1: 프로필 페이지 HTML 안의 사용자 ID
      const html = document.documentElement.innerHTML;
      const pats = [
        new RegExp(`"username":"${esc}"[^{}]{0,600}?"(?:id|pk)":"(\\d+)"`, 'i'),
        new RegExp(`"(?:id|pk)":"(\\d+)"[^{}]{0,600}?"username":"${esc}"`, 'i'),
        /"profile_id":"(\d+)"/, /"target_id":"(\d+)"/, /profilePage_(\d+)/, /"page_id":"profilePage_(\d+)"/,
      ];
      for (const re of pats) { const m = html.match(re); if (m) { userId = m[1]; break; } }
      out.diag.push(`html=${userId ? 'ok' : 'none'}`);
    }
    if (!userId) {
      // 대안 2: 검색 API 에서 정확히 같은 사용자 이름 찾기
      try {
        const sr = await fetch(`/web/search/topsearch/?context=blended&query=${encodeURIComponent(username)}`, { headers: H, credentials: 'include' });
        out.diag.push(`topsearch=${sr.status}`);
        if ([401, 403, 429].includes(sr.status)) { await fail(sr, 'search'); return out; }
        if (sr.ok) {
          const sj = await sr.json();
          const hit = (sj.users || []).map((x) => x.user || x).find((u) => String(u.username || '').toLowerCase() === username.toLowerCase());
          if (hit) userId = String(hit.pk || hit.pk_id || hit.id || '');
        }
      } catch (_) { out.diag.push('topsearch=err'); }
    }
    if (!userId) { out.status = pr.status === 404 ? 404 : out.status; out.error = `사용자 ID를 찾지 못함 (${out.diag.join(', ')})`; return out; }
    out.userId = userId;

    // ── ① GraphQL clips 커넥션 ──
    out.step = 'graphql';
    out.tried.push('graphql');
    // 페이지가 보낸 최신 doc_id 가 있으면 그걸 사용
    let docId = CLIPS_DOC_ID;
    for (const c of (window.__SOCIAL_CAPTURES__ || [])) {
      if (c.reqBody && /clips__user__connection|PolarisProfileReelsTab/i.test(c.reqBody + c.body.slice(0, 300))) {
        const m = String(c.reqBody).match(/doc_id=(\d+)/);
        if (m) { docId = m[1]; break; }
      }
    }
    let after = null;
    for (let page = 0; page < 10 && out.reels.length < amount; page++) {
      const variables = { data: { include_feed_video: true, page_size: 12, target_user_id: String(userId) } };
      if (after) Object.assign(variables, { after, first: 12, before: null, last: null });
      const body = new URLSearchParams({ doc_id: docId, variables: JSON.stringify(variables), server_timestamps: 'true' });
      const r = await fetch('/graphql/query', { method: 'POST', credentials: 'include', headers: { ...H, 'content-type': 'application/x-www-form-urlencoded' }, body });
      if (!r.ok) { await fail(r, 'graphql'); break; }
      let j;
      try { j = await r.json(); } catch (_) { out.error = 'graphql JSON 아님'; break; }
      const conn = j && j.data && j.data.xdt_api__v1__clips__user__connection_v2;
      if (!conn) { out.error = `graphql 응답 형식 변경 ${(j && j.errors && j.errors[0] && j.errors[0].message) || ''}`; out.message = (j && j.message) || ''; break; }
      for (const e of conn.edges || []) {
        const m = e && e.node && (e.node.media || e.node);
        if (m && m.code) out.reels.push(mapMedia(m));
        if (out.reels.length >= amount) break;
      }
      const pi = conn.page_info || {};
      if (!pi.has_next_page || !pi.end_cursor) break;
      after = pi.end_cursor;
      await wait(2000 + Math.random() * 1500); // 차단 방지: 페이지 간 2~3.5초
    }
    if (out.reels.length) { out.ok = true; out.method = 'graphql'; return out; }
    if ([401, 403, 429].includes(out.status)) return out; // 차단 신호면 다른 경로 시도하지 않음

    // ── ② REST clips ──
    out.step = 'clips';
    out.tried.push('rest');
    out.status = undefined;
    let maxId = '';
    await wait(1500 + Math.random() * 1000);
    for (let page = 0; page < 10 && out.reels.length < amount; page++) {
      const body = new URLSearchParams({ target_user_id: userId, page_size: '12', include_feed_video: 'true' });
      if (maxId) body.set('max_id', maxId);
      const r = await fetch('/api/v1/clips/user/', { method: 'POST', credentials: 'include', headers: { ...H, 'content-type': 'application/x-www-form-urlencoded' }, body });
      if (!r.ok) { await fail(r, 'clips'); break; }
      const j = await r.json();
      if (j && j.status === 'fail') { out.status = 400; out.message = j.message || ''; out.error = `clips fail ${j.message || ''}`; break; }
      for (const it of j.items || []) {
        const m = it.media || it;
        if (m && m.code) out.reels.push(mapMedia(m));
        if (out.reels.length >= amount) break;
      }
      const pi = j.paging_info || {};
      if (!pi.more_available || !pi.max_id) break;
      maxId = pi.max_id;
      await wait(2000 + Math.random() * 1500);
    }
    if (out.reels.length) { out.ok = true; out.method = 'rest'; }
  } catch (e) {
    out.error = String(e && e.message || e);
  }
  return out;
}

// 2순위: 페이지가 스스로 받은 GraphQL/API 응답에서 미디어 객체를 찾는다
function igExtractFromCaptures() {
  const caps = window.__SOCIAL_CAPTURES__ || [];
  const found = new Map();
  const visit = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > 25) return;
    if (Array.isArray(o)) { for (const v of o) visit(v, depth + 1); return; }
    if (typeof o.code === 'string' && ('like_count' in o || 'play_count' in o || 'ig_play_count' in o)) {
      if (!found.has(o.code)) {
        const cands = o.image_versions2 && o.image_versions2.candidates;
        found.set(o.code, {
          media_pk: String(o.pk || o.id || ''),
          code: o.code,
          caption_text: (o.caption && o.caption.text) || '',
          taken_at: o.taken_at ? new Date(o.taken_at * 1000).toISOString() : '',
          like_count: o.like_count || 0,
          comment_count: o.comment_count || 0,
          view_count: o.play_count || o.ig_play_count || o.view_count || o.video_view_count || 0,
          thumbnail_url: (cands && cands[0] && cands[0].url) || '',
        });
      }
    }
    for (const k in o) visit(o[k], depth + 1);
  };
  for (const c of caps) {
    // GraphQL 응답은 여러 JSON 이 줄바꿈으로 이어질 수 있다
    for (const part of String(c.body).split(/\n(?=\{)/)) {
      try { visit(JSON.parse(part), 0); } catch (_) {}
    }
  }
  return [...found.values()];
}

// 3순위: 기존 instagram_scraper.py 와 같은 DOM 파싱 + 릴스 페이지 메타 태그
async function igFetchViaDom(username, amount) {
  const parseNum = (text) => {
    const t = String(text || '').trim().replace(/[,\s]/g, '');
    const m = t.match(/^([\d.]+)([만억천KkMm]?)$/);
    if (!m) { const d = t.replace(/\D/g, ''); return d ? parseInt(d, 10) : 0; }
    let n = parseFloat(m[1]);
    const u = m[2];
    if (u === '만') n *= 1e4; else if (u === '억') n *= 1e8; else if (u === '천' || /k/i.test(u)) n *= 1e3; else if (/m/i.test(u)) n *= 1e6;
    return Math.round(n);
  };
  const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
  const seen = new Map();
  let stall = 0;
  while (seen.size < amount && stall < 5) {
    const before = seen.size;
    for (const a of document.querySelectorAll("a[href*='/reel/']")) {
      const m = (a.getAttribute('href') || '').match(/\/reel\/([A-Za-z0-9_-]+)/);
      if (!m || seen.has(m[1])) continue;
      const spans = [...a.querySelectorAll('span')].map((s) => (s.textContent || '').trim()).filter((t) => /^[\d.,]+[만억천KkMm]?$/.test(t));
      const img = a.querySelector('img');
      seen.set(m[1], { code: m[1], view_count: spans.length ? parseNum(spans[0]) : 0, thumbnail_url: img ? (img.currentSrc || img.src || '') : '' });
      if (seen.size >= amount) break;
    }
    stall = seen.size === before ? stall + 1 : 0;
    if (seen.size < amount) { window.scrollTo(0, document.body.scrollHeight); await sleepMs(1500 + Math.random() * 500); }
  }

  const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
  const reels = [];
  for (const r of seen.values()) {
    let caption = '', takenAt = '', likes = 0, comments = 0;
    try {
      const html = await (await fetch(`/reel/${r.code}/`, { credentials: 'include' })).text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      caption = (doc.querySelector('meta[property="og:title"]') || {}).content || '';
      const desc = (doc.querySelector('meta[name="description"]') || doc.querySelector('meta[property="og:description"]') || {}).content || '';
      // 영어: "8,565 likes, 189 comments - user - December 10, 2024: ..."
      // 한국어: "좋아요 8,565개, 댓글 189개 - user - 2024년 12월 10일: ..."
      const lk = desc.match(/([\d.,]+[KkMm만천]?)\s*likes?/i) || desc.match(/좋아요\s*([\d.,]+[만천]?)\s*개/);
      const cm = desc.match(/([\d.,]+[KkMm만천]?)\s*comments?/i) || desc.match(/댓글\s*([\d.,]+[만천]?)\s*개/);
      if (lk) likes = parseNum(lk[1]);
      if (cm) comments = parseNum(cm[1]);
      const de = desc.match(/(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(\d{4})/i);
      const dk = desc.match(/(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/);
      if (de) takenAt = `${de[3]}-${String(MONTHS[de[1].toLowerCase()]).padStart(2, '0')}-${de[2].padStart(2, '0')}T00:00:00Z`;
      else if (dk) takenAt = `${dk[1]}-${dk[2].padStart(2, '0')}-${dk[3].padStart(2, '0')}T00:00:00Z`;
    } catch (_) {}
    reels.push({ media_pk: '', code: r.code, caption_text: caption, taken_at: takenAt, like_count: likes, comment_count: comments, view_count: r.view_count, thumbnail_url: r.thumbnail_url });
    await sleepMs(1500 + Math.random() * 1500); // 차단 방지: 릴스 메타 조회 간 1.5~3초
  }
  return reels;
}

async function crawlInstagramUser(w, username, amount, progress) {
  progress({ stage: 'open', target: username, message: `@${username} 릴스 페이지 여는 중` });
  await navigate(w, `https://www.instagram.com/${encodeURIComponent(username)}/reels/`);
  await sleep(rand(2500, 4000));

  let st = await run(w.tabId, igPageState).catch(() => null);
  if (st && (st.loginWall || st.challenge)) {
    await surfaceWindow(w);
    progress({ stage: 'login', target: username, message: 'Instagram 로그인이 필요해서 탭을 앞으로 띄웠습니다. 로그인해 주세요. (최대 2분 대기)' });
    const start = Date.now();
    while (Date.now() - start < 120000) {
      await sleep(3000);
      st = await run(w.tabId, igPageState).catch(() => null);
      if (st && !st.loginWall && !st.challenge) break;
    }
    if (st && st.challenge) throw new Guard.BlockedError('instagram', 'Instagram 보안 확인(challenge) 페이지');
    if (!st || st.loginWall) throw new Guard.BlockedError('instagram', 'Instagram 로그인이 필요합니다. 크롬에서 instagram.com 에 로그인한 뒤 다시 시도하세요.', { strike: false });
    await navigate(w, `https://www.instagram.com/${encodeURIComponent(username)}/reels/`);
    await sleep(rand(2500, 4000));
  }
  if (st && st.notFound) {
    // /reels/ 탭만 없는 경우가 있어 프로필 첫 화면으로 한 번 더 확인
    await navigate(w, `https://www.instagram.com/${encodeURIComponent(username)}/`);
    await sleep(rand(2000, 3000));
    st = await run(w.tabId, igPageState).catch(() => null);
    if (st && st.notFound) throw new Error(`계정을 찾을 수 없습니다 (입력값: "${username}"). Instagram 사용자 이름(주소의 instagram.com/ 뒤 부분)이 맞는지 확인하세요.`);
  }

  // 1순위: 페이지가 스스로 받은 데이터 (첫 화면 + 스크롤로 추가 로딩)
  progress({ stage: 'page', target: username, message: `@${username} 릴스 탭에서 수집 중` });
  const byCode = new Map();
  const order = [];
  const gridCodes = new Map();
  let stall = 0, info = null, prevGrid = 0;
  for (let i = 0; i < 15; i++) {
    info = await run(w.tabId, igCollectFromPage).catch(() => null);
    if (!info) break;
    const before = byCode.size;
    for (const r of info.reels) { if (!byCode.has(r.code)) order.push(r.code); byCode.set(r.code, { ...(byCode.get(r.code) || {}), ...r }); }
    for (const g of info.grid) gridCodes.set(g.code, g);
    // 그리드에 보이는 순서(최신순)를 우선
    const ready = [...gridCodes.keys()].filter((c) => byCode.has(c)).length;
    if (ready >= amount || (byCode.size >= amount && !gridCodes.size)) break;
    stall = byCode.size === before && gridCodes.size <= prevGrid ? stall + 1 : 0;
    prevGrid = gridCodes.size;
    if (stall >= 3) break;
    await run(w.tabId, scrollDown, [2400]).catch(() => {});
    await sleep(rand(1800, 2800));
  }
  if (byCode.size) {
    const codes = [...gridCodes.keys()].filter((c) => byCode.has(c));
    for (const c of order) if (!codes.includes(c)) codes.push(c);
    const reels = codes.slice(0, amount).map((c) => {
      const r = byCode.get(c);
      const g = gridCodes.get(c);
      if (g && !r.view_count) r.view_count = g.view_count;
      return r;
    });
    return { reels, method: 'page' };
  }

  // 2순위: 내부 API 직접 호출 (페이지 데이터가 비었을 때만)
  progress({ stage: 'api', target: username, message: `@${username} 페이지 데이터가 없어 내부 API로 시도 중` });
  const api = await run(w.tabId, igFetchViaApi, [username, amount]).catch((e) => ({ ok: false, error: String(e) }));
  if (api && api.ok) return { reels: api.reels, method: api.method || 'api' };
  const igMsg = String((api && api.message) || '');
  // 401 = 로그인·세션 문제인 경우가 대부분 → 쿨다운 없이 로그인 안내 후 화면 파싱으로 넘어간다
  const apiErr = (api && api.error) || '?';
  const needLogin = api && (api.status === 401 || /login_required|require_login/i.test(igMsg));
  // 진짜 차단 신호(429·403·checkpoint)만 쿨다운
  if (api && (api.status === 429 || api.status === 403 || /checkpoint|challenge|feedback_required|spam/i.test(igMsg))) {
    throw new Guard.BlockedError('instagram', `Instagram API ${api.status || ''} ${igMsg}`.trim());
  }

  // 그리드에서 릴스 링크만이라도 찾았으면 메타 정보로 보완 (아래 DOM 단계)
  if (needLogin && !gridCodes.size) {
    await surfaceWindow(w);
    throw new Guard.BlockedError('instagram', `Instagram이 요청을 거부했습니다(401). 이 크롬에서 instagram.com 에 로그인되어 있는지 확인하고, 로그아웃 상태라면 로그인한 뒤 다시 시도하세요.${igMsg ? ` (${igMsg})` : ''}`, { strike: false });
  }
  // 3순위: DOM
  // 최후 수단: 화면 파싱은 무한 스크롤이 필요해서 백그라운드 탭에선 멈출 수 있으므로 이때만 탭을 앞으로 띄운다
  progress({ stage: 'dom', target: username, message: `@${username} 화면 파싱으로 수집합니다` });
  await surfaceWindow(w);
  const dom = (await run(w.tabId, igFetchViaDom, [username, amount])) || [];
  if (!dom.length) {
    const st2 = await run(w.tabId, igPageState).catch(() => null);
    throw new Error(`릴스를 가져오지 못했습니다. 진단: 페이지데이터 ${info ? `ssr ${info.ssr}·응답 ${info.captures}개` : '없음'} · API ${apiErr} · 페이지 "${(st2 && st2.title) || '?'}" · 릴스 링크 ${(st2 && st2.links) || 0}개${st2 && st2.loginWall ? ' · 로그인 필요' : ''}${needLogin ? ' · 401(로그인 확인 필요)' : ''}`);
  }
  return { reels: dom, method: 'dom' };
}

async function crawlInstagram(payload, progress) {
  const usernames = (payload.usernames || []).map((u) => String(u).replace(/^@/, '').trim()).filter(Boolean);
  const amount = Math.max(1, Math.min(50, payload.amount || 10));
  if (!usernames.length) throw new Error('계정이 없습니다.');
  let w = null;
  const fail = (u, msg) => ({ username: u, reelCount: 0, avgViews: 0, avgLikes: 0, avgComments: 0, scrapedAt: new Date().toISOString(), reels: [], error: msg });
  try {
    return await Guard.runTargets({
      platform: 'instagram',
      jobName: 'Instagram',
      targets: usernames,
      force: !!payload.force,
      progress,
      keyOf: (u) => `${u.toLowerCase()}:${amount}`,
      failResult: fail,
      worker: async (u) => {
        if (!w) { w = await openWorkWindow('about:blank', { window: true }); }
        const { reels, method } = await crawlInstagramUser(w, u, amount, progress);
        const list = reels.map((r) => ({ username: u, url: `https://www.instagram.com/reel/${r.code}/`, ...r }));
        const n = list.length;
        const avg = (k) => (n ? Math.round(list.reduce((s2, r) => s2 + (r[k] || 0), 0) / n) : 0);
        return { username: u, reelCount: n, avgViews: avg('view_count'), avgLikes: avg('like_count'), avgComments: avg('comment_count'), scrapedAt: new Date().toISOString(), reels: list, method };
      },
    });
  } finally {
    if (w && !payload.keepWindow) await closeWork(w);
  }
}

// ══════════════════════════════════════════════════════════════════════════
// TikTok
// ══════════════════════════════════════════════════════════════════════════

function tkPageState() {
  const body = (document.body && document.body.innerText) || '';
  const captcha =
    !!document.querySelector('#captcha-verify-container, .captcha_verify_container, [id*="captcha"]') ||
    /Verify to continue|퍼즐을 맞춰|슬라이더를 드래그/i.test(body.slice(0, 3000));
  const notFound = /Couldn't find this account|계정을 찾을 수 없습니다/i.test(body.slice(0, 3000));
  return { captcha, notFound, items: document.querySelectorAll('div[data-e2e="user-post-item"]').length };
}

// 페이지(TikTok 자체 JS, 서명 포함)가 받은 /api/post/item_list 응답에서 영상 추출
function tkExtractFromCaptures() {
  const caps = window.__SOCIAL_CAPTURES__ || [];
  const out = [];
  const seen = new Set();
  let hasMore = true;
  for (const c of caps) {
    if (!/\/item_list/i.test(c.url)) continue;
    let j;
    try { j = JSON.parse(c.body); } catch (_) { continue; }
    if (typeof j.hasMore === 'boolean') hasMore = j.hasMore;
    for (const it of j.itemList || []) {
      if (!it || !it.id || seen.has(it.id)) continue;
      seen.add(it.id);
      const s = it.stats || {};
      const s2 = it.statsV2 || {};
      const num = (a, b) => Number(a != null ? a : b != null ? b : 0) || 0;
      const author = (it.author && it.author.uniqueId) || '';
      const isPhoto = !!(it.imagePost);
      out.push({
        id: String(it.id),
        url: `https://www.tiktok.com/@${author}/${isPhoto ? 'photo' : 'video'}/${it.id}`,
        title: it.desc || '',
        viewCount: num(s.playCount, s2.playCount),
        likeCount: num(s.diggCount, s2.diggCount),
        commentCount: num(s.commentCount, s2.commentCount),
        duration: (it.video && it.video.duration) || 0,
        uploadDate: it.createTime ? new Date(it.createTime * 1000).toISOString().slice(0, 10).replace(/-/g, '') : '',
        thumbnail: (it.video && (it.video.cover || it.video.originCover)) || '',
        pinned: !!it.isPinnedItem,
      });
    }
  }
  return { items: out, hasMore };
}

// 1순위: 페이지 안에서 영상 목록 API 를 직접 호출 (스크롤 불필요 → 백그라운드 탭에서 동작)
// TikTok 웹 SDK 가 페이지의 fetch 를 감싸 서명(X-Bogus 등)을 붙이므로 같은 출처 fetch 로 호출한다.
async function tkFetchViaPage(username, amount) {
  const out = { ok: false, items: [], error: '' };
  const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
  const secUidFrom = (html) => {
    const m = html.match(/<script[^>]+id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) return '';
    try {
      const j = JSON.parse(m[1]);
      const ud = j.__DEFAULT_SCOPE__ && j.__DEFAULT_SCOPE__['webapp.user-detail'];
      const info = (ud && ud.userInfo) || {};
      // 프로필 통계 (팔로워·좋아요·영상 수)도 같이 보관
      if (info.stats || info.statsV2) {
        const st = info.statsV2 || info.stats;
        out.profile = { followerCount: Number(st.followerCount) || 0, heartCount: Number(st.heartCount || st.heart) || 0, videoCount: Number(st.videoCount) || 0 };
      }
      return (info.user && info.user.secUid) || '';
    } catch (_) { return ''; }
  };
  try {
    let secUid = secUidFrom(document.documentElement.outerHTML);
    if (!secUid) secUid = secUidFrom(await (await fetch(`/@${encodeURIComponent(username)}`, { credentials: 'include' })).text());
    if (!secUid) { out.error = 'secUid 없음'; return out; }

    // 페이지가 이미 보낸 요청이 있으면 그 파라미터를 재사용 (서명값만 빼고)
    const caps = window.__SOCIAL_CAPTURES__ || [];
    const first = caps.find((c) => /\/api\/(post|creator)\/item_list/.test(c.url));
    let base;
    if (first) {
      base = new URL(first.url, location.href);
      ['X-Bogus', 'X-Gnarly', '_signature'].forEach((k) => base.searchParams.delete(k));
    } else {
      base = new URL('/api/post/item_list/', location.origin);
      const p = { aid: '1988', app_name: 'tiktok_web', device_platform: 'web_pc', channel: 'tiktok_web', coverFormat: '2', post_item_list_request_type: '0' };
      for (const k in p) base.searchParams.set(k, p[k]);
    }
    base.searchParams.set('secUid', secUid);
    base.searchParams.set('count', '35');

    let cursor = '0';
    const seen = new Set();
    for (let page = 0; page < 10 && out.items.length < amount + 5; page++) {
      base.searchParams.set('cursor', cursor);
      const r = await fetch(base.toString(), { credentials: 'include' });
      if (r.status === 429 || r.status === 403) { out.blocked = `HTTP ${r.status}`; break; }
      const text = await r.text();
      if (!text) { out.error = '빈 응답'; break; }
      let j;
      try { j = JSON.parse(text); } catch (_) { out.error = 'JSON 아님'; break; }
      if (j && j.statusCode && j.statusCode !== 0 && !(j.itemList && j.itemList.length)) {
        // 10201(로그인 필요)·10000(보안 확인) 등 비정상 상태 코드
        if ([10000, 10101, 10201, 10222].includes(Number(j.statusCode))) out.blocked = `statusCode ${j.statusCode}`;
        else out.error = `statusCode ${j.statusCode}`;
        break;
      }
      for (const it of j.itemList || []) {
        if (!it || !it.id || seen.has(it.id)) continue;
        seen.add(it.id);
        const s = it.stats || {};
        const s2 = it.statsV2 || {};
        const num = (a, b) => Number(a != null ? a : b != null ? b : 0) || 0;
        const author = (it.author && it.author.uniqueId) || username;
        out.items.push({
          id: String(it.id),
          url: `https://www.tiktok.com/@${author}/${it.imagePost ? 'photo' : 'video'}/${it.id}`,
          title: it.desc || '',
          viewCount: num(s.playCount, s2.playCount),
          likeCount: num(s.diggCount, s2.diggCount),
          commentCount: num(s.commentCount, s2.commentCount),
          duration: (it.video && it.video.duration) || 0,
          uploadDate: it.createTime ? new Date(it.createTime * 1000).toISOString().slice(0, 10).replace(/-/g, '') : '',
          thumbnail: (it.video && (it.video.cover || it.video.originCover)) || '',
          pinned: !!it.isPinnedItem,
        });
      }
      if (!j.hasMore || !j.cursor || String(j.cursor) === cursor) break;
      cursor = String(j.cursor);
      await sleepMs(1800 + Math.random() * 1500); // 차단 방지: 페이지 간 1.8~3.3초
    }
    out.ok = out.items.length > 0;
  } catch (e) {
    out.error = String(e && e.message || e);
  }
  return out;
}

// DOM 폴백 (tiktok_scraper.py 의 _fetch_via_browser 와 동일: 조회수만)
function tkExtractFromDom() {
  const parseNum = (t) => {
    t = String(t || '').trim().replace(/,/g, '');
    const m = t.match(/^([\d.]+)([KMB]?)$/i);
    if (!m) return parseInt(t.replace(/\D/g, ''), 10) || 0;
    const mult = { K: 1e3, M: 1e6, B: 1e9 }[m[2].toUpperCase()] || 1;
    return Math.round(parseFloat(m[1]) * mult);
  };
  const out = [];
  for (const el of document.querySelectorAll('div[data-e2e="user-post-item"]')) {
    const a = el.querySelector('a[href*="/video/"], a[href*="/photo/"]');
    if (!a) continue;
    const badge = el.querySelector('div[data-e2e="video-card-badge"]');
    const pinned = !!(badge && /고정됨|pinned/i.test(badge.textContent || ''));
    const m = a.href.match(/\/(video|photo)\/(\d+)/);
    const sv = el.querySelector('strong[data-e2e="video-views"]');
    let thumb = '';
    for (const img of el.querySelectorAll('img')) {
      const src = img.currentSrc || img.src || '';
      if (src && src.includes('tiktok') && !src.includes('base64')) { thumb = src; break; }
    }
    out.push({ id: m ? m[2] : a.href, url: a.href, title: '', viewCount: parseNum(sv ? sv.textContent : '0'), likeCount: 0, commentCount: 0, duration: 0, uploadDate: '', thumbnail: thumb, pinned });
  }
  return out;
}

async function crawlTikTokUser(w, username, amount, progress) {
  progress({ stage: 'open', target: username, message: `@${username} 프로필 여는 중` });
  await navigate(w, `https://www.tiktok.com/@${encodeURIComponent(username)}`);
  await sleep(rand(2500, 3500));

  // 보안 퍼즐: 사람이 풀어야 하므로 이때만 탭을 앞으로 띄운다
  let st = await run(w.tabId, tkPageState).catch(() => null);
  if (st && st.notFound) throw new Error('계정을 찾을 수 없습니다.');
  if (st && st.captcha) {
    await surfaceWindow(w);
    progress({ stage: 'captcha', target: username, message: 'TikTok 보안 퍼즐이 떠서 탭을 앞으로 띄웠습니다. 직접 풀어 주세요. (최대 2분 대기)' });
    const start = Date.now();
    while (Date.now() - start < 120000) {
      await sleep(3000);
      st = await run(w.tabId, tkPageState).catch(() => null);
      if (st && !st.captcha) break;
    }
    if (!st || st.captcha) throw new Guard.BlockedError('tiktok', 'TikTok 보안 퍼즐 미해결');
  }

  // 1순위: 페이지 안에서 영상 목록 API 직접 호출 (백그라운드에서 동작)
  progress({ stage: 'api', target: username, message: `@${username} 영상 목록 가져오는 중` });
  const api = await run(w.tabId, tkFetchViaPage, [username, amount]).catch((e) => ({ ok: false, error: String(e) }));
  if (api && api.blocked && !(api.items && api.items.length)) throw new Guard.BlockedError('tiktok', `TikTok ${api.blocked}`);
  if (api && api.ok) {
    const list = api.items.filter((v) => !v.pinned).slice(0, amount).map(({ pinned, ...v }) => v);
    if (list.length) return { videos: list, method: 'page-api', profile: api.profile };
  }

  // 2순위: 페이지가 처음 로딩 때 받은 목록 응답
  const cap = (await run(w.tabId, tkExtractFromCaptures).catch(() => null)) || { items: [] };
  let collected = cap.items.filter((v) => !v.pinned);
  if (collected.length) {
    progress({ stage: 'captures', target: username, message: `@${username} 첫 화면 데이터로 ${collected.length}개 수집 (직접 호출 실패: ${(api && api.error) || '?'})` });
    return { videos: collected.slice(0, amount).map(({ pinned, ...v }) => v), method: 'api-response' };
  }

  // 3순위(최후 수단): 화면 파싱. 스크롤 로딩이 필요해서 이때만 탭을 앞으로 띄운다
  progress({ stage: 'dom', target: username, message: `@${username} 화면 파싱으로 수집합니다 (이 경우만 탭이 앞으로 뜹니다)` });
  await surfaceWindow(w);
  let last = -1;
  for (let round = 0; round < Math.max(6, Math.ceil(amount / 8) + 3); round++) {
    collected = ((await run(w.tabId, tkExtractFromDom).catch(() => [])) || []).filter((v) => !v.pinned);
    if (collected.length >= amount || collected.length === last) break;
    last = collected.length;
    await run(w.tabId, scrollDown, [1800]).catch(() => {});
    await sleep(rand(1500, 2200));
  }
  return { videos: collected.slice(0, amount).map(({ pinned, ...v }) => v), method: 'dom' };
}

async function crawlTikTok(payload, progress) {
  const usernames = (payload.usernames || []).map((u) => String(u).replace(/^@/, '').trim()).filter(Boolean);
  const amount = Math.max(1, Math.min(100, payload.amount || 20));
  if (!usernames.length) throw new Error('계정이 없습니다.');
  let w = null;
  const fail = (u, msg) => ({ username: u, videoCount: 0, videos: [], avgViews: 0, status: 'error', error: msg, scrapedAt: new Date().toISOString() });
  try {
    return await Guard.runTargets({
      platform: 'tiktok',
      jobName: 'TikTok',
      targets: usernames,
      force: !!payload.force,
      progress,
      keyOf: (u) => `${u.toLowerCase()}:${amount}`,
      failResult: fail,
      worker: async (u) => {
        if (!w) {
          w = await openWorkWindow('about:blank');
          await navigate(w, 'https://www.tiktok.com/'); // 메인에서 쿠키(msToken 등) 확보
          await sleep(rand(2000, 3000));
        }
        const { videos, method, profile } = await crawlTikTokUser(w, u, amount, progress);
        const avgViews = videos.length ? Math.round(videos.reduce((a, v) => a + v.viewCount, 0) / videos.length) : 0;
        return { username: u, videoCount: videos.length, videos, avgViews, status: videos.length ? 'completed' : 'empty', scrapedAt: new Date().toISOString(), method, ...(profile ? { followerCount: profile.followerCount, totalLikes: profile.heartCount, totalVideos: profile.videoCount } : {}) };
      },
    });
  } finally {
    if (w && !payload.keepWindow) await closeWork(w);
  }
}

self.SOCIAL_HANDLERS = { crawlInstagram, crawlTikTok };
