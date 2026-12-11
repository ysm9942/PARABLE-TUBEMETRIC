#!/usr/bin/env node
/**
 * 크리에이터 YouTube 구독자 수 주간 수집 → Firestore 저장
 *
 * 실행: GitHub Actions (.github/workflows/weekly-youtube-subscribers.yml)
 *       매주 월요일 00:00 KST (= 일요일 15:00 UTC)
 *
 * 읽기:  Firestore `creators` 컬렉션 (youtubeChannelIds)
 * 쓰기:  Firestore `creator-stats/{creatorId}`   — 크리에이터별 구독자 수
 *        Firestore `meta/youtube-subscribers`     — 마지막 수집 시각 · 결과 요약
 *
 * 환경 변수
 *   YOUTUBE_API_KEY            (필수)
 *   FIREBASE_SERVICE_ACCOUNT   (권장) 서비스 계정 JSON 전체. 보안 규칙과 무관하게 쓰기 가능
 *   FIREBASE_API_KEY + FIREBASE_PROJECT_ID  (대안) 웹 설정값. Firestore 보안 규칙이 허용할 때만 동작
 *   DRY_RUN=1                  Firestore 에 쓰지 않고 결과만 출력
 */
import crypto from 'node:crypto';

const YT_KEY = process.env.YOUTUBE_API_KEY;
const SA_RAW = process.env.FIREBASE_SERVICE_ACCOUNT;
const WEB_KEY = process.env.FIREBASE_API_KEY;
const DRY = process.env.DRY_RUN === '1';
if (!YT_KEY) throw new Error('YOUTUBE_API_KEY 가 없습니다.');

let SA = null;
if (SA_RAW) {
  try { SA = JSON.parse(SA_RAW); } catch { throw new Error('FIREBASE_SERVICE_ACCOUNT 가 올바른 JSON 이 아닙니다.'); }
}
const PROJECT = (SA && SA.project_id) || process.env.FIREBASE_PROJECT_ID;
if (!PROJECT) throw new Error('FIREBASE_SERVICE_ACCOUNT 또는 FIREBASE_PROJECT_ID 가 필요합니다.');
if (!SA && !WEB_KEY) throw new Error('FIREBASE_SERVICE_ACCOUNT 또는 FIREBASE_API_KEY 가 필요합니다.');

const FS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

// ── 인증 ──────────────────────────────────────────────────────────────────
let token = null;
async function getToken() {
  if (!SA) return null;
  if (token && token.exp > Date.now() + 60_000) return token.value;
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: SA.client_email, scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  })}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(SA.private_key, 'base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`서비스 계정 토큰 발급 실패: ${JSON.stringify(j)}`);
  token = { value: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  return token.value;
}

async function fs(path, init = {}) {
  const t = await getToken();
  const url = new URL(`${FS}/${path}`);
  if (!t) url.searchParams.set('key', WEB_KEY);
  const res = await fetch(url, {
    ...init,
    headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}), ...(init.headers || {}) },
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Firestore ${init.method || 'GET'} ${path} → ${res.status} ${JSON.stringify(j).slice(0, 300)}`);
  return j;
}

// ── Firestore 값 변환 ─────────────────────────────────────────────────────
const enc = (v) => {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  if (typeof v === 'object') return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } };
  return { stringValue: String(v) };
};
const dec = (v) => {
  if (!v) return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, dec(x)]));
  return null;
};

async function listCollection(name) {
  const out = [];
  let pageToken = '';
  do {
    const j = await fs(`${name}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
    for (const d of j.documents || []) {
      const id = d.name.split('/').pop();
      out.push({ id, ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, dec(v)])) });
    }
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return out;
}

const writeDoc = (path, data) =>
  fs(path, { method: 'PATCH', body: JSON.stringify({ fields: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, enc(v)])) }) });

// ── YouTube ───────────────────────────────────────────────────────────────
const YT = 'https://www.googleapis.com/youtube/v3';
async function yt(path, params) {
  const url = new URL(`${YT}/${path}`);
  for (const [k, v] of Object.entries({ ...params, key: YT_KEY })) url.searchParams.set(k, v);
  const res = await fetch(url);
  const j = await res.json();
  if (!res.ok) throw new Error(`YouTube ${path} ${res.status}: ${j.error?.message || ''}`);
  return j;
}

