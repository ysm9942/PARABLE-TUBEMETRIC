// ── SoftC 크롬 확장 프로그램 연동 (테스트) ──────────────────────────────────
// softc-extension/ 폴더의 확장 프로그램이 설치돼 있으면, 사용자의 실제 크롬에서
// viewership.softc.one 을 열어 라이브 지표를 수집한다. (undetected_chromedriver 불필요)
//
// 통신: window.postMessage ↔ 확장의 bridge.js(content script) ↔ background.js

import type { LiveCreatorResult, LiveStreamRecord, TikTokUserResult } from './backendApiService';
import type { InstagramUserResult } from '../types';

export interface SoftcExtProgress {
  stage?: string;
  creatorId?: string;
  index?: number;
  total?: number;
  page?: number;
  rows?: number;
  message?: string;
  target?: string;
}

export interface SoftcApiCapture {
  via: string;
  url: string;
  method: string;
  status: number;
  contentType: string;
  size: number;
  preview: string;
}

export interface SoftcExtRow {
  creator: string;
  platform: string;
  title: string;
  category: string;
  peak_viewers: number;
  avg_viewers: number;
  date: string;
  duration_min: number;
  total_chat: string;
  follower_change: string;
  url?: string;
}

export interface SoftcExtCrawlResult {
  results: LiveCreatorResult[];
  rawRows: SoftcExtRow[];
  apiCaptures: SoftcApiCapture[];
  notice?: string;   // 한도·캐시·차단 감지 안내
}

const newId = () => Math.random().toString(36).slice(2) + Date.now().toString(36);

/** 확장 프로그램이 설치·활성화돼 있는지 확인. 버전 문자열 또는 null. */
export const checkSoftcExtension = (timeoutMs = 1200): Promise<string | null> =>
  new Promise(resolve => {
    const id = newId();
    let done = false;
    const onMsg = (ev: MessageEvent) => {
      const d = ev.data;
      if (ev.source !== window || !d || d.__softcExtFrom !== 'ext') return;
      if ((d.__softcExt === 'pong' && d.id === id) || d.__softcExt === 'hello') {
        done = true;
        window.removeEventListener('message', onMsg);
        resolve(d.version || 'unknown');
      }
    };
    window.addEventListener('message', onMsg);
    window.postMessage({ __softcExt: 'ping', id }, window.location.origin);
    setTimeout(() => {
      if (!done) { window.removeEventListener('message', onMsg); resolve(null); }
    }, timeoutMs);
  });

const aggregate = (platform: string, creatorId: string, rows: SoftcExtRow[], status: string, error?: string): LiveCreatorResult => {
  const streams: LiveStreamRecord[] = rows.map(r => ({
    creator: r.creator,
    platform: r.platform,
    title: r.title,
    category: r.category,
    peakViewers: r.peak_viewers,
    avgViewers: r.avg_viewers,
    date: r.date,
    durationMin: r.duration_min,
  }));
  const avgViewers = streams.length ? Math.round(streams.reduce((s, r) => s + r.avgViewers, 0) / streams.length) : 0;
  const peakViewers = streams.length ? Math.max(...streams.map(r => r.peakViewers)) : 0;
  const totalDurationMin = streams.reduce((s, r) => s + r.durationMin, 0);
  return {
    creatorId,
    platform: platform.toUpperCase(),
    streamCount: streams.length,
    streams,
    avgViewers,
    peakViewers,
    totalDurationMin,
    status,
    error,
    scrapedAt: new Date().toISOString(),
  };
};

/** 확장 프로그램으로 라이브 지표 수집. 결과 형식은 fetchSoftcStreams 와 동일. */
export const fetchSoftcStreamsViaExtension = (
  creators: Array<{ platform: string; creatorId: string }>,
  startDate: string,
  endDate: string,
  categories: string[] = [],
  onProgress?: (p: SoftcExtProgress) => void,
  timeoutMs = 30 * 60 * 1000,
): Promise<SoftcExtCrawlResult> =>
  new Promise((resolve, reject) => {
    const id = newId();
    const timer = setTimeout(() => {
      window.removeEventListener('message', onMsg);
      reject(new Error('확장 프로그램 응답 시간 초과'));
    }, timeoutMs);

    const onMsg = (ev: MessageEvent) => {
      const d = ev.data;
      if (ev.source !== window || !d || d.__softcExtFrom !== 'ext' || d.id !== id) return;
      if (d.__softcExt === 'progress') {
        onProgress?.(d as SoftcExtProgress);
        return;
      }
      if (d.__softcExt !== 'res') return;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      if (!d.ok) { reject(new Error(d.error || '확장 프로그램 수집 오류')); return; }

      const raw: any[] = d.data?.results || [];
      const results = raw.map(r => aggregate(r.platform, r.creatorId, r.rows || [], r.status === 'error' ? 'error' : 'ok', r.error || r.note));
      const rawRows: SoftcExtRow[] = raw.flatMap(r => r.rows || []);
      resolve({ results, rawRows, apiCaptures: d.data?.apiCaptures || [], notice: d.data?.notice || '' });
    };

    window.addEventListener('message', onMsg);
    window.postMessage(
      { __softcExt: 'req', id, action: 'crawlStreams', payload: { creators, startDate, endDate, categories } },
      window.location.origin,
    );
  });

