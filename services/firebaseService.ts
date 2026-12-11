import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import {
  getFirestore,
  collection,
  addDoc,
  setDoc,
  deleteDoc,
  doc,
  query,
  orderBy,
  limit,
  onSnapshot,
  Firestore,
  Unsubscribe,
  serverTimestamp,
} from 'firebase/firestore';
import type { Creator, CreatorAffiliation } from '../types';

export type LogLevel = 'info' | 'warn' | 'error';
export type LogCategory = 'connection' | 'analysis' | 'error' | 'system';

export interface SystemLogEntry {
  id?: string;
  timestamp: string;        // ISO string (set locally)
  serverTs?: unknown;       // Firestore serverTimestamp
  level: LogLevel;
  category: LogCategory;
  message: string;
  details?: Record<string, unknown>;
  clientOS?: string;
  userAgent?: string;
}

// ── Firebase config (Vercel env vars) ────────────────────────────────────────
const firebaseConfig = {
  apiKey:            import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain:        import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId:         import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket:     import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId:             import.meta.env.VITE_FIREBASE_APP_ID,
};

const LOG_COLLECTION     = 'system-logs';
const CREATOR_COLLECTION = 'creators';
const LOG_LIMIT          = 200;

let app: FirebaseApp | null = null;
let db:  Firestore  | null  = null;

function isConfigured(): boolean {
  return !!(firebaseConfig.projectId && firebaseConfig.apiKey);
}

function getDb(): Firestore | null {
  if (!isConfigured()) return null;
  if (!db) {
    app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
    db  = getFirestore(app);
  }
  return db;
}

// ── 공통 클라이언트 정보 ──────────────────────────────────────────────────────
function clientMeta() {
  return {
    clientOS:  navigator.platform ?? 'unknown',
    userAgent: navigator.userAgent,
  };
}

// ════════════════════════════════════════════════════════════════════════════
// System Log
// ════════════════════════════════════════════════════════════════════════════

export async function addSystemLog(
  level: LogLevel,
  category: LogCategory,
  message: string,
  details?: Record<string, unknown>,
): Promise<void> {
  const entry: SystemLogEntry = {
    timestamp: new Date().toISOString(),
    level,
    category,
    message,
    details,
    ...clientMeta(),
  };

  const store = getDb();
  if (store) {
    try {
      await addDoc(collection(store, LOG_COLLECTION), {
        ...entry,
        serverTs: serverTimestamp(),
      });
      return;
    } catch {
      // Firebase 실패 시 localStorage 폴백
    }
  }

  try {
    const key  = 'tubemetric-syslog';
    const raw  = localStorage.getItem(key);
    const list: SystemLogEntry[] = raw ? JSON.parse(raw) : [];
    list.unshift({ ...entry, id: crypto.randomUUID() });
    if (list.length > LOG_LIMIT) list.splice(LOG_LIMIT);
    localStorage.setItem(key, JSON.stringify(list));
  } catch { /* 무시 */ }
}

export function subscribeSystemLogs(
  onData: (entries: SystemLogEntry[]) => void,
): Unsubscribe {
  const store = getDb();

  if (store) {
    const q = query(
      collection(store, LOG_COLLECTION),
      orderBy('serverTs', 'desc'),
      limit(LOG_LIMIT),
    );
    return onSnapshot(q, snap => {
      onData(snap.docs.map(d => ({
        id: d.id,
        ...d.data() as Omit<SystemLogEntry, 'id'>,
        timestamp: (d.data().timestamp as string) ?? new Date().toISOString(),
      })));
    });
  }

  // localStorage fallback
  const load = () => {
    try {
      const raw = localStorage.getItem('tubemetric-syslog');
      onData(raw ? JSON.parse(raw) : []);
    } catch { onData([]); }
  };
  load();
  const iv = setInterval(load, 5000);
  return () => clearInterval(iv);
}

