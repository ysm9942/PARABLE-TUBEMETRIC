// TubeMetric 수집기 — background service worker (softc.one 라이브 지표 · Instagram · TikTok)
//
// 대시보드(bridge.js)에서 port 로 { action: 'crawlStreams', payload } 를 받으면
// 사용자의 실제 크롬에서 softc.one 탭을 열고, 기존 softc_server.py(undetected_chromedriver)와
// 같은 방식으로 DOM 을 파싱·페이지 이동해 방송 기록을 수집한다.
// 실제 크롬이므로 자동화 플래그가 없고, Vercel 보안 검문소는 평소 브라우징처럼 통과된다.

const BASE = 'https://viewership.softc.one';
const PLAT_PATH = { chzzk: 'naverchzzk', soop: 'afreeca' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);

function kstRangeToUtc(startDate, endDate) {
  // softc_server.py 와 동일: 시작일 00:00 KST, 종료일 23:59:59.999 KST → UTC ISO
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const s = new Date(Date.UTC(sy, sm - 1, sd, 0, 0, 0, 0) - 9 * 3600 * 1000);
  const e = new Date(Date.UTC(ey, em - 1, ed, 23, 59, 59, 999) - 9 * 3600 * 1000);
  return [s.toISOString(), e.toISOString()];
}

function streamsUrl(platform, creatorId, startDate, endDate) {
  const plat = PLAT_PATH[platform] || platform;
  const [s, e] = kstRangeToUtc(startDate, endDate);
  return `${BASE}/channel/${plat}/${encodeURIComponent(creatorId)}/streams?startDateTime=${encodeURIComponent(s)}&endDateTime=${encodeURIComponent(e)}`;
}

// 크롬 버전 호환: world 'MAIN' 은 크롬 95+ 에서 지원. 실패하면 기본(isolated) world 로 다시 실행한다.
// (DOM 파싱·클릭은 isolated 에서도 동일하게 동작하고, API 응답 기록 읽기만 MAIN 이 필요)
let mainWorldSupported = true;
async function run(tabId, func, args = []) {
  if (mainWorldSupported) {
    try {
      const [res] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func, args });
      return res ? res.result : undefined;
    } catch (e) {
      const msg = String(e && e.message || e);
      if (!/world|Unexpected property|Invalid/i.test(msg)) throw e;
      mainWorldSupported = false;
    }
  }
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return res ? res.result : undefined;
}

// ── 탭 안에서 실행되는 함수들 (self-contained 이어야 함) ─────────────────────

function pageProbe() {
  const STREAM_SEL = "a[href*='/streams/'] > button.min-h-11.py-2.hidden.lg\\:flex.gap-4.text-xs.items-center.font-medium.leading-none.rounded-lg.px-6.transition-all";
  const body = (document.body && document.body.innerText) || '';
  const challenge =
    /Vercel Security Checkpoint/i.test(document.title) ||
    /보안 검문소|브라우저를 확인|Checking your browser|verifying your browser/i.test(body.slice(0, 2000));
  // 진입 안내 팝업 '닫기'
  let popupClosed = false;
  for (const b of document.querySelectorAll('button')) {
    if ((b.textContent || '').trim() === '닫기') { try { b.click(); popupClosed = true; } catch (_) {} break; }
  }
  const head = (document.title + ' ' + body.slice(0, 1500));
  const rateLimited = /Too Many Requests|\b429\b|rate limit|요청이 너무 많/i.test(head);
  const forbidden = /403 Forbidden|Access Denied|접근이 거부/i.test(head);
  return {
    challenge,
    rateLimited,
    forbidden,
    rows: document.querySelectorAll(STREAM_SEL).length,
    readyState: document.readyState,
    popupClosed,
    title: document.title,
    path: location.pathname,
  };
}