/** 설치 안내 링크 (테스트 브랜치) */
export const SOFTC_EXTENSION_GUIDE_URL = 'https://github.com/ysm9942/PARABLE-TUBEMETRIC/tree/test/softc/softc-extension';
export const SOFTC_EXTENSION_ZIP_URL = 'https://github.com/ysm9942/PARABLE-TUBEMETRIC/archive/refs/heads/test/softc.zip';

// ── 공통 호출 ────────────────────────────────────────────────────────────────
const callExtension = <T,>(
  action: string,
  payload: any,
  onProgress?: (p: SoftcExtProgress) => void,
  timeoutMs = 30 * 60 * 1000,
): Promise<T> =>
  new Promise((resolve, reject) => {
    const id = newId();
    const timer = setTimeout(() => {
      window.removeEventListener('message', onMsg);
      reject(new Error('확장 프로그램 응답 시간 초과'));
    }, timeoutMs);
    const onMsg = (ev: MessageEvent) => {
      const d = ev.data;
      if (ev.source !== window || !d || d.__softcExtFrom !== 'ext' || d.id !== id) return;
      if (d.__softcExt === 'progress') { onProgress?.(d as SoftcExtProgress); return; }
      if (d.__softcExt !== 'res') return;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      if (!d.ok) reject(new Error(d.error || '확장 프로그램 수집 오류'));
      else resolve(d.data as T);
    };
    window.addEventListener('message', onMsg);
    window.postMessage({ __softcExt: 'req', id, action, payload }, window.location.origin);
  });

/** 확장 버전이 Instagram/TikTok 을 지원하는지 (0.2.0 이상) */
export const extSupportsSocial = (version: string | null): boolean => {
  if (!version) return false;
  const [a, b] = version.split('.').map(n => parseInt(n, 10) || 0);
  return a > 0 || b >= 2;
};

/** Instagram 릴스 수집 (결과 형식은 fetchInstagramReelsLocal 과 동일) */
export const fetchInstagramViaExtension = async (
  usernames: string[],
  amount: number,
  onProgress?: (p: SoftcExtProgress) => void,
): Promise<{ results: InstagramUserResult[]; notice: string }> => {
  const data = await callExtension<{ results: InstagramUserResult[]; notice?: string }>('crawlInstagram', { usernames, amount }, onProgress);
  return { results: data.results || [], notice: data.notice || '' };
};

/** TikTok 영상 수집 (결과 형식은 fetchTikTokVideosLocal 과 동일) */
export const fetchTikTokViaExtension = async (
  usernames: string[],
  amount: number,
  onProgress?: (p: SoftcExtProgress) => void,
): Promise<{ results: TikTokUserResult[]; notice: string }> => {
  const data = await callExtension<{ results: TikTokUserResult[]; notice?: string }>('crawlTikTok', { usernames, amount }, onProgress);
  return { results: data.results || [], notice: data.notice || '' };
};

// ── 차단 방지 상태 (쿨다운·하루 한도) ──────────────────────────────────────
export type GuardPlatform = 'softc' | 'instagram' | 'tiktok';
export interface GuardPlatformStatus {
  label: string;
  cooldownUntil: number;   // 0 이면 정상
  lastReason: string;
  strikes: number;
  dayCount: number;
  perDay: number;
  perJob: number;
}
export interface GuardStatus {
  busy: string | null;
  platforms: Record<GuardPlatform, GuardPlatformStatus>;
}
export const getGuardStatus = () => callExtension<GuardStatus>('guardStatus', {}, undefined, 5000);
export const resetGuard = (platform: GuardPlatform) => callExtension<GuardStatus>('guardReset', { platform }, undefined, 5000);

/** 확장 버전 비교 (a >= b) */
export const extVersionAtLeast = (version: string | null, min: string): boolean => {
  if (!version) return false;
  const a = version.split('.').map(n => parseInt(n, 10) || 0);
  const b = min.split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0); }
  return true;
};

/** 관계도(overlap) 수집 (결과 형식은 fetchOverlapGraph 와 동일) */
export const fetchOverlapViaExtension = (
  platform: string, creatorId: string, period: 'week' | 'month', periodStart: string,
  onProgress?: (p: SoftcExtProgress) => void,
) => callExtension<any>('crawlOverlap', { platform, creatorId, period, periodStart }, onProgress, 5 * 60 * 1000);