// ════════════════════════════════════════════════════════════════════════════
// Creator CRUD
// ════════════════════════════════════════════════════════════════════════════

const LS_CREATORS = 'tubemetric-creators';

/**
 * 소속 값 정규화. 예전 데이터나 수동 입력으로 '패러블'·'Parable '·'외부' 같은 값이 저장돼 있으면
 * 필터의 'parable' / 'external' 과 일치하지 않아 미분류로도, 패러블로도 안 잡히는 문제가 있었다.
 */
export function normalizeAffiliation(v: unknown): CreatorAffiliation | undefined {
  const t = String(v ?? '').trim().toLowerCase();
  if (!t) return undefined;
  if (t === 'parable' || t === '패러블' || t.includes('parable') || t.includes('패러블')) return 'parable';
  if (t === 'external' || t === '외부' || t.includes('extern') || t.includes('외부')) return 'external';
  return undefined;
}

/** 저장소에서 읽은 Creator 를 화면에서 쓰는 형태로 정리 (필드 누락·형식 차이 보정) */
export function normalizeCreator(raw: any, id?: string): Creator {
  const arr = (v: unknown): string[] =>
    Array.isArray(v) ? v.map(x => String(x ?? '').trim()).filter(Boolean)
    : typeof v === 'string' && v.trim() ? [v.trim()] : [];
  return {
    ...raw,
    id: id ?? raw?.id,
    name: String(raw?.name ?? '').trim(),
    youtubeChannelIds: arr(raw?.youtubeChannelIds),
    liveMetricsIds: arr(raw?.liveMetricsIds),
    affiliation: normalizeAffiliation(raw?.affiliation),
  };
}

function lsLoadCreators(): Creator[] {
  try {
    const list = JSON.parse(localStorage.getItem(LS_CREATORS) ?? '[]');
    return Array.isArray(list) ? list.map(c => normalizeCreator(c)) : [];
  } catch { return []; }
}
function lsSaveCreators(list: Creator[]) {
  localStorage.setItem(LS_CREATORS, JSON.stringify(list));
}

/** Firestore는 값이 undefined인 필드를 거부하므로 저장 전에 제거합니다. */
function stripUndefined<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined),
  ) as Partial<T>;
}

function lsUpsertCreator(creator: Creator) {
  const list = lsLoadCreators();
  const idx  = list.findIndex(c => c.id === creator.id);
  if (idx >= 0) list[idx] = creator; else list.push(creator);
  lsSaveCreators(list);
}

function lsRemoveCreator(id: string) {
  lsSaveCreators(lsLoadCreators().filter(c => c.id !== id));
}

/**
 * Creator를 저장(추가/수정)합니다.
 * Firestore 저장에 성공하면 true, 실패해서 localStorage에만 저장했으면 false를 반환합니다.
 */