function parseCurrentPage(creatorId, platform, startDate, categories) {
  const STREAM_SEL = "a[href*='/streams/'] > button.min-h-11.py-2.hidden.lg\\:flex.gap-4.text-xs.items-center.font-medium.leading-none.rounded-lg.px-6.transition-all";
  const BLACKLIST_CATS = ['연령제한', '미설정', '주', 'lb'];
  const EXACT_BLOCK_CATS = ['노'];

  // BeautifulSoup get_text(strip=True) 와 동일: 텍스트 노드별 strip 후 공백 없이 이어붙임
  const T = (el) => {
    if (!el) return '';
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let out = '';
    let n;
    while ((n = w.nextNode())) { const s = n.nodeValue.trim(); if (s) out += s; }
    return out;
  };
  const normNum = (s) => {
    if (!s) return '';
    s = String(s).trim();
    const m = s.match(/^([+\-]?\d{1,3}(?:,\d{3})*|\d+)\s*([kK]?)$/);
    if (!m) return s;
    let n = parseInt(m[1].replace(/,/g, ''), 10);
    if (m[2]) n *= 1000;
    return String(n);
  };
  const extractCatTitle = (raw, forced) => {
    if (!raw) return ['', ''];
    let text = String(raw);
    const found = [];
    for (const c of forced || []) if (c && !found.includes(c)) found.push(c);
    for (const c of [...(forced || [])].sort((a, b) => b.length - a.length)) text = text.split(String(c)).join(' ');
    const filtered = found.filter((c) => !EXACT_BLOCK_CATS.includes(c.trim()) && !BLACKLIST_CATS.some((b) => c.includes(b)));
    let remain = text;
    for (const c of [...filtered].sort((a, b) => b.length - a.length)) remain = remain.split(c).join(' ');
    remain = remain.replace(/[\s|\[\]()·,:/\\\-]+/g, ' ').trim().replace(/^[ _\-·,|]+|[ _\-·,|]+$/g, '').trim();
    return [filtered.join(', '), remain];
  };

  const [sy, sm] = startDate.split('-').map(Number);
  const btns = [...document.querySelectorAll(STREAM_SEL)];
  const rows = [];
  for (const b of btns) {
    try {
      let cols = [...b.querySelectorAll(':scope > div')];
      if (cols.length < 5) cols = [...b.querySelectorAll('div')];
      const col0 = cols[0];
      let catText = '', titleText = '';
      const forced = [];
      if (col0) {
        const badge = col0.querySelector('div.flex.items-center.gap-1.whitespace-nowrap.overflow-hidden');
        if (badge) { const fc = T(badge); if (fc) forced.push(fc); }
        const smalls = col0.querySelectorAll('div');
        catText = smalls.length >= 1 ? T(smalls[0]) : '';
        titleText = smalls.length >= 2 ? T(smalls[1]) : '';
      }
      const combined = [catText, titleText].filter(Boolean).join(' ').trim() || T(b);
      const [cat, title] = extractCatTitle(combined, forced);

      // 날짜 (MM.DD). 기간이 해를 넘기면 시작월보다 작은 달은 다음 해로 본다.
      let period = '';
      if (cols.length > 1) {
        const lines = [...cols[1].querySelectorAll('div')].map((d) => T(d));
        period = lines.length ? lines.join(' ') : T(cols[1]);
      }
      const dm = period.match(/(\d{1,2})\.(\d{2})/);
      let dateStr = '';
      if (dm) {
        const mo = parseInt(dm[1], 10);
        const yr = mo < sm ? sy + 1 : sy;
        dateStr = `${yr}-${String(mo).padStart(2, '0')}-${String(parseInt(dm[2], 10)).padStart(2, '0')}`;
      }

      // 방송시간 (h → min)
      let durMin = 0;
      if (cols.length > 2) {
        const sp = cols[2].querySelector('span.font-mono');
        const num = sp ? T(sp) : T(cols[2]);
        const m = (num || '').match(/(\d+(?:\.\d+)?)/);
        durMin = m ? Math.floor(parseFloat(m[1]) * 60) : 0;
      }
      const colNum = (i) => {
        if (cols.length <= i) return 0;
        const sp = cols[i].querySelector('span.font-mono');
        const raw = sp ? T(sp) : T(cols[i]);
        const v = raw.replace(/[^\d]/g, '');
        return v ? parseInt(v, 10) : 0;
      };
      const colStr = (i) => {
        if (cols.length <= i) return '';
        const sp = cols[i].querySelector('span.font-mono');
        return normNum(sp ? T(sp) : T(cols[i]).replace(/\n/g, ' ').trim());
      };

      rows.push({
        creator: creatorId,
        platform: platform.toUpperCase(),
        title,
        category: cat,
        peak_viewers: colNum(3),
        avg_viewers: colNum(4),
        date: dateStr,
        duration_min: durMin,
        total_chat: colStr(5),
        follower_change: colStr(6),
        url: (b.parentElement && b.parentElement.href) || '',
      });
    } catch (e) {
      rows.push({ creator: creatorId, platform: platform.toUpperCase(), title: '', category: '', peak_viewers: 0, avg_viewers: 0, date: '', duration_min: 0, total_chat: '', follower_change: '', url: '' });
    }
  }
  const filtered = categories && categories.length
    ? rows.filter((r) => r.category && categories.some((c) => r.category.toLowerCase().includes(c.toLowerCase())))
    : rows;
  return { rowCount: btns.length, rows: filtered, firstRow: btns[0] ? T(btns[0]) : '' };
}

