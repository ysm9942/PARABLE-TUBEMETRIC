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
// softc_server.py 의 _parse_overlap_html 과 같은 규칙으로 렌더링된 DOM 을 파싱한다.
function parseOverlapPage(creatorId, platform) {
  const PLAT_NORM = { naverchzzk: 'chzzk', afreeca: 'soop' };
  const soopLogo = (cid) => { const low = String(cid || '').toLowerCase(); return low ? `https://stimg.sooplive.com/LOGO/${low.slice(0, 2)}/${low}/${low}.jpg` : ''; };
  const nodes = [];
  const links = [];
  const seen = new Set();
  let centerLabel = creatorId;
  let centerImage = platform === 'soop' ? soopLogo(creatorId) : '';
  for (const g of document.querySelectorAll('g[data-node-id]')) {
    const did = (g.getAttribute('data-node-id') || '').split(',')[0].trim();
    if (did && did === creatorId) {
      const img = g.querySelector('image');
      const href = img && (img.getAttribute('href') || img.getAttribute('xlink:href'));
      if (href) centerImage = href;
      const txt = g.querySelector('text');
      if (txt && txt.textContent.trim()) centerLabel = txt.textContent.trim();
      break;
    }
  }
  nodes.push({ id: creatorId, label: centerLabel, platform, image: centerImage, value: 0, isCenter: true, thisPct: null, otherPct: null, lift: null, strength: null });
  seen.add(creatorId);
  for (const a of document.querySelectorAll("a[href*='/overlap']")) {
    const m = (a.getAttribute('href') || '').match(/\/channel\/([^/]+)\/([^/?#]+)\/overlap/);
    if (!m) continue;
    const plat = PLAT_NORM[m[1]] || m[1];
    const cid = decodeURIComponent(m[2]);
    if (!cid || cid === creatorId || seen.has(cid)) continue;
    const btn = a.querySelector('button');
    if (!btn) continue;
    const nameEl = btn.querySelector('span.truncate');
    const imgEl = btn.querySelector('img');
    const nums = [];
    for (const sp of btn.querySelectorAll('span.mono-font')) {
      const v = parseFloat((sp.textContent || '').trim().replace(/,/g, ''));
      if (!isNaN(v)) nums.push(v);
    }
    const mt = (nums.length >= 4 ? nums.slice(-4) : nums).concat([null, null, null, null]).slice(0, 4);
    const [thisPct, otherPct, lift, strength] = mt;
    const val = strength != null ? Number(strength) : 0;
    seen.add(cid);
    nodes.push({ id: cid, label: nameEl ? nameEl.textContent.trim() : cid, platform: plat, image: (imgEl && imgEl.getAttribute('src')) || (plat === 'soop' ? soopLogo(cid) : ''), value: val, isCenter: false, thisPct, otherPct, lift, strength });
    links.push({ source: creatorId, target: cid, weight: val });
  }
  return { nodes, links, ready: document.querySelectorAll("a[href*='/overlap'] button").length };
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
            graph = await run(tabId, parseOverlapPage, [creatorId, platform]).catch(() => null);
            if (graph && graph.ready > 0) break;
          }
          await sleep(1000);
        }
        if (!graph) throw new Guard.BlockedError('softc', '보안 검문소 통과 실패');
        await sleep(1200);
        graph = (await run(tabId, parseOverlapPage, [creatorId, platform]).catch(() => null)) || graph;
        const others = graph.nodes.filter((n) => !n.isCenter);
        return { platform, creatorId, period, periodStart, url, nodes: graph.nodes, links: graph.links, status: others.length ? 'completed' : 'empty', scrapedAt: new Date().toISOString() };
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
