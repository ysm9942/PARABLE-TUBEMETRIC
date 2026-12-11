// ── Instagram 공식 Graph API (Business Discovery) ───────────────────────────
// Meta 공식 API 로 다른 "프로페셔널(비즈니스·크리에이터) 계정"의 공개 지표를 조회한다.
//   - 무료, 차단(IP 밴) 위험 없음, 약관상 가장 안전
//   - 필요: 내 Instagram 프로페셔널 계정 + 연결된 Facebook 페이지 + Meta 앱의 사용자 액세스 토큰
//   - 한도: 사용자당 시간당 약 200회 호출
//   - 개인(일반) 계정은 조회 불가 → 이 경우 크롬 확장으로 자동 전환
// 토큰은 이 브라우저(localStorage)에만 저장되고 서버로 보내지 않는다.

import type { InstagramReel, InstagramUserResult } from '../types';

const LS_KEY = 'tubemetric-ig-graph';
const GRAPH = 'https://graph.facebook.com';

export interface IgGraphConfig { token: string; igUserId: string }

export const loadIgGraphConfig = (): IgGraphConfig | null => {
  try {
    const c = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    return c && c.token && c.igUserId ? c : null;
  } catch { return null; }
};
export const saveIgGraphConfig = (c: IgGraphConfig | null) => {
  if (!c || !c.token || !c.igUserId) localStorage.removeItem(LS_KEY);
  else localStorage.setItem(LS_KEY, JSON.stringify({ token: c.token.trim(), igUserId: c.igUserId.trim() }));
};

const MEDIA_FIELDS = 'id,caption,media_type,media_product_type,like_count,comments_count,view_count,timestamp,permalink,thumbnail_url,media_url';

async function query(cfg: IgGraphConfig, username: string, mediaFields: string, after?: string) {
  const media = `media.limit(50)${after ? `.after(${after})` : ''}{${mediaFields}}`;
  const fields = `business_discovery.username(${username}){username,followers_count,media_count,${media}}`;
  const url = `${GRAPH}/${encodeURIComponent(cfg.igUserId)}?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(cfg.token)}`;
  const res = await fetch(url);
  const j = await res.json();
  if (!res.ok || j.error) {
    const e: any = new Error(j?.error?.message || `HTTP ${res.status}`);
    e.code = j?.error?.code;
    throw e;
  }
  return j.business_discovery;
}

/** 공식 API 로 릴스 수집. 프로페셔널 계정이 아니거나 토큰 문제면 예외. */
export async function fetchReelsViaGraph(cfg: IgGraphConfig, username: string, amount: number): Promise<InstagramUserResult> {
  let fields = MEDIA_FIELDS;
  const reels: InstagramReel[] = [];
  let after: string | undefined;
  let followers = 0;
  for (let page = 0; page < 6 && reels.length < amount; page++) {
    let bd: any;
    try {
      bd = await query(cfg, username, fields, after);
    } catch (e: any) {
      // 일부 필드가 막혀 있으면 view_count 없이 재시도
      if (e.code === 100 && /view_count/i.test(e.message) && fields.includes('view_count')) {
        fields = fields.replace(',view_count', '');
        bd = await query(cfg, username, fields, after);
      } else throw e;
    }
    followers = bd?.followers_count || followers;
    for (const m of bd?.media?.data || []) {
      if (m.media_product_type !== 'REELS') continue;
      const code = (String(m.permalink || '').match(/\/(?:reel|p)\/([A-Za-z0-9_-]+)/) || [])[1] || null;
      reels.push({
        username,
        media_pk: String(m.id),
        code,
        caption_text: m.caption || '',
        taken_at: m.timestamp ? new Date(m.timestamp).toISOString() : '',
        like_count: m.like_count || 0,
        comment_count: m.comments_count || 0,
        view_count: m.view_count || 0,
        thumbnail_url: m.thumbnail_url || m.media_url || '',
        url: m.permalink || (code ? `https://www.instagram.com/reel/${code}/` : null),
      });
      if (reels.length >= amount) break;
    }
    after = bd?.media?.paging?.cursors?.after;
    if (!after || !bd?.media?.paging?.next) break;
  }
  const n = reels.length;
  const avg = (k: keyof InstagramReel) => (n ? Math.round(reels.reduce((s, r) => s + (Number(r[k]) || 0), 0) / n) : 0);
  return {
    username, reelCount: n, avgViews: avg('view_count'), avgLikes: avg('like_count'), avgComments: avg('comment_count'),
    scrapedAt: new Date().toISOString(), reels,
    ...({ method: 'graph-api', followers } as any),
  };
}