async function clickPage(target) {
  const STREAM_SEL = "a[href*='/streams/'] > button.min-h-11.py-2.hidden.lg\\:flex.gap-4.text-xs.items-center.font-medium.leading-none.rounded-lg.px-6.transition-all";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const first = () => { const r = document.querySelector(STREAM_SEL); return r ? r.textContent.trim() : ''; };
  const findBtn = () => [...document.querySelectorAll('button.font-inter.text-xs.w-8.h-8')].find((b) => (b.textContent || '').trim() === target);

  window.scrollTo(0, document.body.scrollHeight);
  let btn = null;
  for (let i = 0; i < 20 && !(btn = findBtn()); i++) await sleep(150);
  if (!btn) return { ok: false, reason: 'no-button' };

  const before = first();
  btn.scrollIntoView({ block: 'center' });
  await sleep(200);
  btn.click();
  for (let i = 0; i < 40; i++) {
    await sleep(200);
    const now = first();
    if (now && now !== before) return { ok: true };
  }
  return { ok: false, reason: 'no-change' };
}

function getCaptures() {
  return (window.__SOFTC_CAPTURES__ || []).slice();
}

// ── 오케스트레이션 ───────────────────────────────────────────────────────────

function waitTabComplete(tabId, timeoutMs = 30000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; chrome.tabs.onUpdated.removeListener(l); resolve(v); } };
    const l = (id, info) => { if (id === tabId && info.status === 'complete') finish(true); };
    chrome.tabs.onUpdated.addListener(l);
    chrome.tabs.get(tabId).then((t) => { if (t.status === 'complete') finish(true); }).catch(() => finish(false));
    setTimeout(() => finish(false), timeoutMs);
  });
}

async function waitForRows(tabId, creatorId, expectedPath, progress) {
  // 검문소 통과 + 데이터 로딩 대기. 검문소가 오래 걸리면 탭을 앞으로 가져와 사용자가 볼 수 있게 한다.
  const start = Date.now();
  let surfaced = false;
  let lastProbe = null;
  while (Date.now() - start < 90000) {
    try {
      lastProbe = await run(tabId, pageProbe);
      // 이전 크리에이터 페이지가 아직 남아 있으면 무시
      if (lastProbe && lastProbe.path !== expectedPath && !lastProbe.challenge) lastProbe = null;
    } catch (_) {
      lastProbe = null; // 검문소 통과 직후 새로고침 중일 수 있음
    }
    if (lastProbe && lastProbe.rows > 0) return { ok: true, probe: lastProbe };
    if (lastProbe && lastProbe.rateLimited) throw new Guard.BlockedError('softc', '요청 과다(429) 응답');
    if (lastProbe && lastProbe.forbidden) throw new Guard.BlockedError('softc', '접근 거부(403) 응답');
    if (lastProbe && lastProbe.challenge) {
      progress({ stage: 'challenge', creatorId, message: 'Vercel 보안 검문소 통과 대기 중...' });
      if (!surfaced && Date.now() - start > 15000) {
        surfaced = true;
        await chrome.tabs.update(tabId, { active: true }).catch(() => {});
        progress({ stage: 'challenge', creatorId, message: '검문소가 오래 걸려 softc.one 탭을 앞으로 띄웠습니다. 필요하면 탭에서 직접 확인을 완료해 주세요.' });
      }
    } else if (lastProbe && lastProbe.readyState === 'complete' && Date.now() - start > 20000) {
      // 검문소도 아니고 행도 없음 → 해당 기간 방송이 없는 것으로 본다
      return { ok: true, empty: true, probe: lastProbe };
    }
    await sleep(800);
  }
  return { ok: false, probe: lastProbe };
}