export async function saveCreator(creator: Creator): Promise<boolean> {
  const store = getDb();
  if (store) {
    try {
      await setDoc(doc(store, CREATOR_COLLECTION, creator.id), {
        ...stripUndefined(creator),
        updatedAt: serverTimestamp(),
      });
      // 이전에 실패해서 로컬에만 남아 있던 사본은 정리
      lsRemoveCreator(creator.id);
      return true;
    } catch (e) {
      console.error('[Creator] Firestore 저장 실패 — localStorage에 임시 저장합니다', e);
      addSystemLog('error', 'error', `Creator Firestore 저장 실패: ${creator.name}`, {
        creatorId: creator.id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  // localStorage fallback
  lsUpsertCreator(creator);
  return false;
}

/** Creator를 삭제합니다. */
export async function deleteCreatorById(id: string): Promise<void> {
  // 로컬 사본은 항상 제거 (다음 동기화 때 되살아나지 않도록)
  lsRemoveCreator(id);
  const store = getDb();
  if (store) {
    try {
      await deleteDoc(doc(store, CREATOR_COLLECTION, id));
    } catch (e) {
      console.error('[Creator] Firestore 삭제 실패', e);
      addSystemLog('error', 'error', 'Creator Firestore 삭제 실패', {
        creatorId: id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
}

/**
 * Firestore 저장에 실패해 localStorage에만 남아 있는 Creator를 Firestore로 다시 올립니다.
 * 성공한 항목은 saveCreator 안에서 localStorage에서 제거됩니다.
 */
async function syncPendingCreators(remoteIds: Set<string>) {
  const pending = lsLoadCreators().filter(c => !remoteIds.has(c.id));
  for (const c of pending) await saveCreator(c);
}

/** Creator 목록을 실시간 구독합니다. */
export function subscribeCreators(
  onData: (creators: Creator[]) => void,
): Unsubscribe {
  const store = getDb();

  if (store) {
    const q = query(
      collection(store, CREATOR_COLLECTION),
      orderBy('name'),
    );
    let synced = false;
    return onSnapshot(q, snap => {
      const remote = snap.docs.map(d => normalizeCreator(d.data(), d.id));
      const remoteIds = new Set(remote.map(c => c.id));
      // 아직 Firestore에 반영되지 않은 로컬 항목도 함께 보여줌
      const pending = lsLoadCreators().filter(c => !remoteIds.has(c.id));
      onData([...remote, ...pending]);
      if (!synced && pending.length > 0) {
        synced = true;
        syncPendingCreators(remoteIds);
      }
    }, (e) => {
      // Firestore 권한 오류 등 → fallback
      console.error('[Creator] Firestore 구독 실패 — localStorage 목록을 표시합니다', e);
      addSystemLog('error', 'connection', 'Creator Firestore 구독 실패', {
        error: e instanceof Error ? e.message : String(e),
      });
      onData(lsLoadCreators());
    });
  }

  // localStorage fallback
  onData(lsLoadCreators());
  return () => { /* no-op */ };
}

export { isConfigured };

// ════════════════════════════════════════════════════════════════════════════
// Creator 통계 (YouTube 구독자 수 — 매주 월요일 00시 GitHub Actions 가 저장)
//   creator-stats/{creatorId}  : { youtubeSubscribers, channels[], updatedAt }
//   meta/youtube-subscribers   : { updatedAt, creatorCount, ... }
// ════════════════════════════════════════════════════════════════════════════

export interface CreatorStat {
  creatorId: string;
  youtubeSubscribers: number | null;
  updatedAt?: string;
}

const tsToIso = (v: any): string | undefined => {
  if (!v) return undefined;
  if (typeof v === 'string') return v;
  if (typeof v.toDate === 'function') return v.toDate().toISOString();
  return undefined;
};

export function subscribeCreatorStats(
  onData: (stats: Record<string, CreatorStat>, updatedAt?: string) => void,
): Unsubscribe {
  const store = getDb();
  if (!store) { onData({}); return () => {}; }
  let stats: Record<string, CreatorStat> = {};
  let updatedAt: string | undefined;
  const emit = () => onData(stats, updatedAt);
  const u1 = onSnapshot(collection(store, 'creator-stats'), snap => {
    stats = {};
    for (const d of snap.docs) {
      const x = d.data();
      const n = x.youtubeSubscribers;
      stats[d.id] = {
        creatorId: d.id,
        youtubeSubscribers: typeof n === 'number' ? n : (n != null && !isNaN(Number(n)) ? Number(n) : null),
        updatedAt: tsToIso(x.updatedAt),
      };
    }
    emit();
  }, e => console.warn('[CreatorStats] 구독 실패', e));
  const u2 = onSnapshot(doc(store, 'meta', 'youtube-subscribers'), snap => {
    updatedAt = tsToIso(snap.data()?.updatedAt);
    emit();
  }, e => console.warn('[CreatorStats] meta 구독 실패', e));
  return () => { u1(); u2(); };
}