// youtubeService.getChannelInfo 와 같은 규칙: UC ID → @핸들 → 검색
async function resolveChannelId(input, cache) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (cache.has(raw)) return cache.get(raw);
  let s = raw;
  if (/youtube\.com\/|youtu\.be\//.test(s)) {
    try { const u = new URL(s.startsWith('http') ? s : `https://${s}`); s = u.pathname + u.search; } catch {}
  }
  let id = null;
  const idm = s.match(/UC[a-zA-Z0-9_-]{22}/);
  const hm = s.match(/@([^/?\s]+)/);
  if (idm) id = idm[0];
  else if (hm) id = (await yt('channels', { part: 'id', forHandle: `@${hm[1]}` })).items?.[0]?.id || null;
  else id = (await yt('search', { part: 'snippet', q: raw, type: 'channel', maxResults: '1' })).items?.[0]?.id?.channelId || null;
  cache.set(raw, id);
  return id;
}

async function fetchStats(ids) {
  const map = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const j = await yt('channels', { part: 'snippet,statistics', id: ids.slice(i, i + 50).join(','), maxResults: '50' });
    for (const c of j.items || []) {
      map.set(c.id, {
        id: c.id,
        title: c.snippet?.title || '',
        subscribers: c.statistics?.hiddenSubscriberCount ? null : Number(c.statistics?.subscriberCount || 0),
        hidden: !!c.statistics?.hiddenSubscriberCount,
      });
    }
  }
  return map;
}

// ── 메인 ──────────────────────────────────────────────────────────────────
const startedAt = new Date();
console.log(`[시작] ${startedAt.toISOString()} · project=${PROJECT} · 인증=${SA ? '서비스 계정' : '웹 API 키'}${DRY ? ' · DRY_RUN' : ''}`);

const creators = await listCollection('creators');
console.log(`[크리에이터] ${creators.length}명`);

// 지난주 결과의 채널 ID 를 재사용해 검색 쿼터 절약
const cache = new Map();
try {
  for (const s of await listCollection('creator-stats')) {
    for (const ch of s.channels || []) if (ch.input && ch.id) cache.set(ch.input, ch.id);
  }
} catch (e) { console.log(`[캐시] 이전 결과 없음 (${e.message.slice(0, 80)})`); }

const resolved = new Map(); // creatorId → [{input, id}]
const failures = [];
for (const c of creators) {
  const list = [];
  for (const input of c.youtubeChannelIds || []) {
    try { list.push({ input, id: await resolveChannelId(input, cache) }); }
    catch (e) { list.push({ input, id: null }); failures.push(`${c.name}: ${input} (${e.message})`); }
  }
  resolved.set(c.id, list);
}

const allIds = [...new Set([...resolved.values()].flat().map((x) => x.id).filter(Boolean))];
const stats = await fetchStats(allIds);
console.log(`[YouTube] 채널 ${allIds.length}개 조회`);

let written = 0;
for (const c of creators) {
  const channels = (resolved.get(c.id) || []).map(({ input, id }) => {
    const s = id ? stats.get(id) : null;
    return { input, id: id || '', title: s?.title || '', subscribers: s?.subscribers ?? null, hidden: s?.hidden ?? false };
  });
  const counted = channels.filter((x) => typeof x.subscribers === 'number');
  const total = counted.length ? counted.reduce((a, x) => a + x.subscribers, 0) : null;
  const doc = {
    creatorId: c.id,
    name: c.name || '',
    youtubeSubscribers: total,          // 모든 채널 합계 (숨김·조회 실패 채널 제외). 채널이 없으면 null
    youtubeMaxSubscribers: counted.length ? Math.max(...counted.map((x) => x.subscribers)) : null,
    channels,
    updatedAt: startedAt,
  };
  console.log(`  ${c.name}: ${total ?? '-'} (${channels.length}채널)`);
  if (!DRY) { await writeDoc(`creator-stats/${encodeURIComponent(c.id)}`, doc); written++; }
}

if (!DRY) {
  await writeDoc('meta/youtube-subscribers', {
    updatedAt: startedAt, creatorCount: creators.length, channelCount: allIds.length, written, failures,
  });
}
if (failures.length) console.log(`[실패] ${failures.length}건\n  ${failures.join('\n  ')}`);
console.log(`[완료] ${written}명 저장`);