async function crawlCreator(tabId, c, payload, progress) {
  const { startDate, endDate, categories = [] } = payload;
  const url = streamsUrl(c.platform, c.creatorId, startDate, endDate);
  progress({ stage: 'open', creatorId: c.creatorId, message: `${c.platform.toUpperCase()}:${c.creatorId} 페이지 여는 중` });
  await Guard.throttle('softc');
  await chrome.tabs.update(tabId, { url });
  await waitTabComplete(tabId);

  const expectedPath = new URL(url).pathname;
  const w = await waitForRows(tabId, c.creatorId, expectedPath, progress);
  if (!w.ok) {
    if (w.probe && w.probe.challenge) throw new Guard.BlockedError('softc', '보안 검문소 통과 실패');
    throw new Error('방송 목록이 로딩되지 않았습니다.');
  }
  if (w.empty) return { rows: [], pages: 0, note: '해당 기간 방송 기록이 없거나 목록을 찾지 못했습니다.' };

  await sleep(rand(1500, 2500));
  await run(tabId, pageProbe).catch(() => {}); // 늦게 뜨는 팝업 한 번 더 닫기

  const all = [];
  let page = 1;
  while (true) {
    const r = await run(tabId, parseCurrentPage, [c.creatorId, c.platform, startDate, categories]);
    all.push(...r.rows);
    progress({ stage: 'page', creatorId: c.creatorId, page, rows: all.length, message: `${c.creatorId} ${page}페이지 → 누적 ${all.length}건` });
    await sleep(rand(800, 1600));

    const next = String(page + 1);
    await Guard.throttle('softc');
    let clicked = await run(tabId, clickPage, [next]);
    if (!clicked.ok && r.rowCount >= 100) {
      // 100행이면 다음 페이지가 반드시 있으므로 한 번 더 시도
      await sleep(1500);
      clicked = await run(tabId, clickPage, [next]);
      if (!clicked.ok) throw new Error(`${page}페이지가 100행인데 ${next}페이지로 이동하지 못했습니다.`);
    }
    if (!clicked.ok) break;
    page += 1;
    await sleep(rand(2000, 4000));
  }
  return { rows: all, pages: page };
}

async function crawlStreams(payload, progress) {
  const creators = payload.creators || [];
  if (!creators.length) throw new Error('크리에이터가 없습니다.');
  let tabId = null;
  const captures = new Map();
  try {
    const r = await Guard.runTargets({
      platform: 'softc',
      jobName: '라이브 지표',
      targets: creators,
      force: !!payload.force,
      progress,
      keyOf: (c) => `${c.platform}:${c.creatorId}:${payload.startDate}:${payload.endDate}:${(payload.categories || []).join(',')}`,
      failResult: (c, msg) => ({ platform: c.platform, creatorId: c.creatorId, status: 'error', error: msg, rows: [] }),
      worker: async (c) => {
        if (!tabId) tabId = (await chrome.tabs.create({ url: 'about:blank', active: false })).id;
        const res = await crawlCreator(tabId, c, payload, progress);
        try {
          for (const cap of (await run(tabId, getCaptures)) || []) {
            const key = cap.method + ' ' + cap.url.split('?')[0];
            if (!captures.has(key)) captures.set(key, cap);
          }
        } catch (_) {}
        return { platform: c.platform, creatorId: c.creatorId, status: 'ok', ...res };
      },
    });
    return { results: r.results, apiCaptures: [...captures.values()], notice: r.notice };
  } finally {
    if (tabId && !payload.keepTab) chrome.tabs.remove(tabId).catch(() => {});
  }
}

// ── 관계도(overlap) ───────────────────────────────────────────────────────────
// 우선순위
//   1) 페이지가 받은 내부 데이터(JSON / Next.js RSC 스트림)에서 노드·링크 지표를 찾는다.
//   2) 렌더링된 SVG 그래프를 정밀 파싱한다.
//        노드  g[data-node-id="{id},{platform}"]  → transform 좌표, circle r, text 이름, image href
//        엣지  line.network-link-enter            → 양 끝 좌표를 노드 좌표와 매칭, stroke-width = 강도
//        중심 채널 엣지 rgb(99,102,241) · 그 밖의 엣지 rgb(148,163,184)
//   3) 오른쪽 순위표(a[href*='/overlap'] 안의 숫자)에서 이 채널 중 %, 상대 채널 중 %, Lift, 관계 강도를 보탠다.
function parseOverlapPage(creatorId, platform) {
  const PLAT_NORM = { naverchzzk: 'chzzk', afreeca: 'soop', soop: 'soop', chzzk: 'chzzk' };
  const norm = (p) => PLAT_NORM[String(p || '').toLowerCase()] || String(p || '').toLowerCase() || platform;
  const soopLogo = (cid) => { const low = String(cid || '').toLowerCase(); return low ? `https://stimg.sooplive.com/LOGO/${low.slice(0, 2)}/${low}/${low}.jpg` : ''; };
  const num = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(/,/g, '')); return isNaN(n) ? null : n; };
  const lc = (x) => String(x || '').toLowerCase();
  const me = lc(creatorId);

  // ── 2) SVG ──
  const svgNodes = new Map();
  let svg = null;
  for (const g of document.querySelectorAll('g[data-node-id]')) {
    const [rawId, rawPlat] = (g.getAttribute('data-node-id') || '').split(',');
    const id = (rawId || '').trim();
    if (!id || svgNodes.has(lc(id))) continue;
    const tm = (g.getAttribute('transform') || '').match(/translate\(\s*([-\d.e]+)[ ,]+([-\d.e]+)\s*\)/);
    const circle = g.querySelector('circle');
    const img = g.querySelector('image');
    const txt = g.querySelector('text');
    svgNodes.set(lc(id), {
      id, platform: norm(rawPlat),
      x: tm ? parseFloat(tm[1]) : null, y: tm ? parseFloat(tm[2]) : null,
      r: circle ? num(circle.getAttribute('r')) : null,
      fill: circle ? (circle.getAttribute('fill') || '') : '',
      label: txt ? txt.textContent.trim() : id,
      image: img ? (img.getAttribute('href') || img.getAttribute('xlink:href') || '') : '',
    });
    if (!svg) svg = g.ownerSVGElement;
  }
  const svgList = [...svgNodes.values()];
  // 중심 채널: ID 일치 → 없으면 반지름이 가장 큰 노드
  let center = svgNodes.get(me) || null;
  if (!center && svgList.length) center = svgList.reduce((a, b2) => ((b2.r || 0) > (a.r || 0) ? b2 : a));
  const centerId = center ? center.id : creatorId;

  const nearest = (x, y) => {
    let best = null, bd = Infinity;
    for (const n of svgList) {
      if (n.x == null) continue;
      const d = Math.hypot(n.x - x, n.y - y);
      if (d < bd) { bd = d; best = n; }
    }
    return bd <= 2 ? best : null;
  };
  const svgLinks = [];
  const linkKey = new Set();
  const lines = svg ? svg.querySelectorAll('line') : document.querySelectorAll('line.network-link-enter');
  for (const ln of lines) {
    const x1 = num(ln.getAttribute('x1')), y1 = num(ln.getAttribute('y1')), x2 = num(ln.getAttribute('x2')), y2 = num(ln.getAttribute('y2'));
    if ([x1, y1, x2, y2].some((v) => v == null)) continue;
    const s1 = nearest(x1, y1), s2 = nearest(x2, y2);
    if (!s1 || !s2 || s1 === s2) continue;
    const k = [lc(s1.id), lc(s2.id)].sort().join('|');
    if (linkKey.has(k)) continue;
    linkKey.add(k);
    const stroke = (ln.getAttribute('stroke') || '').replace(/\s/g, '');
    const isCenterLink = lc(s1.id) === lc(centerId) || lc(s2.id) === lc(centerId) || stroke === 'rgb(99,102,241)';
    svgLinks.push({ source: s1.id, target: s2.id, weight: num(ln.getAttribute('stroke-width')) || 1, kind: isCenterLink ? 'center' : 'other' });
  }

  // ── 3) 순위표 ──
  const table = new Map();
  for (const a of document.querySelectorAll("a[href*='/overlap']")) {
    const m = (a.getAttribute('href') || '').match(/\/channel\/([^/]+)\/([^/?#]+)\/overlap/);
    if (!m) continue;
    const cid = decodeURIComponent(m[2]);
    if (!cid || lc(cid) === lc(centerId) || table.has(lc(cid))) continue;
    const box = a.querySelector('button') || a;
    const nums = [];
    for (const sp of box.querySelectorAll('span.mono-font, [class*="mono"]')) {
      const v = num((sp.textContent || '').trim().replace(/[%x×]/g, ''));
      if (v != null) nums.push(v);
    }
    const nameEl = box.querySelector('span.truncate');
    const imgEl = box.querySelector('img');
    const mt = (nums.length >= 4 ? nums.slice(-4) : nums).concat([null, null, null, null]).slice(0, 4);
    table.set(lc(cid), { id: cid, platform: norm(m[1]), label: nameEl ? nameEl.textContent.trim() : '', image: imgEl ? imgEl.getAttribute('src') || '' : '', thisPct: mt[0], otherPct: mt[1], lift: mt[2], strength: mt[3] });
  }

  // ── 1) 내부 데이터 (JSON 응답 · RSC) ──
  const known = new Set([...svgNodes.keys(), ...table.keys(), me]);
  const dataMetrics = new Map();
  const dataLinks = [];
  let dataSource = '';
  const texts = [];
  for (const b of (window.__SOFTC_BODIES__ || [])) texts.push(b.body);
  try { for (const c of (self.__next_f || [])) if (c && typeof c[1] === 'string') texts.push(c[1]); } catch (_) {}
  const idKeys = ['id', 'channelId', 'channel_id', 'creatorId', 'creator_id', 'userId', 'user_id', 'bjId', 'bj_id', 'streamerId', 'loginId', 'channel'];
  const idOf = (o) => { for (const k of idKeys) { const v = o[k]; if (typeof v === 'string' && known.has(lc(v))) return v; if (v && typeof v === 'object' && typeof v.id === 'string' && known.has(lc(v.id))) return v.id; } return ''; };
  const endId = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? (v.id || v.channelId || '') : '');
  const pickMetrics = (o) => {
    const out = {};
    for (const [k, v] of Object.entries(o)) {
      if (typeof v !== 'number') continue;
      const kl = k.toLowerCase();
      if (/lift/.test(kl)) out.lift = v;
      else if (/strength|score|weight|jaccard|similar/.test(kl)) out.strength = out.strength ?? v;
      else if (/(this|source|self|my|a)_?(pct|percent|ratio|rate|share)|(pct|ratio|share)_?(this|source|a)$/.test(kl)) out.thisPct = v;
      else if (/(other|target|their|b)_?(pct|percent|ratio|rate|share)|(pct|ratio|share)_?(other|target|b)$/.test(kl)) out.otherPct = v;
      else if (/overlap|common|shared|count|users|viewers|chatters/.test(kl)) out.shared = out.shared ?? v;
    }
    return out;
  };
  const visit = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > 40) return;
    if (Array.isArray(o)) { for (const v of o) visit(v, depth + 1); return; }
    const src = endId(o.source ?? o.from ?? o.a), tgt = endId(o.target ?? o.to ?? o.b);
    if (src && tgt && known.has(lc(src)) && known.has(lc(tgt))) {
      const m = pickMetrics(o);
      dataLinks.push({ source: src, target: tgt, weight: m.strength ?? m.lift ?? m.shared ?? 1, ...m });
    } else {
      const id = idOf(o);
      if (id) {
        const m = pickMetrics(o);
        if (Object.keys(m).length) dataMetrics.set(lc(id), { ...(dataMetrics.get(lc(id)) || {}), ...m });
      }
    }
    for (const k in o) visit(o[k], depth + 1);
  };
  const tryParse = (t) => { try { return JSON.parse(t); } catch (_) { return undefined; } };
  for (const raw of texts) {
    if (!raw || raw.length > 8_000_000) continue;
    if (![...known].some((k) => k && raw.toLowerCase().includes(k))) continue;
    const whole = tryParse(raw);
    if (whole !== undefined) { visit(whole, 0); continue; }
    // RSC: 줄마다 "id:JSON" 형식
    for (const line of raw.split('\n')) {
      const i = line.indexOf(':');
      const v = tryParse(i >= 0 ? line.slice(i + 1) : line);
      if (v !== undefined) visit(v, 0);
    }
  }
  if (dataLinks.length || dataMetrics.size) dataSource = 'data';

  // ── 병합 ──
  const nodes = [];
  const seen = new Set();
  const centerSvg = center || {};
  nodes.push({
    id: centerId, label: centerSvg.label || centerId, platform: centerSvg.platform || platform,
    image: centerSvg.image || (platform === 'soop' ? soopLogo(centerId) : ''), value: 0, isCenter: true,
    thisPct: null, otherPct: null, lift: null, strength: null, x: centerSvg.x ?? null, y: centerSvg.y ?? null, r: centerSvg.r ?? null,
  });
  seen.add(lc(centerId));
  const centerWeight = new Map();
  for (const l of svgLinks) if (l.kind === 'center') centerWeight.set(lc(lc(l.source) === lc(centerId) ? l.target : l.source), l.weight);
  const ids = [...svgNodes.keys(), ...table.keys(), ...dataMetrics.keys()];
  for (const key of ids) {
    if (seen.has(key)) continue;
    seen.add(key);
    const sv = svgNodes.get(key) || {};
    const tb = table.get(key) || {};
    const dm = dataMetrics.get(key) || {};
    const id = sv.id || tb.id || key;
    const plat = sv.platform || tb.platform || platform;
    const strength = tb.strength ?? dm.strength ?? null;
    nodes.push({
      id, label: sv.label || tb.label || id, platform: plat,
      image: sv.image || tb.image || (plat === 'soop' ? soopLogo(id) : ''),
      value: strength ?? centerWeight.get(key) ?? sv.r ?? 0,
      isCenter: false,
      thisPct: tb.thisPct ?? dm.thisPct ?? null,
      otherPct: tb.otherPct ?? dm.otherPct ?? null,
      lift: tb.lift ?? dm.lift ?? null,
      strength,
      edgeWidth: centerWeight.get(key) ?? null,
      x: sv.x ?? null, y: sv.y ?? null, r: sv.r ?? null,
      inGraph: svgNodes.has(key),
    });
  }
  // 링크: 내부 데이터 > SVG. 중심 링크가 하나도 없으면 상대 노드마다 중심 링크를 만든다
  let links = dataLinks.length ? dataLinks.map((l) => ({ ...l, kind: lc(l.source) === lc(centerId) || lc(l.target) === lc(centerId) ? 'center' : 'other' })) : svgLinks;
  if (!links.some((l) => l.kind === 'center')) {
    links = links.concat(nodes.filter((n) => !n.isCenter).map((n) => ({ source: centerId, target: n.id, weight: n.value || 1, kind: 'center' })));
  }
  const sig = svgList.map((n) => `${n.id}:${Math.round(n.x || 0)},${Math.round(n.y || 0)}`).join('|') + `#${svgLinks.length}`;
  return { nodes, links, centerId, source: dataSource || (svgList.length ? 'svg' : table.size ? 'table' : ''), ready: svgList.length + table.size, svgNodes: svgList.length, svgLinks: svgLinks.length, sig };
}

async function crawlOverlap(payload, progress) {
  const platform = (payload.platform || 'soop').toLowerCase();
  const creatorId = String(payload.creatorId || '').trim();
  const period = payload.period === 'week' ? 'week' : 'month';
  const periodStart = payload.periodStart || '';
  if (!creatorId) throw new Error('채널 ID가 필요합니다.');
  const url = `${BASE}/channel/${PLAT_PATH[platform] || platform}/${encodeURIComponent(creatorId)}/overlap?period=${encodeURIComponent(period)}&periodStart=${encodeURIComponent(periodStart)}`;
  let tabId = null;
  try {
    const r = await Guard.runTargets({
      platform: 'softc',
      jobName: '관계도',
      targets: [{ platform, creatorId }],
      force: !!payload.force,
      progress,
      keyOf: () => `overlap:${platform}:${creatorId}:${period}:${periodStart}`,
      failResult: (_, msg) => ({ status: 'error', error: msg, nodes: [], links: [] }),
      worker: async () => {
        tabId = (await chrome.tabs.create({ url: 'about:blank', active: false })).id;
        progress({ stage: 'open', message: `${creatorId} 관계도 페이지 여는 중` });
        await Guard.throttle('softc');
        await chrome.tabs.update(tabId, { url });
        await waitTabComplete(tabId);
        const expectedPath = new URL(url).pathname;
        const start = Date.now();
        let surfaced = false;
        let graph = null;
        while (Date.now() - start < 60000) {
          let probe = null;
          try { probe = await run(tabId, pageProbe); } catch (_) {}
          if (probe && probe.rateLimited) throw new Guard.BlockedError('softc', '요청 과다(429) 응답');
          if (probe && probe.forbidden) throw new Guard.BlockedError('softc', '접근 거부(403) 응답');
          if (probe && probe.challenge) {
            progress({ stage: 'challenge', message: 'Vercel 보안 검문소 통과 대기 중...' });
            if (!surfaced && Date.now() - start > 15000) { surfaced = true; await chrome.tabs.update(tabId, { active: true }).catch(() => {}); }
          } else if (probe && probe.path === expectedPath) {
            const g2 = await run(tabId, parseOverlapPage, [creatorId, platform]).catch(() => null);
            // 그래프가 그려지고 배치(force 레이아웃)가 멈출 때까지 기다린다
            if (g2 && g2.ready > 0 && graph && graph.sig === g2.sig) { graph = g2; break; }
            if (g2) graph = g2;
          }
          await sleep(1000);
        }
        if (!graph) throw new Guard.BlockedError('softc', '보안 검문소 통과 실패');
        if (!graph.ready) throw new Error('관계도 그래프를 찾지 못했습니다. softc.one 페이지 구조가 바뀌었을 수 있습니다.');
        const others = graph.nodes.filter((n) => !n.isCenter);
        const cid = graph.centerId || creatorId;
        return { platform, creatorId: cid, period, periodStart, url, nodes: graph.nodes, links: graph.links, source: graph.source, layout: graph.svgNodes > 1 ? 'softc' : 'radial', status: others.length ? 'completed' : 'empty', scrapedAt: new Date().toISOString() };
      },
    });
    const res = r.results[0] || { status: 'error', error: '결과 없음', nodes: [], links: [] };
    return { ...res, platform, creatorId, period, periodStart, url, notice: r.notice };
  } finally {
    if (tabId) chrome.tabs.remove(tabId).catch(() => {});
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'softc-job') return;
  let alive = true;
  port.onDisconnect.addListener(() => { alive = false; });
  const send = (m) => { if (alive) try { port.postMessage(m); } catch (_) {} };
  // 장시간 작업 중 service worker 가 잠들지 않도록 주기적으로 API 호출
  const keep = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20000);

  port.onMessage.addListener(async (msg) => {
    try {
      const progress = (p) => send({ type: 'progress', data: p });
      const social = self.SOCIAL_HANDLERS || {};
      if (msg.action === 'guardStatus') {
        send({ type: 'result', data: await Guard.status() });
      } else if (msg.action === 'guardReset') {
        await Guard.reset((msg.payload || {}).platform);
        send({ type: 'result', data: await Guard.status() });
      } else if (msg.action === 'openExtensionsPage') {
        // 웹페이지는 chrome:// 주소를 직접 열 수 없지만 확장은 열 수 있다 (엣지·웨일은 자동으로 자기 주소로 전환)
        await chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
        send({ type: 'result', data: { ok: true } });
      } else if (msg.action === 'crawlOverlap') {
        send({ type: 'result', data: await crawlOverlap(msg.payload || {}, progress) });
      } else if (msg.action === 'crawlStreams') {
        send({ type: 'result', data: await crawlStreams(msg.payload || {}, progress) });
      } else if (social[msg.action]) {
        send({ type: 'result', data: await social[msg.action](msg.payload || {}, progress) });
      } else {
        send({ type: 'error', error: `알 수 없는 요청: ${msg.action}` });
      }
    } catch (e) {
      send({ type: 'error', error: String(e && e.message || e) });
    } finally {
      clearInterval(keep);
    }
  });
});

// Instagram / TikTok 수집 (social.js)
importScripts('guard.js', 'social.js');
