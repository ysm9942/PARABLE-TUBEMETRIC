
import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Play,
  Download,
  Trash2,
  List,
  Youtube,
  Loader2,
  LayoutDashboard,
  ExternalLink,
  Calendar,
  TrendingUp,
  Video,
  MonitorPlay,
  X,
  Eye,
  FileSpreadsheet,
  Users,
  Radio,
  Settings2,
  ChevronRight,
  BarChart3,
  Lock,
  CheckCircle2,
  Circle,
  ToggleLeft,
  ToggleRight,
  MessageSquare,
  ThumbsUp,
  Activity,
  Target,
  Megaphone,
  CalendarDays,
  AlertCircle,
  ShieldCheck,
  HelpCircle,
  Info,
  Plus,
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  Instagram,
  Tv2,
  Camera,
  History,
  Music,
  Package2,
  Terminal,
  Shield,
  Wifi,
  WifiOff,
  Filter,
  RefreshCw,
  BookUser,
  Pencil,
  Save,
  Clipboard,
  Share2,
  Network,
  ZoomIn,
  ZoomOut,
  Maximize2,
  ArrowUpDown,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { getChannelInfo, fetchChannelStats, fetchVideosByIds, AnalysisPeriod, analyzeAdVideos } from './services/youtubeService';
import { ChannelResult, VideoResult, VideoDetail, CommentInfo, AdAnalysisResult, InstagramUserResult, Creator, CreatorAffiliation } from './types';
import { submitScrapeRequest, checkQueueStatus, getAllChannelResults, submitInstagramRequest, checkInstagramQueueStatus, getAllInstagramResults } from './services/githubResultsService';
import { isBackendAvailable, scrapeChannel as backendScrapeChannel, scrapeVideos as backendScrapeVideos, detectAds as backendDetectAds, fetchTikTokVideos as backendFetchTikTok, fetchTikTokVideosLocal, TikTokUserResult, fetchLiveStreams, fetchSoftcStreams, fetchInstagramReelsLocal, LiveCreatorResult, fetchOverlapGraph, OverlapGraphResult } from './services/backendApiService';
import { checkSoftcExtension, fetchSoftcStreamsViaExtension, fetchInstagramViaExtension, fetchTikTokViaExtension, extSupportsSocial, SoftcApiCapture, SOFTC_EXTENSION_GUIDE_URL, SOFTC_EXTENSION_ZIP_URL } from './services/softcExtensionService';
import { checkLocalAgent, waitForLocalAgent, checkSoftcAgent, waitForSoftcAgent, checkInstagramAgent, waitForInstagramAgent, checkInstagramAgentTikTokSupport, detectOS, ALL_INSTALLER_URLS, INSTALLER_URLS, LOCAL_AGENT_URL, SOFTC_AGENT_URL, INSTAGRAM_AGENT_URL, SOFTC_INSTALLER_URLS, INSTAGRAM_INSTALLER_URLS } from './services/localAgentService';
import { addSystemLog, subscribeSystemLogs, SystemLogEntry, isConfigured as isFirebaseConfigured, saveCreator as fbSaveCreator, deleteCreatorById as fbDeleteCreator, subscribeCreators, subscribeCreatorStats, CreatorStat, normalizeCreator } from './services/firebaseService';

type TabType = 'channel-config' | 'video-config' | 'ad-config' | 'dashboard' | 'live-config' | 'relationship-config' | 'instagram-config' | 'tiktok-config' | 'install' | 'system-log' | 'creator';
type ResultTab = 'table' | 'chart' | 'raw';

// ══════════════════════════════════════════════════════════════════════════
// 관계도 (채팅 참여자 overlap)
//   viewership.softc.one의 /overlap 데이터를 그대로 표시한다.
//   "같은 사람이 채팅한 방송끼리 연결한다. 선이 굵을수록 관계가 강하다."
//   노드/링크 데이터는 백엔드(services/backendApiService: fetchOverlapGraph)가 수집한다.
// ══════════════════════════════════════════════════════════════════════════

type RelPeriod = 'week' | 'month';

const App: React.FC = () => {
  const [isAuthorized, setIsAuthorized] = useState<boolean>(
    () => localStorage.getItem('tubemetric-auth') === '1',
  );
  const [pinInput, setPinInput] = useState<string>('');
  const [activeTab, setActiveTab] = useState<TabType>('channel-config');

  // 로컬 에이전트 상태 (port 8001)
  const [localAgentRunning, setLocalAgentRunning] = useState<boolean>(false);
  const [showInstallModal, setShowInstallModal] = useState<boolean>(false);
  const [waitingForAgent, setWaitingForAgent] = useState<boolean>(false);

  // SoftC 로컬 에이전트 상태 (port 8002)
  const [softcLocalRunning, setSoftcLocalRunning] = useState<boolean>(false);
  // SoftC 크롬 확장 프로그램 (테스트) — 설치돼 있으면 라이브 지표 수집 1순위
  const [softcExtVersion, setSoftcExtVersion] = useState<string | null>(null);
  const [liveProgressMsg, setLiveProgressMsg] = useState<string>('');
  const [liveApiCaptures, setLiveApiCaptures] = useState<SoftcApiCapture[]>([]);
  // Instagram / TikTok 도 확장(0.2.0+)으로 수집 (테스트)
  const [igProgressMsg, setIgProgressMsg] = useState<string>('');
  const [tkProgressMsg, setTkProgressMsg] = useState<string>('');
  const socialExtReady = extSupportsSocial(softcExtVersion);
  const [showSoftcInstallModal, setShowSoftcInstallModal] = useState<boolean>(false);
  const [waitingForSoftcAgent, setWaitingForSoftcAgent] = useState<boolean>(false);
  const [showSoftcGuide, setShowSoftcGuide] = useState<boolean>(false);

  // Instagram 로컬 에이전트 상태 (port 8003)
  const [igLocalRunning, setIgLocalRunning] = useState<boolean>(false);
  const [showInstagramInstallModal, setShowInstagramInstallModal] = useState<boolean>(false);
  const [waitingForInstagramAgent, setWaitingForInstagramAgent] = useState<boolean>(false);

  // TikTok 설치 모달 (같은 에이전트지만 별도 모달)
  const [showTikTokInstallModal, setShowTikTokInstallModal] = useState<boolean>(false);
  const [waitingForTikTokInstall, setWaitingForTikTokInstall] = useState<boolean>(false);

  // TikTok: 같은 에이전트(8003)지만 v1.1+ 필요
  const [tkAgentReady, setTkAgentReady] = useState<boolean>(false);
  const [tkHeadless, setTkHeadless] = useState<boolean>(false); // TikTok은 headless OFF가 기본 (봇 감지 우회)

  // ── 플랫폼 URL → softc 형식 변환 ────────────────────────────────────────────
  const parseLiveUrl = (raw: string): string => {
    const v = raw.trim().replace(/^@/, '');
    const chzzk = v.match(/chzzk\.naver\.com\/([a-zA-Z0-9]+)/);
    if (chzzk) return `chzzk:${chzzk[1]}`;
    const soop = v.match(/sooplive\.com\/station\/([^/?#\s]+)/);
    if (soop) return `soop:${soop[1]}`;
    const afreeca = v.match(/afreecatv\.com\/([^/?#\s]+)/);
    if (afreeca) return `soop:${afreeca[1]}`;
    return v;
  };

  // ── Creator 상태 ─────────────────────────────────────────────────────────────
  const [creators, setCreators] = useState<Creator[]>(() => {
    try {
      const list = JSON.parse(localStorage.getItem('tubemetric-creators') ?? '[]');
      return Array.isArray(list) ? list.map((c: any) => normalizeCreator(c)) : [];
    } catch { return []; }
  });
  const [creatorForm, setCreatorForm] = useState<Partial<Creator> | null>(null);
  // 폼 내 배열 필드용 draft
  const [creatorYtDraft,   setCreatorYtDraft]   = useState('');
  const [creatorLiveDraft, setCreatorLiveDraft] = useState('');
  // Creator 탭 소속 필터 (전체 / 패러블 / 외부 / 미분류)
  const [creatorAffFilter, setCreatorAffFilter] = useState<'all' | CreatorAffiliation | 'none'>('all');

  // Creator 탭 정렬 (등록순 / 가나다순 / 유튜브 구독자순)
  const [creatorSort, setCreatorSort] = useState<'default' | 'name' | 'subscribers'>(
    () => (localStorage.getItem('tubemetric-creator-sort') as any) || 'default',
  );
  useEffect(() => { localStorage.setItem('tubemetric-creator-sort', creatorSort); }, [creatorSort]);
  // 주간 YouTube 구독자 수 (Firestore creator-stats)
  const [creatorStats, setCreatorStats] = useState<Record<string, CreatorStat>>({});
  const [creatorStatsUpdatedAt, setCreatorStatsUpdatedAt] = useState<string | undefined>();

  // Firebase 실시간 구독
  useEffect(() => {
    const unsub = subscribeCreators(setCreators);
    const unsubStats = subscribeCreatorStats((s, at) => { setCreatorStats(s); setCreatorStatsUpdatedAt(at); });
    return () => { unsub(); unsubStats(); };
  }, []);

  const openCreatorForm = (c?: Creator) => {
    setCreatorForm(c ? { ...c } : { youtubeChannelIds: [], liveMetricsIds: [] });
    setCreatorYtDraft('');
    setCreatorLiveDraft('');
  };

  const deleteCreator = (id: string) => {
    if (confirm('삭제할까요?')) {
      fbDeleteCreator(id);
      setCreators(prev => prev.filter(c => c.id !== id));
    }
  };

  // Instagram/TikTok URL or @handle → plain username
  const parseIgUsername = (raw: string): string => {
    const s = raw.trim();
    const m = s.match(/instagram\.com\/([^/?#\s@]+)/);
    if (m) return m[1].replace(/\/$/, '');
    return s.replace(/^@/, '').split('/')[0].trim();
  };
  const parseTkUsername = (raw: string): string => {
    const s = raw.trim();
    const m = s.match(/tiktok\.com\/@([^/?#\s]+)/);
    if (m) return m[1].replace(/\/$/, '');
    return s.replace(/^@/, '').split('/')[0].trim();
  };

  const upsertCreator = async (c: Partial<Creator>) => {
    const trimmed: Creator = {
      id:  c.id ?? crypto.randomUUID(),
      name: (c.name ?? '').trim(),
      youtubeChannelIds: (c.youtubeChannelIds ?? []).map(s => s.trim()).filter(Boolean),
      liveMetricsIds:    (c.liveMetricsIds    ?? []).map(s => parseLiveUrl(s)).filter(Boolean),
      instagramUsername: c.instagramUsername ? parseIgUsername(c.instagramUsername) || undefined : undefined,
      tiktokUsername:    c.tiktokUsername    ? parseTkUsername(c.tiktokUsername)    || undefined : undefined,
      memo:              (c.memo ?? '').trim() || undefined,
      thumbnailUrl:      c.thumbnailUrl || undefined,
      affiliation:       c.affiliation || undefined,
    };
    if (!trimmed.name) return;
    // YouTube 첫 번째 채널 썸네일 자동 수집 (API 키 없으면 스킵)
    if (trimmed.youtubeChannelIds.length > 0 && !trimmed.thumbnailUrl) {
      try {
        const info = await getChannelInfo(trimmed.youtubeChannelIds[0]);
        if (info?.thumbnail) trimmed.thumbnailUrl = info.thumbnail;
      } catch { /* API 키 없거나 실패 시 무시 */ }
    }
    // Firebase write 성공 여부와 무관하게 로컬 state 즉시 갱신
    setCreators(prev => {
      const idx = prev.findIndex(x => x.id === trimmed.id);
      if (idx >= 0) { const next = [...prev]; next[idx] = trimmed; return next; }
      return [...prev, trimmed];
    });
    setCreatorForm(null);
    const savedToFirestore = await fbSaveCreator(trimmed);
    if (!savedToFirestore) {
      alert(isFirebaseConfigured()
        ? `"${trimmed.name}" 저장이 Firestore에 반영되지 않았어요. 이 브라우저에만 임시 저장했고, 다음에 접속할 때 다시 시도합니다. (System Log에서 원인을 확인할 수 있어요)`
        : `Firebase 설정(VITE_FIREBASE_*)이 없어 "${trimmed.name}"을(를) 이 브라우저에만 저장했어요.`);
    }
  };

  // ── System Log 상태 ──────────────────────────────────────────────────────────
  const [sysLogAuthed] = useState<boolean>(true);
  const [sysLogs, setSysLogs] = useState<SystemLogEntry[]>([]);
  const [sysLogFilter, setSysLogFilter] = useState<'all' | 'connection' | 'analysis' | 'error' | 'system'>('error');
  const sysLogUnsubRef = useRef<(() => void) | null>(null);

  // ── 전역 에러 캐치 ───────────────────────────────────────────────────────────
  useEffect(() => {
    const onError = (e: ErrorEvent) => {
      addSystemLog('error', 'error', `[전역 오류] ${e.message}`, {
        location: e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : '알 수 없음',
        os: navigator.platform,
      });
    };
    const onUnhandled = (e: PromiseRejectionEvent) => {
      const msg = e.reason?.message ?? String(e.reason);
      addSystemLog('error', 'error', `[미처리 Promise 오류] ${msg}`, {
        location: '비동기 처리',
        os: navigator.platform,
      });
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onUnhandled);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onUnhandled);
    };
  }, []);

  // 앱 시작 시 로컬 에이전트 감지
  useEffect(() => {
    const agents: string[] = [];
    Promise.all([
      checkLocalAgent().then(ok => { setLocalAgentRunning(ok); if (ok) agents.push('tubemetric-agent:8001'); }),
      checkSoftcAgent().then(ok => { setSoftcLocalRunning(ok); if (ok) agents.push('softc-scraper:8002'); }),
      checkSoftcExtension().then(v => v ? setSoftcExtVersion(v) : setTimeout(() => checkSoftcExtension().then(setSoftcExtVersion), 1500)),
      checkInstagramAgent().then(ok => { setIgLocalRunning(ok); if (ok) agents.push('instagram-scraper:8003'); }),
      checkInstagramAgentTikTokSupport().then(ok => setTkAgentReady(ok)),
    ]);
  }, []);
  const [dashboardSubTab, setDashboardSubTab] = useState<'channel' | 'video' | 'ad' | 'scraper'>('channel');
  
  // Explanation Help
  const [showHelp, setShowHelp] = useState<boolean>(false);

  // Consolidated Analysis Period
  const [useDateFilter, setUseDateFilter] = useState<boolean>(false);
  const [period, setPeriod] = useState<AnalysisPeriod>('all');

  // Individual Collection Targets
  const [useShorts, setUseShorts] = useState<boolean>(true);
  const [targetShorts, setTargetShorts] = useState<number | string>(30);

  const [useLongs, setUseLongs] = useState<boolean>(false);
  const [targetLong, setTargetLong] = useState<number | string>(10);

  // Consolidated Count Filter
  const [useGlobalCountFilter, setUseGlobalCountFilter] = useState<boolean>(true);
  
  // Channel Analysis States
  const [channelInput, setChannelInput] = useState<string>('');
  const [channelResults, setChannelResults] = useState<ChannelResult[]>([]);
  const [selectedChannel, setSelectedChannel] = useState<ChannelResult | null>(null);
  
  // Ad Analysis States
  const [adChannelInput, setAdChannelInput] = useState<string>('');
  const [adStartDate, setAdStartDate] = useState<string>(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]);
  const [adEndDate, setAdEndDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [adResults, setAdResults] = useState<AdAnalysisResult[]>([]);
  const [selectedAdResult, setSelectedAdResult] = useState<AdAnalysisResult | null>(null);

  // Individual Video States
  const [videoInput, setVideoInput] = useState<string>('');
  const [videoResults, setVideoResults] = useState<VideoResult[]>([]);
  const [selectedVideo, setSelectedVideo] = useState<VideoResult | null>(null);

  // 로컬 스크래퍼 Queue 상태
  const [scraperHandles, setScraperHandles] = useState<string>('');
  const [scraperJobId, setScraperJobId]     = useState<string | null>(null);
  const [scraperJobStatus, setScraperJobStatus] = useState<'idle' | 'submitting' | 'pending' | 'done' | 'error'>('idle');
  const [scraperResults, setScraperResults] = useState<ChannelResult[]>([]);
  const [scraperResultsLoading, setScraperResultsLoading] = useState(false);

  // Instagram Queue 상태
  const [igDraft, setIgDraft] = useState<string>('');
  const [igInput, setIgInput] = useState<string>('');
  const [igAmount, setIgAmount] = useState<number>(10);
  const [igHeadless, setIgHeadless] = useState<boolean>(true);
  const [igJobId, setIgJobId] = useState<string | null>(null);
  const [igJobStatus, setIgJobStatus] = useState<'idle' | 'submitting' | 'pending' | 'done' | 'error'>('idle');
  const [igResults, setIgResults] = useState<InstagramUserResult[]>([]);
  const [igResultsLoading, setIgResultsLoading] = useState(false);
  const [selectedIgUser, setSelectedIgUser] = useState<InstagramUserResult | null>(null);

  // TikTok 상태
  const [tkDraft, setTkDraft] = useState<string>('');
  const [tkInput, setTkInput] = useState<string>('');
  const [tkAmount, setTkAmount] = useState<number>(10);
  const [tkJobStatus, setTkJobStatus] = useState<'idle' | 'submitting' | 'done' | 'error'>('idle');
  const [tkResults, setTkResults] = useState<TikTokUserResult[]>([]);
  const [tkResultsLoading, setTkResultsLoading] = useState(false);
  const [selectedTkUser, setSelectedTkUser] = useState<TikTokUserResult | null>(null);

  // 라이브 지표 상태
  const [liveMode] = useState<'local'>('local');
  const [liveDraft, setLiveDraft] = useState<string>('');
  const [liveInput, setLiveInput] = useState<string>('');
  const [livePlatform, setLivePlatform] = useState<'chzzk' | 'soop'>('chzzk');
  const [liveStartDate, setLiveStartDate] = useState<string>(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]);
  const [liveEndDate, setLiveEndDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [liveJobStatus, setLiveJobStatus] = useState<'idle' | 'submitting' | 'done' | 'error'>('idle');
  const [liveErrorMsg, setLiveErrorMsg] = useState<string>('');
  const [liveResults, setLiveResults] = useState<LiveCreatorResult[]>([]);
  const [selectedLiveCreator, setSelectedLiveCreator] = useState<LiveCreatorResult | null>(null);

  // 관계도 (채팅 참여자 overlap · softc.one) 상태
  const [relPeriod] = useState<RelPeriod>('month');   // 월간 고정 (주간 분석 제거)
  const [relView, setRelView] = useState<{ scale: number; tx: number; ty: number }>({ scale: 1, tx: 0, ty: 0 });
  const relDragRef = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);
  const [relDragging, setRelDragging] = useState(false);
  // 정교화: 랭킹 정렬 · 그래프↔표 포커스 · 노드 드래그 위치 override
  const [relSort, setRelSort] = useState<{ key: 'strength' | 'thisPct' | 'otherPct' | 'lift'; dir: 'asc' | 'desc' }>({ key: 'strength', dir: 'desc' });
  const [relFocus, setRelFocus] = useState<string | null>(null);      // hover (일시)
  const [relSelected, setRelSelected] = useState<string | null>(null); // click (고정)
  const [relPos, setRelPos] = useState<Record<string, { x: number; y: number }>>({});
  const relNodeDragRef = useRef<{ id: string; x: number; y: number; ox: number; oy: number } | null>(null);
  const relDraggedRef = useRef<boolean>(false);   // 드래그 발생 시 클릭(선택 토글) 억제
  // overlap 입력/결과 (단일 채널만 있어도 동작)
  const [ovPlatform, setOvPlatform] = useState<'chzzk' | 'soop'>('soop');
  const [ovInput, setOvInput] = useState<string>('');
  const [ovPeriodStart, setOvPeriodStart] = useState<string>('');
  const [ovStatus, setOvStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [ovError, setOvError] = useState<string>('');
  const [ovResult, setOvResult] = useState<OverlapGraphResult | null>(null);

  // 스크래퍼 날짜 필터
  const [scraperUseDateFilter, setScraperUseDateFilter] = useState<boolean>(false);
  const [scraperStartDate, setScraperStartDate] = useState<string>(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]);
  const [scraperEndDate, setScraperEndDate] = useState<string>(new Date().toISOString().split('T')[0]);

  const [isProcessing, setIsProcessing] = useState<boolean>(false);

  // Ad date filter
  const [adUseDateFilter, setAdUseDateFilter] = useState<boolean>(false);
  const [adPeriod, setAdPeriod] = useState<AnalysisPeriod>('all');

  // ── UI-only states ────────────────────────────────────────────────────────
  const [channelDraft, setChannelDraft] = useState<string>('');
  const [videoDraft, setVideoDraft] = useState<string>('');
  const [adDraft, setAdDraft] = useState<string>('');
  const [showChannelResults, setShowChannelResults] = useState<boolean>(false);
  const [channelResultTab, setChannelResultTab] = useState<ResultTab>('table');
  const [channelChartMetric, setChannelChartMetric] = useState<'views' | 'likes' | 'comments'>('views');
  const [showVideoResults, setShowVideoResults] = useState<boolean>(false);
  const [videoResultTab, setVideoResultTab] = useState<ResultTab>('table');
  const [showAdResults, setShowAdResults] = useState<boolean>(false);
  const [adResultTab, setAdResultTab] = useState<ResultTab>('table');

  // ── Derived ──────────────────────────────────────────────────────────────
  const channelList = channelInput.split('\n').map(s => s.trim()).filter(Boolean);
  const videoList = videoInput.split('\n').map(s => s.trim()).filter(Boolean);
  const adList = adChannelInput.split('\n').map(s => s.trim()).filter(Boolean);
  const igList = igInput.split('\n').map(s => s.trim()).filter(Boolean);

  const channelTotal = channelResults.length;
  const channelDone = channelResults.filter(r => r.status === 'completed' || r.status === 'error').length;
  const channelProgress = channelTotal > 0 ? Math.round((channelDone / channelTotal) * 100) : 0;
  const channelCurrentItem = channelResults.find(r => r.status === 'processing');

  const videoTotal = videoResults.length;
  const videoDone = videoResults.filter(v => v.status !== 'processing').length;
  const videoProgress = videoTotal > 0 ? Math.round((videoDone / videoTotal) * 100) : 0;

  const adTotal = adResults.length;
  const adDone = adResults.filter(r => r.status === 'completed' || r.status === 'error').length;
  const adProgress = adTotal > 0 ? Math.round((adDone / adTotal) * 100) : 0;
  const adCurrentItem = adResults.find(r => r.status === 'processing');

  const handlePinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (pinInput === '5350') {
      setIsAuthorized(true);
      localStorage.setItem('tubemetric-auth', '1');
    } else {
      alert('PIN 번호가 일치하지 않습니다.');
      setPinInput('');
    }
  };

  const formatNumber = (num: number | string) => {
    const n = typeof num === 'string' ? parseInt(num, 10) : num;
    if (isNaN(n)) return '0';
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
    return n.toLocaleString();
  };

  const extractVideoId = (input: string): string => {
    const regex = /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i;
    const match = input.match(regex);
    return match ? match[1] : input.trim();
  };

  const parseNumberInput = (value: number | string, defaultValue = 1): number => {
    if (typeof value === 'number') return value;
    const parsed = parseInt(value, 10);
    return isNaN(parsed) ? defaultValue : parsed;
  };

  const getDateRange = (p: AnalysisPeriod): [string, string] => {
    const end = new Date();
    let start = new Date();
    if (p === '7d') start.setDate(end.getDate() - 7);
    else if (p === '30d') start.setDate(end.getDate() - 30);
    else if (p === '90d') start.setDate(end.getDate() - 90);
    else if (p === 'all') start = new Date('2005-01-01');
    return [start.toISOString().split('T')[0], end.toISOString().split('T')[0]];
  };

  // ── List input helpers ───────────────────────────────────────────────────
  // 크리에이터 이름(정확히 일치, 대소문자 무시)으로 등록된 크리에이터 찾기
  const findCreatorByName = (name: string): Creator | undefined => {
    const q = name.trim().toLowerCase();
    if (!q) return undefined;
    return creators.find(c => c.name.trim().toLowerCase() === q);
  };

  const addChannelItem = () => {
    const v = channelDraft.trim();
    if (!v) return;
    // 크리에이터 이름과 정확히 일치하면 등록된 유튜브 채널로 치환
    const creator = findCreatorByName(v);
    const ids = creator && (creator.youtubeChannelIds ?? []).length > 0
      ? creator.youtubeChannelIds
      : [v];
    setChannelInput(prev => { const add = ids.join('\n'); return prev ? prev + '\n' + add : add; });
    setChannelDraft('');
  };
  const removeChannelItem = (idx: number) => setChannelInput(channelList.filter((_, i) => i !== idx).join('\n'));
  const clearChannelList = () => setChannelInput('');

  const addVideoItem = () => {
    const v = videoDraft.trim();
    if (!v) return;
    setVideoInput(prev => prev ? prev + '\n' + v : v);
    setVideoDraft('');
  };
  const removeVideoItem = (idx: number) => setVideoInput(videoList.filter((_, i) => i !== idx).join('\n'));

  const addAdItem = () => {
    const v = adDraft.trim();
    if (!v) return;
    setAdChannelInput(prev => prev ? prev + '\n' + v : v);
    setAdDraft('');
  };
  const removeAdItem = (idx: number) => setAdChannelInput(adList.filter((_, i) => i !== idx).join('\n'));
  const clearAdList = () => setAdChannelInput('');

  const handleChannelStart = async () => {
    const inputs = channelInput
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    if (inputs.length === 0) {
      alert('분석할 채널 URL 또는 UC 코드를 입력해주세요.');
      return;
    }

    // 개수 필터가 켜져 있을 때만 유형 선택을 확인
    if (useGlobalCountFilter && !useShorts && !useLongs) {
      alert('분석할 영상 유형(쇼츠 또는 롱폼)을 최소 하나 이상 선택해주세요.');
      return;
    }

    const shortsVal = parseNumberInput(targetShorts);
    const longsVal = parseNumberInput(targetLong);

    setIsProcessing(true);
    setShowChannelResults(true);
    setChannelResultTab('table');
    setDashboardSubTab('channel');

    const initialResults: ChannelResult[] = inputs.map((input) => ({
      channelId: input,
      channelName: '데이터 수집 중...',
      thumbnail: '',
      subscriberCount: '0',
      avgShortsViews: 0,
      medianShortsViews: 0,
      shortsCountFound: 0,
      avgLongViews: 0,
      medianLongViews: 0,
      longCountFound: 0,
      avgTotalViews: 0,
      medianTotalViews: 0,
      totalCountFound: 0,
      avgLikes: 0,
      medianLikes: 0,
      avgComments: 0,
      medianComments: 0,
      avgShortsLikes: 0,
      medianShortsLikes: 0,
      avgLongLikes: 0,
      medianLongLikes: 0,
      avgShortsComments: 0,
      medianShortsComments: 0,
      avgLongComments: 0,
      medianLongComments: 0,
      shortsList: [],
      longsList: [],
      liveList: [],
      status: 'pending',
    }));
    
    setChannelResults(initialResults);

    for (let i = 0; i < inputs.length; i++) {
      const input = inputs[i];
      setChannelResults(prev => { const next = [...prev]; next[i] = { ...next[i], status: 'processing' }; return next; });
      try {
        const info = await getChannelInfo(input);
        const stats = await fetchChannelStats(
          info.uploadsPlaylistId,
          {
            target: shortsVal,
            period: period,
            useDateFilter: useDateFilter,
            useCountFilter: useGlobalCountFilter,
            // 개수 필터가 꺼지면(DISABLED) 숏폼/롱폼 가리지 않고 전체 분석을 위해 강제 true
            enabled: useGlobalCountFilter ? useShorts : true
          },
          {
            target: longsVal,
            period: period,
            useDateFilter: useDateFilter,
            useCountFilter: useGlobalCountFilter,
            // 개수 필터가 꺼지면(DISABLED) 숏폼/롱폼 가리지 않고 전체 분석을 위해 강제 true
            enabled: useGlobalCountFilter ? useLongs : true
          }
        );
        setChannelResults(prev => {
          const next = [...prev];
          next[i] = {
            ...next[i],
            channelId: info.id,
            channelName: info.title,
            thumbnail: info.thumbnail,
            subscriberCount: info.subscriberCount,
            avgShortsViews: stats.avgShortsViews,
            medianShortsViews: stats.medianShortsViews,
            shortsCountFound: stats.shortsCount,
            avgLongViews: stats.avgLongViews,
            medianLongViews: stats.medianLongViews,
            longCountFound: stats.longCount,
            avgTotalViews: stats.avgTotalViews,
            medianTotalViews: stats.medianTotalViews,
            totalCountFound: stats.totalCount,
            avgLikes: stats.avgLikes,
            medianLikes: stats.medianLikes,
            avgComments: stats.avgComments,
            medianComments: stats.medianComments,
            avgShortsLikes: stats.avgShortsLikes,
            medianShortsLikes: stats.medianShortsLikes,
            avgLongLikes: stats.avgLongLikes,
            medianLongLikes: stats.medianLongLikes,
            avgShortsComments: stats.avgShortsComments,
            medianShortsComments: stats.medianShortsComments,
            avgLongComments: stats.avgLongComments,
            medianLongComments: stats.medianLongComments,
            shortsList: stats.shortsList,
            longsList: stats.longsList,
            liveList: stats.liveList,
            status: 'completed'
          };
          return next;
        });
      } catch (err: any) {
        const msg = err.message || '데이터를 가져오지 못했습니다.';
        console.error('Channel analysis error:', err);
        addSystemLog('error', 'error', `채널 분석 오류: ${msg}`, { location: 'YouTube 채널 분석', channelId: inputs[i] });
        setChannelResults(prev => { const next = [...prev]; next[i] = { ...next[i], status: 'error', error: msg }; return next; });
      }
    }
    setIsProcessing(false);
  };

  // ── 로컬 스크래퍼 Queue 핸들러 ──────────────────────────────────────────────

  const setScraperDatesByPeriod = (p: AnalysisPeriod) => {
    const [start, end] = getDateRange(p);
    setScraperStartDate(start);
    setScraperEndDate(end);
  };

  const handleScraperRequest = async () => {
    const handles = scraperHandles.split('\n').map(h => h.trim()).filter(Boolean);
    if (!handles.length) {
      alert('스크래핑할 채널 핸들을 입력하세요. 예: @채널핸들');
      return;
    }
    setScraperJobStatus('submitting');

    // 백엔드 API 우선 사용 (yt-dlp 기반, 브라우저 불필요)
    if (isBackendAvailable()) {
      try {
        const results: ChannelResult[] = [];
        for (const handle of handles) {
          const result = await backendScrapeChannel(handle, {
            shortsTarget: Number(targetShorts) || 30,
            longsTarget: Number(targetLong) || 10,
            useDateFilter: scraperUseDateFilter,
            period: period,
          });
          results.push(result as ChannelResult);
        }
        setScraperResults(results);
        setScraperJobStatus('done');
        setActiveTab('dashboard');
        setDashboardSubTab('scraper');
        return;
      } catch (e: any) {
        console.error('Backend API 오류, GitHub 큐로 폴백:', e.message);
        addSystemLog('error', 'error', `스크래퍼 Backend API 오류: ${e.message}`, { location: 'YouTube 채널 분석 (Backend API)' });
      }
    }

    // 폴백: GitHub 큐 방식 (로컬 서버 필요)
    const opts: { headless: boolean; scrolls: number; start?: string; end?: string } = { headless: true, scrolls: 10 };
    if (scraperUseDateFilter) {
      opts.start = scraperStartDate;
      opts.end   = scraperEndDate;
    }
    const result = await submitScrapeRequest(handles, 'channel', opts);
    if (!result) {
      setScraperJobStatus('error');
      return;
    }
    setScraperJobId(result.requestId);
    setScraperJobStatus('pending');
  };

  const loadScraperResults = async () => {
    setScraperResultsLoading(true);
    const results = await getAllChannelResults();
    setScraperResults((results as ChannelResult[]).filter(Boolean));
    setScraperResultsLoading(false);
  };

  // 큐 파일 폴링: pending → done 감지
  useEffect(() => {
    if (!scraperJobId) return;
    let isActive = true;
    const interval = setInterval(async () => {
      if (!isActive) return;
      const status = await checkQueueStatus(scraperJobId);
      if (status === 'done' && isActive) {
        setScraperJobStatus('done');
        await loadScraperResults();
        setActiveTab('dashboard');
        setDashboardSubTab('scraper');
      } else if (status === 'error' && isActive) {
        setScraperJobStatus('error');
      }
    }, 10000);
    return () => { isActive = false; clearInterval(interval); };
  }, [scraperJobId]);

  // 스크래퍼 대시보드 탭 진입 시 결과 로드
  useEffect(() => {
    if (activeTab === 'dashboard' && dashboardSubTab === 'scraper' && scraperResults.length === 0) {
      loadScraperResults();
    }
  }, [activeTab, dashboardSubTab, scraperResults.length]);

  // ── Instagram 핸들러 ────────────────────────────────────────────────────────
  const addIgItem = () => {
    let v = igDraft.trim();
    if (!v) return;
    // 크리에이터 이름과 일치하면 등록된 Instagram username으로 치환
    const creator = findCreatorByName(v);
    if (creator?.instagramUsername) {
      v = creator.instagramUsername;
    } else {
      // Instagram URL에서 username 추출 (예: https://www.instagram.com/haebom_m)
      const urlMatch = v.match(/instagram\.com\/([^/?#\s]+)/);
      if (urlMatch) v = urlMatch[1];
      v = v.replace(/^@/, '').replace(/\/$/, '');
    }
    if (!v) return;
    setIgInput(prev => prev ? prev + '\n' + v : v);
    setIgDraft('');
  };
  const removeIgItem = (idx: number) => setIgInput(igList.filter((_, i) => i !== idx).join('\n'));
  const clearIgList = () => setIgInput('');

  const handleIgRequest = async () => {
    if (!igList.length) {
      alert('수집할 Instagram 계정을 입력하세요.');
      return;
    }

    // ── 1순위: 크롬 확장(테스트) — 내 크롬의 로그인 세션으로 수집 ──
    if (socialExtReady) {
      setIgJobStatus('submitting');
      setIgProgressMsg('');
      try {
        const results = await fetchInstagramViaExtension(igList, igAmount, p => { if (p.message) setIgProgressMsg(p.message); });
        setIgResults(results);
        const failed = results.filter(r => r.error);
        if (failed.length) addSystemLog('error', 'error', `Instagram 수집 실패: ${failed.map(r => `${r.username}: ${r.error}`).join('; ')}`, { location: 'Instagram 릴스 분석(확장)' });
        if (failed.length === results.length && results.length) { setIgProgressMsg(failed[0].error || ''); setIgJobStatus('error'); }
        else setIgJobStatus('done');
      } catch (e: any) {
        addSystemLog('error', 'error', `Instagram 수집 오류(확장): ${e?.message ?? String(e)}`, { location: 'Instagram 릴스 분석(확장)', os: navigator.platform });
        setIgProgressMsg(e?.message ?? String(e));
        setIgJobStatus('error');
      }
      return;
    }

    // ── 로컬 에이전트(port 8003) 직접 호출 — softc_server.py와 동일한 패턴 ──
    if (igLocalRunning) {
      setIgJobStatus('submitting');
      try {
        const results = await fetchInstagramReelsLocal(igList, igAmount, INSTAGRAM_AGENT_URL, igHeadless);
        setIgResults(results);
        setIgJobStatus('done');
        const zeroResults = results.filter(r => r.reelCount === 0 || r.avgViews === 0);
        if (zeroResults.length > 0) {
          addSystemLog('error', 'error', `Instagram 수집 결과 0건: ${zeroResults.map(r => r.username).join(', ')}`, { location: 'Instagram 릴스 분석', accounts: zeroResults.map(r => r.username) });
        }
      } catch (e: any) {
        console.error('Instagram 로컬 에이전트 오류:', e);
        addSystemLog('error', 'error', `Instagram 수집 오류: ${e?.message ?? String(e)}`, { location: 'Instagram 릴스 분석', os: navigator.platform });
        setIgJobStatus('error');
      }
      return;
    }

    // ── 폴백: GitHub 큐 방식 ─────────────────────────────────────────────
    setIgJobStatus('submitting');
    const result = await submitInstagramRequest(igList, igAmount);
    if (!result) {
      setIgJobStatus('error');
      return;
    }
    setIgJobId(result.requestId);
    setIgJobStatus('pending');
  };

  const loadIgResults = async () => {
    setIgResultsLoading(true);
    const results = await getAllInstagramResults();
    setIgResults(results);
    setIgResultsLoading(false);
  };

  // Instagram 큐 폴링
  useEffect(() => {
    if (!igJobId) return;
    let isActive = true;
    const interval = setInterval(async () => {
      if (!isActive) return;
      const status = await checkInstagramQueueStatus(igJobId);
      if (status === 'done' && isActive) {
        setIgJobStatus('done');
        await loadIgResults();
      } else if (status === 'error' && isActive) {
        setIgJobStatus('error');
      }
    }, 10000);
    return () => { isActive = false; clearInterval(interval); };
  }, [igJobId]);

  // ── TikTok 핸들러 ────────────────────────────────────────────────────────
  const tkList = tkInput.split('\n').map(s => s.trim()).filter(Boolean);
  const addTkItem = () => {
    let v = tkDraft.trim();
    if (!v) return;
    // 크리에이터 이름과 일치하면 등록된 TikTok username으로 치환
    const creator = findCreatorByName(v);
    if (creator?.tiktokUsername) {
      v = creator.tiktokUsername;
    } else {
      // TikTok URL 전체 입력 지원: https://www.tiktok.com/@haebom_ → haebom_
      const urlMatch = v.match(/tiktok\.com\/@?([^/?#\s]+)/);
      if (urlMatch) v = urlMatch[1];
      v = v.replace(/^@/, '');
    }
    if (!v) return;
    setTkInput(prev => prev ? prev + '\n' + v : v);
    setTkDraft('');
  };
  const removeTkItem = (idx: number) => setTkInput(tkList.filter((_, i) => i !== idx).join('\n'));
  const clearTkList = () => setTkInput('');

  const handleTkRequest = async () => {
    if (!tkList.length) {
      alert('수집할 TikTok 계정을 입력하세요.');
      return;
    }

    // ── 1순위: 크롬 확장(테스트) ──
    if (socialExtReady) {
      setTkJobStatus('submitting');
      setTkProgressMsg('');
      try {
        const results = await fetchTikTokViaExtension(tkList, tkAmount, p => { if (p.message) setTkProgressMsg(p.message); });
        setTkResults(results);
        const failed = results.filter(r => r.status === 'error');
        if (failed.length) addSystemLog('error', 'error', `TikTok 수집 실패: ${failed.map(r => `${r.username}: ${r.error}`).join('; ')}`, { location: 'TikTok 분석(확장)' });
        if (failed.length === results.length && results.length) { setTkProgressMsg(failed[0].error || ''); setTkJobStatus('error'); }
        else setTkJobStatus('done');
      } catch (e: any) {
        addSystemLog('error', 'error', `TikTok 수집 오류(확장): ${e?.message ?? String(e)}`, { location: 'TikTok 분석(확장)', os: navigator.platform });
        setTkProgressMsg(e?.message ?? String(e));
        setTkJobStatus('error');
      }
      return;
    }

    if (!tkAgentReady) {
      alert(igLocalRunning
        ? '에이전트 업데이트가 필요합니다. 로컬 에이전트를 최신 버전으로 재설치하세요.'
        : 'TikTok 수집은 로컬 에이전트가 필요합니다. 에이전트를 설치하세요.');
      return;
    }

    setTkJobStatus('submitting');
    try {
      const results = await fetchTikTokVideosLocal(tkList, tkAmount, INSTAGRAM_AGENT_URL, tkHeadless);
      setTkResults(results);
      setTkJobStatus('done');
      const zeroResults = results.filter(r => r.videoCount === 0 || r.avgViews === 0);
      if (zeroResults.length > 0) {
        addSystemLog('error', 'error', `TikTok 수집 결과 0건: ${zeroResults.map(r => r.username).join(', ')}`, { location: 'TikTok 분석', accounts: zeroResults.map(r => r.username) });
      }
    } catch (e: any) {
      console.error('TikTok 로컬 에이전트 오류:', e.message);
      addSystemLog('error', 'error', `TikTok 수집 오류: ${e?.message ?? String(e)}`, { location: 'TikTok 분석', os: navigator.platform });
      setTkJobStatus('error');
    }
  };

  // ── 라이브 지표 핸들러 ────────────────────────────────────────────────────
  const liveList = liveInput.split('\n').map(s => s.trim()).filter(Boolean);

  const addLiveItem = () => {
    const raw = liveDraft.trim();
    if (!raw) return;
    // 크리에이터 이름과 일치하면 등록된 라이브 지표 ID로 치환
    const creator = findCreatorByName(raw);
    const ids = creator && (creator.liveMetricsIds ?? []).length > 0
      ? creator.liveMetricsIds.map(s => parseLiveUrl(s)).filter(Boolean)
      : [parseLiveUrl(raw)].filter(Boolean);
    if (ids.length === 0) return;
    setLiveInput(prev => { const add = ids.join('\n'); return prev ? prev + '\n' + add : add; });
    setLiveDraft('');
  };
  const removeLiveItem = (idx: number) => setLiveInput(liveList.filter((_, i) => i !== idx).join('\n'));
  const clearLiveList = () => setLiveInput('');

  const handleLiveRequest = async () => {
    if (!liveList.length) {
      alert('수집할 크리에이터 ID를 입력하세요.');
      return;
    }
    if (!softcExtVersion && !isBackendAvailable()) {
      alert('라이브 지표 수집은 클라우드 백엔드가 필요합니다.');
      return;
    }
    setLiveJobStatus('submitting');
    setLiveErrorMsg('');
    setLiveProgressMsg('');
    setLiveApiCaptures([]);
    try {
      const creators = liveList.map(id => {
        if (id.includes(':')) {
          const [plat, cid] = id.split(':', 2);
          return { platform: plat.trim().toLowerCase(), creatorId: cid.trim() };
        }
        return { platform: livePlatform, creatorId: id };
      });

      let results: LiveCreatorResult[];

      // 우선순위: SoftC 크롬 확장(테스트) > SoftC(8002) > tubemetric-agent(8001) > 에러
      if (softcExtVersion) {
        // 사용자의 실제 크롬에서 수집 → Vercel 보안 검문소를 평소 브라우징처럼 통과
        const ext = await fetchSoftcStreamsViaExtension(
          creators, liveStartDate, liveEndDate, [],
          p => { if (p.message) setLiveProgressMsg(p.message); },
        );
        results = ext.results;
        setLiveApiCaptures(ext.apiCaptures);
      } else if (softcLocalRunning) {
        // SoftC: headless=False · undetected_chromedriver (bot 감지 우회 최강)
        results = await fetchSoftcStreams(creators, liveStartDate, liveEndDate, [], SOFTC_AGENT_URL);
      } else if (localAgentRunning) {
        // tubemetric-agent: Playwright + 설치된 Chrome (all-in-one 인스톨러 포함)
        results = await fetchLiveStreams(creators, liveStartDate, liveEndDate, [], LOCAL_AGENT_URL);
      } else {
        setLiveErrorMsg('로컬 에이전트가 실행 중이지 않습니다. 로컬 에이전트 설치 탭에서 설치 후 다시 시도하세요.');
        setLiveJobStatus('error');
        return;
      }

      setLiveResults(results);
      const errors = results.filter((r: any) => r.status === 'error');
      if (errors.length > 0) {
        const msg = errors.map((r: any) => `${r.creatorId}: ${r.error}`).join('; ');
        addSystemLog('error', 'error', `라이브 지표 수집 실패: ${msg}`, { location: '라이브 지표 분석', failedCreators: errors.map((r: any) => r.creatorId), os: navigator.platform });
        if (errors.length === results.length) {
          setLiveErrorMsg(msg);
          setLiveJobStatus('error');
        } else {
          setLiveJobStatus('done');
        }
      } else {
        setLiveJobStatus('done');
      }
    } catch (e: any) {
      const msg = e?.response?.data?.detail || e?.message || String(e);
      console.error('라이브 지표 오류:', msg);
      addSystemLog('error', 'error', `라이브 지표 수집 오류: ${msg}`, { location: '라이브 지표 분석', os: navigator.platform });
      setLiveErrorMsg(msg);
      setLiveJobStatus('error');
    }
  };

  // ── 관계도 (overlap) 기본 periodStart — 이번 주 월요일 / 이번 달 1일 ──
  const defaultPeriodStart = (p: RelPeriod): string => {
    const now = new Date();
    if (p === 'month') return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const d = new Date(now);
    const day = (d.getDay() + 6) % 7; // 월요일=0
    d.setDate(d.getDate() - day);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  // ── 관계도 (채팅 참여자 overlap) 수집 — softc.one 데이터 그대로 (월간 고정) ──
  const handleOverlapRequest = async () => {
    const rawInput = ovInput.trim();
    if (!rawInput) {
      setOvError('채널 ID 또는 softc.one URL을 입력하세요.');
      setOvStatus('error');
      return;
    }

    // 사용 가능한 수집 엔진을 우선순위대로 나열하고, 실패 시 다음으로 폴백한다.
    //   SoftC(8002 · undetected_chromedriver) > 라이브 지표 에이전트(8001 · Playwright) > 클라우드
    // (예: 구버전 SoftC 에이전트에 overlap 엔드포인트가 없으면 8001/클라우드로 자동 폴백)
    const candidates: { base?: string; label: string }[] = [];
    if (softcLocalRunning) candidates.push({ base: SOFTC_AGENT_URL, label: 'SoftC 에이전트(8002·undetected)' });
    if (localAgentRunning) candidates.push({ base: LOCAL_AGENT_URL, label: '라이브 지표 에이전트(8001·Playwright)' });
    if (isBackendAvailable()) candidates.push({ base: undefined, label: '클라우드 백엔드' });
    if (candidates.length === 0) {
      setOvError('관계도 수집은 SoftC 에이전트(8002) 또는 라이브 지표 에이전트(8001), 혹은 클라우드 백엔드가 필요합니다.');
      setOvStatus('error');
      return;
    }

    // 입력에서 platform / creatorId 추출
    let platform: string = ovPlatform;
    let creatorId = rawInput;
    const urlMatch = rawInput.match(/softc\.one\/channel\/([^/]+)\/([^/?#\s]+)/);
    if (urlMatch) {
      const rawPlat = urlMatch[1];
      platform = rawPlat === 'naverchzzk' ? 'chzzk' : rawPlat === 'afreeca' ? 'soop' : rawPlat;
      creatorId = urlMatch[2];
    } else if (rawInput.includes(':')) {
      const [p, c] = rawInput.split(':', 2);
      platform = p.trim().toLowerCase();
      creatorId = c.trim();
    }

    const periodStart = ovPeriodStart || defaultPeriodStart('month');
    setOvStatus('loading');
    setOvError('');

    let lastErr = '';
    for (let i = 0; i < candidates.length; i++) {
      const { base, label } = candidates[i];
      try {
        const result = await fetchOverlapGraph(platform, creatorId, 'month', periodStart, base);
        if (result.status === 'error') {
          lastErr = result.error || '관계도 수집에 실패했습니다.';
          addSystemLog('warn', 'error', `관계도 수집 실패(${label}): ${lastErr}`, { location: '관계도', creatorId, os: navigator.platform });
          continue; // 다음 엔진으로 폴백
        }
        setOvResult(result);
        setRelView({ scale: 1, tx: 0, ty: 0 });
        setRelPos({}); setRelSelected(null); setRelFocus(null);
        setRelSort({ key: 'strength', dir: 'desc' });
        setOvStatus('done');
        return;
      } catch (e: any) {
        lastErr = e?.response?.data?.detail || e?.message || String(e);
        console.error(`관계도 오류(${label}):`, lastErr);
        addSystemLog('warn', 'error', `관계도 수집 오류(${label}): ${lastErr}`, { location: '관계도', os: navigator.platform });
        // 계속 다음 후보로 폴백
      }
    }
    setOvError(`관계도를 수집하지 못했습니다. ${lastErr}`.trim());
    setOvStatus('error');
  };

  const handleAdStart = async () => {
    const inputs = adChannelInput.split('\n').map(s => s.trim()).filter(s => s.length > 0);
    if (inputs.length === 0) {
      alert('분석할 채널을 입력해주세요.');
      return;
    }

    setIsProcessing(true);
    setShowAdResults(true);
    setAdResultTab('table');
    setDashboardSubTab('ad');

    const [computedStart, computedEnd] = adUseDateFilter ? getDateRange(adPeriod) : ['2005-01-01', new Date().toISOString().split('T')[0]];

    setAdResults(inputs.map(input => ({
      channelId: input, channelName: '광고 판별 중...', thumbnail: '', adVideos: [],
      totalAdCount: 0, totalVideoCount: 0, adRatio: 0,
      totalViews: 0, avgViews: 0, avgAdViews: 0, avgLikes: 0, avgComments: 0, status: 'pending'
    })));

    for (let i = 0; i < inputs.length; i++) {
      const input = inputs[i];
      setAdResults(prev => { const next = [...prev]; next[i] = { ...next[i], status: 'processing' }; return next; });
      try {
        const info = await getChannelInfo(input);
        const ads = await analyzeAdVideos(info.uploadsPlaylistId, new Date(computedStart), new Date(computedEnd));
        const { totalViews, totalLikes, totalComments } = ads.reduce(
          (acc, v) => ({ totalViews: acc.totalViews + v.viewCount, totalLikes: acc.totalLikes + v.likeCount, totalComments: acc.totalComments + v.commentCount }),
          { totalViews: 0, totalLikes: 0, totalComments: 0 }
        );
        const totalVideoCount = parseInt(info.videoCount ?? '0', 10) || ads.length;
        const adRatio = totalVideoCount > 0 ? Math.round((ads.length / totalVideoCount) * 1000) / 10 : 0;
        const avgAdViews = ads.length ? Math.round(totalViews / ads.length) : 0;
        setAdResults(prev => {
          const next = [...prev];
          next[i] = {
            ...next[i], channelId: info.id, channelName: info.title, thumbnail: info.thumbnail, adVideos: ads,
            totalAdCount: ads.length, totalVideoCount, adRatio, totalViews, avgAdViews,
            avgViews: avgAdViews,
            avgLikes: ads.length ? Math.round(totalLikes / ads.length) : 0,
            avgComments: ads.length ? Math.round(totalComments / ads.length) : 0,
            status: 'completed'
          };
          return next;
        });
      } catch (err: any) {
        addSystemLog('error', 'error', `광고 분석 오류: ${err.message}`, { location: '광고 영상 분석', channelId: inputs[i], os: navigator.platform });
        setAdResults(prev => { const next = [...prev]; next[i] = { ...next[i], status: 'error', error: err.message }; return next; });
      }
    }
    setIsProcessing(false);
  };

  const handleVideoStart = async () => {
    const lines = videoInput.split('\n').filter(l => l.trim().length > 0);
    const videoIds: string[] = Array.from(new Set<string>(lines.map(extractVideoId))).filter(id => id.length === 11);

    if (videoIds.length === 0) {
      alert('분석할 올바른 형식의 영상 ID 또는 URL을 입력해주세요.');
      return;
    }

    setIsProcessing(true);
    setShowVideoResults(true);
    setVideoResultTab('table');
    setDashboardSubTab('video');
    setVideoResults(videoIds.map(id => ({
      videoId: id, title: '로딩 중...', channelTitle: '', thumbnail: '', viewCount: 0, likeCount: 0, commentCount: 0, topComments: [], duration: '', isShort: false, status: 'processing'
    })));

    try {
      const chunkSize = 10;
      for (let i = 0; i < videoIds.length; i += chunkSize) {
        const chunk = videoIds.slice(i, i + chunkSize);
        const fetched = await fetchVideosByIds(chunk);
        
        const fetchedMap = new Map(fetched.map(f => [f.videoId, f]));
        setVideoResults(prev => prev.map(p => {
          const match = fetchedMap.get(p.videoId);
          return match ?? (p.status === 'processing' ? { ...p, status: 'error', error: '정보 없음' } : p);
        }));
      }
    } catch (err: any) {
      console.error('Video analysis error:', err);
      addSystemLog('error', 'error', `영상 분석 오류: ${err.message}`, { location: 'YouTube 영상 분석', os: navigator.platform });
      alert(`영상 분석 중 오류: ${err.message}`);
    }
    setIsProcessing(false);
  };

  const handleDownloadExcel = () => {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const wb = XLSX.utils.book_new();

    if (dashboardSubTab === 'channel') {
      // 숏폼 → 롱폼 → 통합 순으로, 각 블록은 [개수 · 조회수 · 좋아요 · 댓글]의 평균/중앙값으로 일관되게 정렬
      const summaryData = channelResults.map((r) => ({
        '채널명': r.channelName,
        '채널 ID': r.channelId,
        '채널 링크': `https://www.youtube.com/channel/${r.channelId}`,
        '구독자 수': parseInt(r.subscriberCount, 10) || 0,
        '상태': r.status === 'completed' ? '완료' : r.status === 'error' ? `오류: ${r.error}` : '대기',

        '[숏폼] 분석 개수': r.shortsCountFound,
        '[숏폼] 조회수 평균': r.avgShortsViews,
        '[숏폼] 조회수 중앙값': r.medianShortsViews ?? 0,
        '[숏폼] 좋아요 평균': r.avgShortsLikes ?? 0,
        '[숏폼] 좋아요 중앙값': r.medianShortsLikes ?? 0,
        '[숏폼] 댓글 평균': r.avgShortsComments ?? 0,
        '[숏폼] 댓글 중앙값': r.medianShortsComments ?? 0,

        '[롱폼] 분석 개수': r.longCountFound,
        '[롱폼] 조회수 평균': r.avgLongViews,
        '[롱폼] 조회수 중앙값': r.medianLongViews ?? 0,
        '[롱폼] 좋아요 평균': r.avgLongLikes ?? 0,
        '[롱폼] 좋아요 중앙값': r.medianLongLikes ?? 0,
        '[롱폼] 댓글 평균': r.avgLongComments ?? 0,
        '[롱폼] 댓글 중앙값': r.medianLongComments ?? 0,

        '[통합] 분석 개수': r.totalCountFound,
        '[통합] 조회수 평균': r.avgTotalViews,
        '[통합] 조회수 중앙값': r.medianTotalViews ?? 0,
        '[통합] 좋아요 평균': r.avgLikes ?? 0,
        '[통합] 좋아요 중앙값': r.medianLikes ?? 0,
        '[통합] 댓글 평균': r.avgComments ?? 0,
        '[통합] 댓글 중앙값': r.medianComments ?? 0,
      }));
      const wsSummary = XLSX.utils.json_to_sheet(summaryData);
      XLSX.utils.book_append_sheet(wb, wsSummary, '채널 요약');

      channelResults.forEach((r) => {
        if (r.status === 'completed') {
          const videoData = [...r.shortsList, ...r.longsList].map(v => ({
            '영상 링크': v.isShort ? `https://youtube.com/shorts/${v.id}` : `https://youtu.be/${v.id}`,
            '영상 제목': v.title,
            '영상 ID': v.id,
            '유형': v.isShort ? '쇼츠' : '롱폼',
            '조회수': v.viewCount,
            '좋아요수': v.likeCount ?? 0,
            '댓글수': v.commentCount ?? 0,
            '게시일': new Date(v.publishedAt).toLocaleDateString()
          }));

          if (videoData.length > 0) {
            const wsChannel = XLSX.utils.json_to_sheet(videoData);
            let sheetName = r.channelName.replace(/[\\/*?:[\]]/g, '').substring(0, 31);
            if (wb.SheetNames.includes(sheetName)) {
              sheetName = (r.channelName.substring(0, 20) + '_' + r.channelId.substring(0, 5)).replace(/[\\/*?:[\]]/g, '');
            }
            XLSX.utils.book_append_sheet(wb, wsChannel, sheetName || r.channelId);
          }
        }
      });

      XLSX.writeFile(wb, `TubeMetric_Report_${timestamp}.xlsx`);
    } else {
      const data = videoResults.map((r) => ({
        '영상 링크': r.isShort ? `https://youtube.com/shorts/${r.videoId}` : `https://youtube.com/watch?v=${r.videoId}`,
        '영상 제목': r.title,
        '채널명': r.channelTitle,
        '유형': r.isShort ? '쇼츠' : '롱폼',
        '조회수': r.viewCount,
        '좋아요수': r.likeCount,
        '댓글수': r.commentCount,
        '영상 ID': r.videoId
      }));
      const ws = XLSX.utils.json_to_sheet(data);
      XLSX.utils.book_append_sheet(wb, ws, '영상 데이터');

      const channelCommentsMap: Record<string, any[]> = {};
      videoResults.forEach(v => {
        if (v.status === 'completed' && v.topComments.length > 0) {
          if (!channelCommentsMap[v.channelTitle]) {
            channelCommentsMap[v.channelTitle] = [];
          }
          v.topComments.forEach(c => {
            channelCommentsMap[v.channelTitle].push({
              '영상 제목': v.title,
              '영상 ID': v.videoId,
              '댓글 작성자': c.author,
              '댓글 내용': c.text,
              '댓글 좋아요': c.likeCount,
              '작성일': new Date(c.publishedAt).toLocaleDateString()
            });
          });
        }
      });

      Object.entries(channelCommentsMap).forEach(([channelName, comments]) => {
        const wsComments = XLSX.utils.json_to_sheet(comments);
        let sheetName = channelName.replace(/[\\/*?:[\]]/g, '').substring(0, 31);
        let counter = 1;
        let finalSheetName = sheetName;
        while (wb.SheetNames.includes(finalSheetName)) {
          finalSheetName = `${sheetName.substring(0, 25)}_${counter++}`;
        }
        XLSX.utils.book_append_sheet(wb, wsComments, finalSheetName);
      });

      XLSX.writeFile(wb, `TubeMetric_Video_${timestamp}.xlsx`);
    }
  };

  const handleDownloadLiveExcel = () => {
    if (!liveResults.length) return;
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const wb = XLSX.utils.book_new();

    // ── 시트 1: 전체 요약 ──────────────────────────────────────────────
    const summaryData = liveResults.map(r => ({
      '크리에이터': r.creatorId,
      '플랫폼': r.platform,
      '방송 수': r.streamCount,
      '평균 시청자': r.avgViewers,
      '최고 시청자': r.peakViewers,
      '총 방송시간(시간)': Number((r.totalDurationMin / 60).toFixed(1)),
      '상태': r.status === 'ok' || r.status === 'completed' ? '완료' : (r.error ? `오류: ${r.error}` : r.status),
      '수집일': r.scrapedAt ? new Date(r.scrapedAt).toLocaleString('ko-KR') : '',
    }));
    const wsSummary = XLSX.utils.json_to_sheet(summaryData);
    XLSX.utils.book_append_sheet(wb, wsSummary, '전체 요약');

    // ── 시트 N: 크리에이터별 방송 상세 (Detail) ───────────────────────
    const usedNames = new Set<string>(['전체 요약']);
    liveResults.forEach(r => {
      if (!r.streams || r.streams.length === 0) return;
      const detailData = r.streams.map(s => ({
        '방송 제목': s.title || '(제목 없음)',
        '카테고리': s.category || '',
        '평균 시청자': s.avgViewers,
        '최고 시청자': s.peakViewers,
        '방송시간(분)': s.durationMin,
        '방송시간': s.durationMin ? `${Math.floor(s.durationMin / 60)}h ${s.durationMin % 60}m` : '',
        '날짜': s.date || '',
      }));
      const ws = XLSX.utils.json_to_sheet(detailData);

      // 시트명: 엑셀 제한(31자, 특수문자 불가) + 중복 방지
      let base = `${r.platform}_${r.creatorId}`.replace(/[\\/*?:[\]]/g, '').substring(0, 31);
      let name = base;
      let counter = 1;
      while (usedNames.has(name)) {
        name = `${base.substring(0, 27)}_${counter++}`;
      }
      usedNames.add(name);
      XLSX.utils.book_append_sheet(wb, ws, name || r.creatorId);
    });

    XLSX.writeFile(wb, `TubeMetric_Live_${timestamp}.xlsx`);
  };

  const periodLabels: Record<AnalysisPeriod, string> = {
    '7d': '7일',
    '30d': '30일',
    '90d': '90일',
    'all': '전체'
  };

  if (!isAuthorized) {
    return (
      <div className="min-h-screen bg-[#f2f3f8] text-[#0f0f23] flex items-center justify-center p-6 selection:bg-violet-500/30">
        <div className="w-full max-w-md space-y-10 animate-in fade-in duration-500">
          <div className="text-center space-y-5">
            <div className="inline-flex items-center justify-center bg-violet-600 p-4 rounded-xl shadow-md mb-4">
              <Lock className="text-white w-8 h-8" strokeWidth={2} />
            </div>
            <div className="space-y-2">
              <h1 className="text-3xl font-semibold text-[#0f0f23]">
                Parable TubeMetric
              </h1>
              <p className="text-[#5a5a7a] text-sm">Enter your PIN to continue</p>
            </div>
          </div>

          <form onSubmit={handlePinSubmit} className="space-y-4">
            <div className="relative">
              <input
                type="password"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="PIN Code"
                autoFocus
                className="w-full bg-white border border-[#e0e1ef] rounded-xl py-4 px-6 text-center text-2xl font-medium tracking-[0.4em] text-[#1a1a2e] focus:outline-none focus:border-violet-500/60 focus:ring-2 focus:ring-violet-500/20 transition-all placeholder:text-[#a8a8c0] placeholder:tracking-normal placeholder:text-base"
              />
            </div>
            <button
              type="submit"
              className="w-full bg-violet-600 hover:bg-violet-500 text-white py-4 rounded-lg font-medium text-base transition-all active:scale-95 flex items-center justify-center gap-2"
            >
              Authorize <ChevronRight size={18} />
            </button>
          </form>

          <p className="text-center text-xs text-[#1a1a2e]">Authorized access only</p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen bg-[#f2f3f8] text-[#1a1a2e] flex font-sans overflow-hidden selection:bg-violet-100">

      {/* Modal: Creator 추가/편집 */}
      {creatorForm !== null && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-lg rounded-2xl border border-[#e4e5f0] shadow-xl overflow-hidden flex flex-col">
            <div className="p-5 border-b border-[#e0e1ef] flex items-center justify-between shrink-0">
              <h3 className="text-base font-bold text-[#0f0f23]">
                {creatorForm.id ? '크리에이터 편집' : '새 크리에이터 추가'}
              </h3>
              <button onClick={() => setCreatorForm(null)} className="p-2 hover:bg-[#f0f0f8] rounded-lg transition-colors text-[#5a5a7a]"><X size={16} /></button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 max-h-[70vh]">
              {/* 이름 */}
              <div>
                <label className="block text-[11px] font-semibold text-[#5a5a7a] mb-1.5 flex items-center gap-1.5"><Users size={11} /> 크리에이터명 *</label>
                <input
                  value={creatorForm.name ?? ''}
                  onChange={e => setCreatorForm(p => ({ ...p!, name: e.target.value }))}
                  placeholder="예: 해봄"
                  className="w-full bg-[#f8f8fd] border border-[#e0e1ef] rounded-lg px-3 py-2 text-[13px] text-[#1a1a2e] placeholder:text-[#b0b0c8] focus:outline-none focus:border-violet-400 focus:ring-1 focus:ring-violet-200 transition-colors"
                />
              </div>

              {/* YouTube 채널 (여러 개) */}
              <div>
                <label className="block text-[11px] font-semibold text-[#5a5a7a] mb-1.5 flex items-center gap-1.5"><Youtube size={11} /> YouTube 채널 <span className="text-[#b0b0c8] font-normal">(여러 개 가능)</span></label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {(creatorForm.youtubeChannelIds ?? []).map((v, i) => (
                    <span key={i} className="flex items-center gap-1 bg-violet-50 border border-violet-200 text-violet-700 text-[11px] px-2 py-0.5 rounded-full font-mono">
                      {v}
                      <button type="button" onClick={() => setCreatorForm(p => ({ ...p!, youtubeChannelIds: (p!.youtubeChannelIds ?? []).filter((_, j) => j !== i) }))} className="hover:text-red-500 transition-colors"><X size={10} /></button>
                    </span>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    value={creatorYtDraft}
                    onChange={e => setCreatorYtDraft(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter' && creatorYtDraft.trim()) { setCreatorForm(p => ({ ...p!, youtubeChannelIds: [...(p!.youtubeChannelIds ?? []), creatorYtDraft.trim()] })); setCreatorYtDraft(''); e.preventDefault(); }}}
                    placeholder="UC코드 또는 채널 URL 입력 후 Enter"
                    className="flex-1 bg-[#f8f8fd] border border-[#e0e1ef] rounded-lg px-3 py-2 text-[13px] text-[#1a1a2e] placeholder:text-[#b0b0c8] focus:outline-none focus:border-violet-400 transition-colors font-mono"
                  />
                  <button type="button" onClick={() => { if (creatorYtDraft.trim()) { setCreatorForm(p => ({ ...p!, youtubeChannelIds: [...(p!.youtubeChannelIds ?? []), creatorYtDraft.trim()] })); setCreatorYtDraft(''); }}} className="px-3 py-2 bg-violet-100 hover:bg-violet-200 text-violet-700 rounded-lg text-xs font-medium transition-all"><Plus size={13} /></button>
                </div>
              </div>

              {/* 라이브 지표 ID (여러 개) */}
              <div>
                <label className="block text-[11px] font-semibold text-[#5a5a7a] mb-1.5 flex items-center gap-1.5"><Tv2 size={11} /> 라이브 지표 ID <span className="text-[#b0b0c8] font-normal">(여러 개 가능)</span></label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {(creatorForm.liveMetricsIds ?? []).map((v, i) => (
                    <span key={i} className="flex items-center gap-1 bg-orange-50 border border-orange-200 text-orange-700 text-[11px] px-2 py-0.5 rounded-full font-mono">
                      {v}
                      <button type="button" onClick={() => setCreatorForm(p => ({ ...p!, liveMetricsIds: (p!.liveMetricsIds ?? []).filter((_, j) => j !== i) }))} className="hover:text-red-500 transition-colors"><X size={10} /></button>
                    </span>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    value={creatorLiveDraft}
                    onChange={e => setCreatorLiveDraft(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter' && creatorLiveDraft.trim()) { setCreatorForm(p => ({ ...p!, liveMetricsIds: [...(p!.liveMetricsIds ?? []), creatorLiveDraft.trim()] })); setCreatorLiveDraft(''); e.preventDefault(); }}}
                    placeholder="CHZZK·SOOP URL 또는 chzzk:ID 입력 후 Enter"
                    className="flex-1 bg-[#f8f8fd] border border-[#e0e1ef] rounded-lg px-3 py-2 text-[13px] text-[#1a1a2e] placeholder:text-[#b0b0c8] focus:outline-none focus:border-orange-400 transition-colors font-mono"
                  />
                  <button type="button" onClick={() => { if (creatorLiveDraft.trim()) { setCreatorForm(p => ({ ...p!, liveMetricsIds: [...(p!.liveMetricsIds ?? []), creatorLiveDraft.trim()] })); setCreatorLiveDraft(''); }}} className="px-3 py-2 bg-orange-100 hover:bg-orange-200 text-orange-700 rounded-lg text-xs font-medium transition-all"><Plus size={13} /></button>
                </div>
              </div>

              {/* 소속 구분 */}
              <div>
                <label className="block text-[11px] font-semibold text-[#5a5a7a] mb-1.5">소속</label>
                <div className="flex gap-1.5">
                  {([['parable', '패러블'], ['external', '외부']] as [CreatorAffiliation, string][]).map(([v, label]) => {
                    const on = creatorForm.affiliation === v;
                    return (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setCreatorForm(p => ({ ...p!, affiliation: on ? undefined : v }))}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                          on
                            ? (v === 'parable' ? 'bg-violet-600 border-violet-600 text-white' : 'bg-slate-600 border-slate-600 text-white')
                            : 'bg-[#f8f8fd] border-[#e0e1ef] text-[#5a5a7a] hover:border-violet-300'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Instagram / TikTok / 메모 */}
              <div className="grid grid-cols-2 gap-3">
                {([
                  { key: 'instagramUsername', label: 'Instagram', placeholder: 'URL 또는 @username', icon: Instagram },
                  { key: 'tiktokUsername',    label: 'TikTok',    placeholder: 'URL 또는 @username', icon: Music },
                ] as { key: keyof Creator; label: string; placeholder: string; icon: React.ElementType }[]).map(({ key, label, placeholder, icon: Icon }) => (
                  <div key={key}>
                    <label className="block text-[11px] font-semibold text-[#5a5a7a] mb-1.5 flex items-center gap-1.5"><Icon size={11} /> {label}</label>
                    <input
                      value={(creatorForm[key] as string) ?? ''}
                      onChange={e => setCreatorForm(p => ({ ...p!, [key]: e.target.value }))}
                      placeholder={placeholder}
                      className="w-full bg-[#f8f8fd] border border-[#e0e1ef] rounded-lg px-3 py-2 text-[13px] text-[#1a1a2e] placeholder:text-[#b0b0c8] focus:outline-none focus:border-violet-400 focus:ring-1 focus:ring-violet-200 transition-colors"
                    />
                  </div>
                ))}
                <div className="col-span-2">
                  <label className="block text-[11px] font-semibold text-[#5a5a7a] mb-1.5 flex items-center gap-1.5"><MessageSquare size={11} /> 메모</label>
                  <input
                    value={creatorForm.memo ?? ''}
                    onChange={e => setCreatorForm(p => ({ ...p!, memo: e.target.value }))}
                    placeholder="추가 메모 (선택)"
                    className="w-full bg-[#f8f8fd] border border-[#e0e1ef] rounded-lg px-3 py-2 text-[13px] text-[#1a1a2e] placeholder:text-[#b0b0c8] focus:outline-none focus:border-violet-400 focus:ring-1 focus:ring-violet-200 transition-colors"
                  />
                </div>
              </div>
            </div>
            <div className="p-5 border-t border-[#e0e1ef] flex items-center gap-2">
              <button
                onClick={() => upsertCreator(creatorForm)}
                disabled={!(creatorForm.name ?? '').trim()}
                className="flex items-center gap-1.5 px-4 py-2 bg-violet-600 hover:bg-violet-700 disabled:opacity-40 text-white rounded-lg text-sm font-medium transition-all active:scale-95"
              >
                <Save size={13} /> 저장
              </button>
              <button
                onClick={() => setCreatorForm(null)}
                className="px-4 py-2 bg-[#f0f0f8] hover:bg-[#e8e8f4] text-[#5a5a7a] rounded-lg text-sm font-medium transition-all"
              >
                취소
              </button>
              <div className="ml-auto flex items-center gap-1.5 text-[11px] text-[#a0a0b8]">
                {isFirebaseConfigured() ? <><span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" /> Firebase에 저장됩니다</> : <><span className="w-1.5 h-1.5 rounded-full bg-yellow-400 inline-block" /> 로컬에 저장됩니다</>}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Instagram User Details */}
      {selectedIgUser && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-4xl max-h-[85vh] rounded-2xl border border-[#e4e5f0] shadow-sm overflow-hidden flex flex-col shadow-md">
            <div className="p-5 border-b border-[#e0e1ef] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-gradient-to-br from-pink-500 to-violet-600 flex items-center justify-center shrink-0">
                  <span className="text-white text-sm font-bold">{selectedIgUser.username[0]?.toUpperCase()}</span>
                </div>
                <div>
                  <div className="text-base font-semibold text-[#0f0f23]">@{selectedIgUser.username}</div>
                  <div className="text-[13px] text-[#5a5a7a] mt-1 flex items-center gap-3">
                    <span>릴스 {selectedIgUser.reelCount}개</span>
                    <span>평균 조회수 <span className="text-pink-600 font-medium">{selectedIgUser.avgViews.toLocaleString()}</span></span>
                    <span>평균 좋아요 <span className="text-violet-600 font-medium">{selectedIgUser.avgLikes.toLocaleString()}</span></span>
                    <span>평균 댓글 <span className="text-[#5a5a7a] font-medium">{selectedIgUser.avgComments.toLocaleString()}</span></span>
                  </div>
                </div>
              </div>
              <button onClick={() => setSelectedIgUser(null)} className="p-2 hover:bg-[#f0f0f8] rounded-lg transition-colors text-[#5a5a7a] hover:text-[#1a1a2e]"><X size={18} /></button>
            </div>
            <div className="overflow-y-auto flex-1">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[#f4f5fb] text-[#5a5a7a] text-[11px] sticky top-0 z-10">
                  <tr>
                    <th className="px-5 py-3.5 font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Reel</th>
                    <th className="px-5 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Views</th>
                    <th className="px-5 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Likes</th>
                    <th className="px-5 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Comments</th>
                    <th className="px-5 py-3 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Date</th>
                    <th className="px-5 py-3 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Link</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ececf5]">
                  {selectedIgUser.reels.map((reel, i) => (
                    <tr key={reel.media_pk || i} className="hover:bg-[#f5f5fc] transition-colors">
                      <td className="px-5 py-3">
                        <span className="text-xs text-[#1a1a2e] line-clamp-2 max-w-[300px]">{reel.caption_text || '—'}</span>
                      </td>
                      <td className="px-5 py-3 text-right text-sm font-semibold text-pink-600 tabular-nums">{reel.view_count.toLocaleString()}</td>
                      <td className="px-5 py-3.5 text-right text-[13px] text-violet-600 tabular-nums">{reel.like_count.toLocaleString()}</td>
                      <td className="px-5 py-3.5 text-right text-[13px] text-[#1a1a2e] tabular-nums">{reel.comment_count.toLocaleString()}</td>
                      <td className="px-5 py-3.5 text-center text-[13px] text-[#1a1a2e] font-mono">{reel.taken_at ? new Date(reel.taken_at).toLocaleDateString('ko-KR') : '—'}</td>
                      <td className="px-5 py-3 text-center">
                        {reel.url ? (
                          <a href={reel.url} target="_blank" className="p-1.5 bg-[#f0f0f8] hover:bg-pink-600 hover:text-white text-[#1a1a2e] rounded-lg transition-all inline-flex"><ExternalLink size={13} /></a>
                        ) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Live Creator Details */}
      {selectedLiveCreator && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-4xl max-h-[85vh] rounded-2xl border border-[#e4e5f0] shadow-sm overflow-hidden flex flex-col shadow-md">
            <div className="p-5 border-b border-[#e0e1ef] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${selectedLiveCreator.platform === 'CHZZK' ? 'bg-blue-500/20' : 'bg-purple-500/20'}`}>
                  <Tv2 size={18} className={selectedLiveCreator.platform === 'CHZZK' ? 'text-blue-400' : 'text-purple-400'} />
                </div>
                <div>
                  <div className="text-base font-semibold text-[#0f0f23]">{selectedLiveCreator.creatorId}</div>
                  <div className="text-[13px] text-[#5a5a7a] mt-1 flex items-center gap-3">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] ${selectedLiveCreator.platform === 'CHZZK' ? 'bg-blue-500/10 text-blue-400' : 'bg-purple-500/10 text-purple-400'}`}>{selectedLiveCreator.platform}</span>
                    <span>방송 {selectedLiveCreator.streamCount}회</span>
                    <span>평균 <span className="text-orange-600 font-medium">{selectedLiveCreator.avgViewers.toLocaleString()}</span>명</span>
                    <span>최고 <span className="text-red-600 font-medium">{selectedLiveCreator.peakViewers.toLocaleString()}</span>명</span>
                  </div>
                </div>
              </div>
              <button onClick={() => setSelectedLiveCreator(null)} className="p-2 hover:bg-[#f0f0f8] rounded-lg transition-colors text-[#5a5a7a] hover:text-[#1a1a2e]"><X size={18} /></button>
            </div>
            <div className="overflow-y-auto flex-1">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[#f4f5fb] text-[#5a5a7a] text-[11px] sticky top-0 z-10">
                  <tr>
                    <th className="px-5 py-3.5 font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">방송 제목</th>
                    <th className="px-5 py-3 text-center font-medium">카테고리</th>
                    <th className="px-5 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">평균 시청자</th>
                    <th className="px-5 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">최고 시청자</th>
                    <th className="px-5 py-3 text-center font-medium">방송시간</th>
                    <th className="px-5 py-3 text-center font-medium">날짜</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ececf5]">
                  {selectedLiveCreator.streams.map((s, i) => (
                    <tr key={i} className="hover:bg-[#f5f5fc] transition-colors">
                      <td className="px-5 py-3.5 text-[13px] text-[#1a1a2e] max-w-[260px] truncate">{s.title || '(제목 없음)'}</td>
                      <td className="px-5 py-3 text-center">
                        <span className="text-[10px] bg-[#f0f0f8] px-2 py-0.5 rounded text-[#5a5a7a] border border-[#e0e1ef]">{s.category || '—'}</span>
                      </td>
                      <td className="px-5 py-3 text-right text-sm font-semibold text-orange-600 tabular-nums">{s.avgViewers.toLocaleString()}</td>
                      <td className="px-5 py-3.5 text-right text-[13px] text-red-600 tabular-nums font-medium">{s.peakViewers.toLocaleString()}</td>
                      <td className="px-5 py-3.5 text-center text-[13px] text-[#5a5a7a]">{s.durationMin ? `${Math.floor(s.durationMin / 60)}h ${s.durationMin % 60}m` : '—'}</td>
                      <td className="px-5 py-3.5 text-center text-[13px] text-[#5a5a7a] font-mono">{s.date || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal: TikTok User Details */}
      {selectedTkUser && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-4xl max-h-[85vh] rounded-2xl border border-[#e4e5f0] shadow-sm overflow-hidden flex flex-col shadow-md">
            <div className="p-5 border-b border-[#e0e1ef] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-gradient-to-br from-cyan-500 to-pink-500 flex items-center justify-center shrink-0">
                  <span className="text-white text-sm font-bold">{selectedTkUser.username[0]?.toUpperCase()}</span>
                </div>
                <div>
                  <div className="text-base font-semibold text-[#0f0f23]">@{selectedTkUser.username}</div>
                  <div className="text-[13px] text-[#5a5a7a] mt-1 flex items-center gap-3">
                    <span>영상 {selectedTkUser.videoCount}개</span>
                    <span>평균 조회수 <span className="text-cyan-700 font-medium">{selectedTkUser.avgViews.toLocaleString()}</span></span>
                  </div>
                </div>
              </div>
              <button onClick={() => setSelectedTkUser(null)} className="p-2 hover:bg-[#f0f0f8] rounded-lg transition-colors text-[#5a5a7a] hover:text-[#1a1a2e]"><X size={18} /></button>
            </div>
            <div className="overflow-y-auto flex-1">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[#f4f5fb] text-[#5a5a7a] text-[11px] sticky top-0 z-10">
                  <tr>
                    <th className="px-5 py-3.5 font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Video</th>
                    <th className="px-5 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Views</th>
                    <th className="px-5 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Likes</th>
                    <th className="px-5 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Comments</th>
                    <th className="px-5 py-3 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Date</th>
                    <th className="px-5 py-3 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Link</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ececf5]">
                  {selectedTkUser.videos.map((v, i) => (
                    <tr key={v.id || i} className="hover:bg-[#f5f5fc] transition-colors">
                      <td className="px-5 py-3">
                        <span className="text-xs text-[#1a1a2e] line-clamp-2 max-w-[300px]">{v.title || '(제목 없음)'}</span>
                      </td>
                      <td className="px-5 py-3 text-right text-sm font-semibold text-cyan-700 tabular-nums">{v.viewCount.toLocaleString()}</td>
                      <td className="px-5 py-3.5 text-right text-[13px] text-pink-600 tabular-nums">{v.likeCount.toLocaleString()}</td>
                      <td className="px-5 py-3.5 text-right text-[13px] text-[#1a1a2e] tabular-nums">{v.commentCount.toLocaleString()}</td>
                      <td className="px-5 py-3.5 text-center text-[13px] text-[#1a1a2e] font-mono">{v.uploadDate ? `${v.uploadDate.slice(0,4)}-${v.uploadDate.slice(4,6)}-${v.uploadDate.slice(6,8)}` : '—'}</td>
                      <td className="px-5 py-3 text-center">
                        {v.url ? (
                          <a href={v.url} target="_blank" className="p-1.5 bg-[#f0f0f8] hover:bg-cyan-600 hover:text-white text-[#1a1a2e] rounded-lg transition-all inline-flex"><ExternalLink size={13} /></a>
                        ) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Channel Details */}
      {selectedChannel && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-6xl h-[85vh] rounded-2xl border border-[#e4e5f0] shadow-sm overflow-hidden flex flex-col shadow-md animate-in fade-in duration-200">
            <div className="p-6 border-b border-[#e0e1ef] flex items-center justify-between">
              <div className="flex items-center gap-4">
                <div className="relative">
                  <img src={selectedChannel.thumbnail} className="w-12 h-12 rounded-xl border border-[#dddee8] shadow-sm object-cover" alt="" />
                  <div className="absolute -bottom-1 -right-1 bg-violet-600 p-1 rounded-lg border-2 border-[#1a1b23]">
                    <Youtube size={10} className="text-white" />
                  </div>
                </div>
                <div>
                  <h3 className="text-lg font-semibold text-[#0f0f23] flex items-center gap-2">
                    {selectedChannel.channelName}
                    <a href={`https://youtube.com/channel/${selectedChannel.channelId}`} target="_blank" className="text-[#5a5a7a] hover:text-violet-600 transition-all"><ExternalLink size={16} /></a>
                  </h3>
                  <div className="flex items-center gap-3 mt-1">
                    <span className="flex items-center gap-1 text-xs font-medium text-violet-600 bg-violet-500/10 px-2.5 py-0.5 rounded-full">
                      <Users size={11} /> {formatNumber(selectedChannel.subscriberCount)} Subscribers
                    </span>
                    <p className="text-xs text-[#5a5a7a]">Analytics Results</p>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-4">
                <button onClick={() => setSelectedChannel(null)} className="p-2 bg-[#f0f0f8] hover:bg-[#eaeaf4] text-[#1a1a2e] hover:text-[#0f0f23] rounded-lg transition-all">
                  <X size={20} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-8 space-y-10">
              {/* 포맷별(숏폼/롱폼) × 지표(조회수·좋아요·댓글) 요약 매트릭스 */}
              <div>
                <h4 className="text-sm font-semibold text-[#0f0f23] flex items-center gap-2 mb-3">
                  <div className="w-1.5 h-5 bg-violet-500 rounded-full"></div>
                  포맷별 지표 요약 <span className="text-[#5a5a7a] font-normal">(상단 평균 · 하단 중앙값)</span>
                </h4>
                <div className="overflow-hidden rounded-xl border border-[#e4e5f0]">
                  <table className="w-full text-sm">
                    <thead className="bg-[#f4f5fb] text-[11px] text-[#8888a8]">
                      <tr>
                        <th className="text-left px-4 py-2.5 font-semibold uppercase tracking-[0.04em]">지표</th>
                        <th className="text-right px-4 py-2.5 font-bold text-violet-600 border-l border-[#e4e5f0]">숏폼 <span className="text-[#a0a0b8] font-normal">({selectedChannel.shortsList.length})</span></th>
                        <th className="text-right px-4 py-2.5 font-bold text-[#3a3a58] border-l border-[#e4e5f0]">롱폼 <span className="text-[#a0a0b8] font-normal">({selectedChannel.longsList.length})</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f0f0f6]">
                      {([
                        { label: '조회수', Icon: TrendingUp, aS: selectedChannel.avgShortsViews, mS: selectedChannel.medianShortsViews, aL: selectedChannel.avgLongViews, mL: selectedChannel.medianLongViews },
                        { label: '좋아요', Icon: ThumbsUp, aS: selectedChannel.avgShortsLikes, mS: selectedChannel.medianShortsLikes, aL: selectedChannel.avgLongLikes, mL: selectedChannel.medianLongLikes },
                        { label: '댓글', Icon: MessageSquare, aS: selectedChannel.avgShortsComments, mS: selectedChannel.medianShortsComments, aL: selectedChannel.avgLongComments, mL: selectedChannel.medianLongComments },
                      ]).map((row) => (
                        <tr key={row.label} className="hover:bg-[#fafaff]">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1.5 text-[#5a5a7a] font-medium"><row.Icon size={13} className="text-violet-500" />{row.label}</div>
                          </td>
                          <td className="px-4 py-3 text-right border-l border-[#f0f0f6]">
                            <div className="font-semibold text-[#1a1a2e] tabular-nums">{(row.aS ?? 0).toLocaleString()}</div>
                            <div className="text-[10px] text-[#9a9ab2] tabular-nums mt-0.5">{(row.mS ?? 0).toLocaleString()}</div>
                          </td>
                          <td className="px-4 py-3 text-right border-l border-[#f0f0f6]">
                            <div className="font-semibold text-[#1a1a2e] tabular-nums">{(row.aL ?? 0).toLocaleString()}</div>
                            <div className="text-[10px] text-[#9a9ab2] tabular-nums mt-0.5">{(row.mL ?? 0).toLocaleString()}</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
                <div className="space-y-6">
                  <div className="flex items-center justify-between border-b border-[#e0e1ef] pb-3">
                    <h4 className="text-sm font-semibold text-[#0f0f23] flex items-center gap-2">
                      <div className="w-1.5 h-5 bg-violet-500 rounded-full"></div>
                      Shorts <span className="text-[#5a5a7a] font-normal">({selectedChannel.shortsList.length})</span>
                    </h4>
                    <div className="flex items-center gap-5 text-right">
                      <div>
                        <div className="text-xs text-[#5a5a7a] mb-0.5">평균</div>
                        <div className="text-base font-semibold text-violet-600">{selectedChannel.avgShortsViews.toLocaleString()}</div>
                      </div>
                      <div>
                        <div className="text-xs text-[#5a5a7a] mb-0.5">중앙값</div>
                        <div className="text-base font-semibold text-violet-400">{(selectedChannel.medianShortsViews ?? 0).toLocaleString()}</div>
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3">
                    {selectedChannel.shortsList.map((v) => (
                      <div key={v.id} className="bg-[#f0f0f8] p-3 rounded-xl border border-[#e4e5f0] shadow-sm flex items-center gap-4 hover:bg-[#f0f0fa] hover:border-violet-400 transition-all group">
                        <img src={v.thumbnail} className="w-12 h-12 rounded-lg object-cover" alt="" />
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium text-[#1a1a2e] truncate leading-snug group-hover:text-violet-600">{v.title}</div>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-xs text-violet-600 font-medium">{v.viewCount.toLocaleString()} views</span>
                            <span className="text-xs text-[#1a1a2e]">{new Date(v.publishedAt).toLocaleDateString()}</span>
                          </div>
                        </div>
                        <a href={`https://youtube.com/shorts/${v.id}`} target="_blank" className="p-2 bg-[#f0f0f8] text-[#1a1a2e] hover:text-white hover:bg-violet-600 rounded-lg transition-all">
                          <ExternalLink size={14} />
                        </a>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-6">
                  <div className="flex items-center justify-between border-b border-[#e0e1ef] pb-3">
                    <h4 className="text-sm font-semibold text-[#0f0f23] flex items-center gap-2">
                      <div className="w-1.5 h-5 bg-[#3a3a58] rounded-full"></div>
                      Longform <span className="text-[#5a5a7a] font-normal">({selectedChannel.longsList.length})</span>
                    </h4>
                    <div className="flex items-center gap-5 text-right">
                      <div>
                        <div className="text-xs text-[#5a5a7a] mb-0.5">평균</div>
                        <div className="text-base font-semibold text-[#1a1a2e]">{selectedChannel.avgLongViews.toLocaleString()}</div>
                      </div>
                      <div>
                        <div className="text-xs text-[#5a5a7a] mb-0.5">중앙값</div>
                        <div className="text-base font-semibold text-[#5a5a7a]">{(selectedChannel.medianLongViews ?? 0).toLocaleString()}</div>
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3">
                    {selectedChannel.longsList.map((v) => (
                      <div key={v.id} className="bg-[#f0f0f8] p-3 rounded-xl border border-[#e4e5f0] shadow-sm flex items-center gap-4 hover:bg-[#f0f0fa] hover:border-white/20 transition-all group">
                        <img src={v.thumbnail} className="w-20 h-12 rounded-lg object-cover" alt="" />
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium text-[#1a1a2e] truncate leading-snug">{v.title}</div>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-xs text-[#1a1a2e] font-medium">{v.viewCount.toLocaleString()} views</span>
                            <span className="text-xs text-[#1a1a2e]">{new Date(v.publishedAt).toLocaleDateString()}</span>
                          </div>
                        </div>
                        <a href={`https://youtube.com/watch?v=${v.id}`} target="_blank" className="p-2 bg-[#f0f0f8] text-[#1a1a2e] hover:bg-[#eeeffe] hover:text-violet-700 rounded-lg transition-all">
                          <ExternalLink size={14} />
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Ad Analysis Details */}
      {selectedAdResult && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-6xl h-[85vh] rounded-2xl border border-[#e4e5f0] shadow-sm overflow-hidden flex flex-col shadow-md animate-in fade-in duration-200">
            <div className="p-6 border-b border-[#e0e1ef] flex items-center justify-between">
              <div className="flex items-center gap-4">
                <div className="relative">
                  <img src={selectedAdResult.thumbnail} className="w-12 h-12 rounded-xl border border-[#dddee8] shadow-sm object-cover" alt="" />
                </div>
                <div>
                  <h3 className="text-lg font-semibold text-[#0f0f23] flex items-center gap-2">
                    {selectedAdResult.channelName} (광고 분석 결과)
                  </h3>
                  <div className="flex items-center gap-3 mt-1">
                    <span className="flex items-center gap-1 text-xs font-medium text-violet-600 bg-violet-500/10 px-2.5 py-0.5 rounded-full">
                      <Megaphone size={11} /> {selectedAdResult.totalAdCount} Detected Ads
                    </span>
                    <p className="text-xs text-[#5a5a7a]">Ad Detection Details</p>
                  </div>
                </div>
              </div>
              <button onClick={() => setSelectedAdResult(null)} className="p-2 bg-[#f0f0f8] hover:bg-[#eaeaf4] text-[#1a1a2e] hover:text-[#0f0f23] rounded-lg transition-all">
                <X size={20} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-8 space-y-5">
              {selectedAdResult.adVideos.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[#1a1a2e] text-sm">분석된 광고 영상이 없습니다.</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {selectedAdResult.adVideos.map((v) => (
                    <div key={v.id} className="bg-[#f0f0f8] p-5 rounded-xl border border-[#e4e5f0] shadow-sm hover:border-violet-400 transition-all group">
                      <div className="flex gap-4">
                        <img src={v.thumbnail} className={`shrink-0 rounded-lg object-cover ${v.isShort ? 'w-20 h-32' : 'w-28 h-18'}`} alt="" />
                        <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                          <div>
                            <div className="text-sm font-medium text-[#0f0f23] line-clamp-2 leading-snug group-hover:text-violet-600 transition-colors">{v.title}</div>
                            <div className="flex items-center gap-3 mt-2">
                              <span className="text-xs text-[#1a1a2e] flex items-center gap-1"><Eye size={11}/> {v.viewCount.toLocaleString()}</span>
                              <span className="text-xs text-[#5a5a7a] flex items-center gap-1"><ThumbsUp size={11}/> {v.likeCount.toLocaleString()}</span>
                            </div>
                          </div>

                          <div className="mt-3 pt-3 border-t border-[#e0e1ef] space-y-1.5">
                             <div className="text-xs text-[#1a1a2e]">Detection Evidence</div>
                             <div className="flex flex-wrap gap-1.5">
                               {v.detection.evidence.map((ev, idx) => (
                                 <span key={idx} className="text-xs bg-violet-600/10 text-violet-600 px-2 py-0.5 rounded-md flex items-center gap-1">
                                   <ShieldCheck size={10} /> {ev}
                                 </span>
                               ))}
                             </div>
                          </div>
                        </div>
                      </div>
                      <div className="mt-4 flex items-center justify-between">
                         <div className="text-xs text-[#1a1a2e]">Published: {new Date(v.publishedAt).toLocaleDateString()}</div>
                         <a href={v.isShort ? `https://youtube.com/shorts/${v.id}` : `https://youtu.be/${v.id}`} target="_blank" className="bg-[#f0f0f8] hover:bg-violet-600 text-[#1a1a2e] hover:text-white p-2 rounded-lg transition-all">
                           <ExternalLink size={16} />
                         </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Sidebar Navigation */}
      <aside className="w-[220px] bg-white border-r border-[#e4e5f0] flex flex-col shrink-0 hidden xl:flex h-full overflow-hidden">

        {/* ── 로고 ─────────────────────────────────────────────────── */}
        <div className="px-5 py-4 border-b border-[#e4e5f0] shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 flex items-center justify-center shrink-0 shadow-md shadow-violet-200">
              <Youtube className="text-white w-4 h-4" />
            </div>
            <div>
              <div className="text-[14px] font-bold text-[#0f0f23] tracking-tight leading-none">TubeMetric</div>
              <div className="text-[10px] text-[#9090b0] leading-none mt-0.5">by Parable</div>
            </div>
          </div>
        </div>

        {/* ── 네비게이션 ───────────────────────────────────────────── */}
        <nav className="flex-1 px-2.5 py-3 space-y-4 overflow-y-auto">

          {/* ① 설치 — 최상단 */}
          <div>
            <p className="px-2 mb-1 text-[9px] font-bold text-[#b0b0c8] tracking-[0.14em] uppercase">설치</p>
            <div className="space-y-0.5">
              {(() => {
                const isActive = activeTab === 'install';
                return (
                  <button
                    onClick={() => setActiveTab('install')}
                    className={`w-full flex items-center gap-2.5 py-[9px] rounded-lg text-[13px] font-medium transition-all group relative ${
                      isActive ? 'nav-active' : 'px-2.5 text-[#4a4a6a] hover:text-[#1a1a2e] hover:bg-[#f5f5fc]'
                    }`}
                  >
                    <Package2 size={15} className={isActive ? 'text-violet-600' : 'text-[#a0a0b8] group-hover:text-violet-500'} />
                    <span className="flex-1 text-left">로컬 에이전트 설치</span>
                    {(!localAgentRunning || !igLocalRunning) && (
                      <span className="w-1.5 h-1.5 rounded-full bg-orange-400 shrink-0" />
                    )}
                  </button>
                );
              })()}
            </div>
          </div>

          {/* ② 분석 */}
          <div>
            <p className="px-2 mb-1 text-[9px] font-bold text-[#b0b0c8] tracking-[0.14em] uppercase">Analysis</p>
            <div className="space-y-0.5">
              {([
                { id: 'channel-config',   label: '채널 통합 분석',   Icon: TrendingUp,  soon: false },
                { id: 'video-config',     label: '단일 영상 분석',   Icon: Video,       soon: false },
                { id: 'live-config',      label: '라이브 지표 분석', Icon: Tv2,         soon: false },
                { id: 'relationship-config', label: '관계도',       Icon: Share2,      soon: false, isNew: true },
                { id: 'instagram-config', label: 'Instagram 분석',  Icon: Instagram,   soon: false },
                { id: 'tiktok-config',    label: 'TikTok 분석',     Icon: Music,       soon: false },
              ] as { id: TabType; label: string; Icon: React.ElementType; soon: boolean; isNew?: boolean }[]).map(({ id, label, Icon, soon, isNew }) => {
                const isActive = activeTab === id;
                return (
                  <button
                    key={id}
                    onClick={() => !soon && setActiveTab(id)}
                    className={`w-full flex items-center gap-2.5 py-[9px] rounded-lg text-[13px] font-medium transition-all group relative ${
                      isActive
                        ? 'nav-active'
                        : soon
                          ? 'px-2.5 text-[#c8c8d8] cursor-default'
                          : 'px-2.5 text-[#4a4a6a] hover:text-[#1a1a2e] hover:bg-[#f5f5fc]'
                    }`}
                  >
                    <span className="relative inline-flex">
                      <Icon size={15} className={isActive ? 'text-violet-600' : 'text-[#a0a0b8] group-hover:text-violet-500'} />
                      {isNew && (
                        <span className="absolute -top-1 -right-1 w-[7px] h-[7px] bg-red-500 rounded-full ring-2 ring-white" />
                      )}
                    </span>
                    <span className="flex-1 text-left truncate">{label}</span>
                    {isNew && !soon && (
                      <span className="text-[8px] bg-red-50 text-red-500 px-1.5 py-0.5 rounded font-bold tracking-wide">NEW</span>
                    )}
                    {soon && (
                      <span className="text-[9px] bg-[#f0f0f8] text-[#b0b0c8] px-1.5 py-0.5 rounded font-medium">Soon</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* ③ 데이터 */}
          <div>
            <p className="px-2 mb-1 text-[9px] font-bold text-[#b0b0c8] tracking-[0.14em] uppercase">Data</p>
            <div className="space-y-0.5">
              {(() => {
                const isActive = activeTab === 'creator';
                return (
                  <button
                    onClick={() => setActiveTab('creator')}
                    className={`w-full flex items-center gap-2.5 py-[9px] rounded-lg text-[13px] font-medium transition-all group relative ${
                      isActive ? 'nav-active' : 'px-2.5 text-[#4a4a6a] hover:text-[#1a1a2e] hover:bg-[#f5f5fc]'
                    }`}
                  >
                    <BookUser size={15} className={isActive ? 'text-violet-600' : 'text-[#a0a0b8] group-hover:text-violet-500'} />
                    <span className="flex-1 text-left">Creator</span>
                    {creators.length > 0 && (
                      <span className="text-[10px] bg-violet-100 text-violet-700 px-1.5 py-0.5 rounded-full font-bold">{creators.length}</span>
                    )}
                  </button>
                );
              })()}
              {(() => {
                const isActive = activeTab === 'system-log';
                return (
                  <button
                    onClick={() => setActiveTab('system-log')}
                    className={`w-full flex items-center gap-2.5 py-[9px] rounded-lg text-[13px] font-medium transition-all group relative ${
                      isActive ? 'nav-active' : 'px-2.5 text-[#4a4a6a] hover:text-[#1a1a2e] hover:bg-[#f5f5fc]'
                    }`}
                  >
                    <Terminal size={15} className={isActive ? 'text-violet-600' : 'text-[#a0a0b8] group-hover:text-violet-500'} />
                    <span className="flex-1 text-left">System Log</span>
                    <Lock size={11} className="text-[#b0b0c8]" />
                  </button>
                );
              })()}
            </div>
          </div>

        </nav>

        {/* ── 하단 상태 ────────────────────────────────────────────── */}
        <div className="px-4 py-3 border-t border-[#e4e5f0] shrink-0">
          <div className="flex items-center gap-2">
            <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full dot-live shrink-0" />
            <span className="text-[11px] text-[#8888a8]">Connected</span>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col h-full min-h-0 overflow-y-auto bg-[#f2f3f8]">
        <div className="p-5 xl:p-7 w-full min-h-full max-w-none">

          {/* ── 공용 컴포넌트: Progress Bar ─────────────────────────────── */}
          {/* inline below each tab */}

          {activeTab === 'channel-config' ? (
            <div className="space-y-6 animate-in fade-in duration-300">
              {/* Header */}
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-[22px] font-bold text-[#0f0f23] tracking-tight">채널 통합 분석</h2>
                  <p className="text-[13px] text-[#5a5a7a] mt-1">YouTube 채널 평균 조회수 및 영상 데이터 수집</p>
                </div>
                <button
                  onClick={() => setShowHelp(!showHelp)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${showHelp ? 'bg-violet-50 text-violet-700 border border-violet-400' : 'bg-[#f0f0f8] text-[#5a5a7a] hover:text-[#5a5a7a]'}`}
                >
                  <Info size={13} /> 가이드
                </button>
              </div>

              {showHelp && (
                <div className="bg-white border border-violet-300 rounded-xl p-5 animate-in fade-in duration-200">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div className="space-y-1.5">
                      <h4 className="font-medium text-violet-600 text-xs flex items-center gap-1.5"><CalendarDays size={12} /> 분석 기간</h4>
                      <p className="text-[#5a5a7a] text-xs leading-relaxed">수집할 영상의 게시 기간을 필터링합니다. 전체 선택 시 기간 제한 없이 수집합니다.</p>
                    </div>
                    <div className="space-y-1.5">
                      <h4 className="font-medium text-violet-600 text-xs flex items-center gap-1.5"><Activity size={12} /> 수집 개수</h4>
                      <p className="text-[#5a5a7a] text-xs leading-relaxed">채널당 수집할 최대 영상 수를 지정합니다. 쇼츠/롱폼 각각 설정 가능합니다.</p>
                    </div>
                  </div>
                </div>
              )}

              {/* Input + Options grid */}
              <div className="grid grid-cols-1 xl:grid-cols-5 gap-5">
                {/* Left: List Input */}
                <div className="xl:col-span-3">
                  <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm p-5 space-y-4 h-full">
                    <div className="flex items-center justify-between">
                      <label className="text-[12px] font-semibold text-[#3a3a5a] flex items-center gap-1.5">
                        <List size={13} className="text-violet-600" /> Channel List
                        {channelList.length > 0 && <span className="bg-violet-50 text-violet-700 px-1.5 py-0.5 rounded text-[10px]">{channelList.length}</span>}
                      </label>
                      {channelList.length > 0 && (
                        <button onClick={clearChannelList} className="text-xs text-[#1a1a2e] hover:text-red-600 transition-colors flex items-center gap-1">
                          <Trash2 size={11} /> 전체 삭제
                        </button>
                      )}
                    </div>
                    {/* Add field */}
                    <div className="flex gap-2">
                      <CreatorAutocomplete
                        value={channelDraft}
                        onChange={setChannelDraft}
                        onCommit={addChannelItem}
                        onAddMultiple={vals => { setChannelInput(prev => { const add = vals.join('\n'); return prev ? prev + '\n' + add : add; }); setChannelDraft(''); }}
                        creators={creators}
                        field="youtube"
                        placeholder="UC코드 · 채널 URL · 크리에이터명 입력 (여러 줄 붙여넣기 가능)"
                        className="w-full bg-[#f0f0f8] border border-[#d4d5e2] rounded-lg px-3 py-2 text-[13px] text-[#1a1a2e] font-mono placeholder:text-[#a8a8c0] focus:outline-none focus:border-violet-500/50 focus:ring-1 focus:ring-violet-500/20"
                      />
                      <button
                        onClick={addChannelItem}
                        className="flex items-center gap-1.5 px-3 py-2 bg-violet-600 hover:bg-violet-500 text-white text-xs rounded-lg transition-all active:scale-95"
                      >
                        <Plus size={13} /> 추가
                      </button>
                    </div>
                    {/* List */}
                    <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
                      {channelList.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-12 text-[#1a1a2e] space-y-2">
                          <List size={28} strokeWidth={1} />
                          <p className="text-xs">채널을 추가하세요</p>
                        </div>
                      ) : channelList.map((ch, i) => (
                        <div key={i} className="flex items-center gap-2 bg-[#f2f2f8] hover:bg-[#eeeef8] border border-[#e0e1ef] rounded-lg px-3 py-2 group transition-colors">
                          <div className="w-1.5 h-1.5 bg-[#eeeffe] rounded-full shrink-0" />
                          <span className="flex-1 text-xs font-mono text-[#5a5a7a] truncate">{ch}</span>
                          <button onClick={() => removeChannelItem(i)} className="opacity-0 group-hover:opacity-100 text-[#1a1a2e] hover:text-red-600 transition-all">
                            <X size={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                    {channelList.length > 0 && (
                      <p className="text-[10px] text-[#1a1a2e]">{channelList.length}개 채널 · Enter 또는 추가 버튼으로 입력</p>
                    )}
                  </div>
                </div>

                {/* Right: Options */}
                  <div className="xl:col-span-2 flex flex-col space-y-4">
                    {/* SECTION 1: 분석 기간 설정 (통합) */}
                    <div className="bg-white p-5 rounded-xl border border-[#e4e5f0] shadow-sm space-y-5">
                        <h3 className="text-sm font-medium text-[#0f0f23] flex items-center gap-2 pb-2 border-b border-[#e0e1ef]">
                          <Calendar size={15} className="text-violet-600" /> 분석 기간 설정
                        </h3>

                        <div className="space-y-4">
                           <div className="flex justify-between items-center">
                              <label className="text-xs text-[#1a1a2e] flex items-center gap-1.5">
                                <CalendarDays size={13} className="text-violet-600" /> 전체 영상 기준 기간
                              </label>
                              <button
                                onClick={() => setUseDateFilter(!useDateFilter)}
                                className={`px-2.5 py-0.5 rounded-full text-xs font-medium transition-all ${useDateFilter ? 'bg-violet-600 text-white' : 'bg-[#f0f0f8] text-[#5a5a7a]'}`}
                              >
                                {useDateFilter ? 'Enabled' : 'Disabled'}
                              </button>
                           </div>
                           <div className={`grid grid-cols-4 gap-1.5 transition-opacity ${!useDateFilter ? 'opacity-30' : ''}`}>
                             {(['all', '90d', '30d', '7d'] as AnalysisPeriod[]).map(p => (
                               <button
                                 key={p}
                                 disabled={!useDateFilter}
                                 onClick={() => setPeriod(p)}
                                 className={`py-2 text-xs font-medium rounded-lg transition-all ${period === p ? 'bg-white text-black' : 'bg-[#f0f0f8] text-[#1a1a2e] hover:bg-[#eaeaf4] hover:text-[#1a1a2e]'}`}
                               >
                                 {periodLabels[p]}
                               </button>
                             ))}
                           </div>
                           <p className="text-xs text-[#1a1a2e] text-center">설정한 기간 내의 영상만 수집 대상에 포함됩니다.</p>
                        </div>
                    </div>

                    {/* SECTION 2: 영상 수집 개수 필터 (통합 ENABLED/DISABLED) */}
                    <div className="bg-white p-5 rounded-xl border border-[#e4e5f0] shadow-sm space-y-5">
                        <div className="flex justify-between items-center pb-2 border-b border-[#e0e1ef]">
                          <h3 className="text-sm font-medium text-[#0f0f23] flex items-center gap-2">
                            <Activity size={15} className="text-violet-600" /> 영상 수집 개수 필터
                          </h3>
                          <button
                            onClick={() => setUseGlobalCountFilter(!useGlobalCountFilter)}
                            className={`px-2.5 py-0.5 rounded-full text-xs font-medium transition-all ${useGlobalCountFilter ? 'bg-violet-600 text-white' : 'bg-[#f0f0f8] text-emerald-500'}`}
                          >
                            {useGlobalCountFilter ? 'Enabled' : 'Disabled'}
                          </button>
                        </div>

                        {/* Shorts Count Filter */}
                        <div className="space-y-3">
                           <div className="flex justify-between items-center">
                              <label className="text-xs text-[#1a1a2e] flex items-center gap-1.5">
                                <Radio size={13} className="text-violet-600" /> Shorts Target
                              </label>
                              <div className="flex items-center gap-3">
                                <button
                                  disabled={!useGlobalCountFilter}
                                  onClick={() => setUseShorts(!useShorts)}
                                  className={`${(useShorts && useGlobalCountFilter) ? 'text-violet-600' : 'text-[#1a1a2e]'} transition-opacity ${!useGlobalCountFilter ? 'opacity-30' : ''}`}
                                >
                                  {(useShorts && useGlobalCountFilter) ? <ToggleRight size={26} /> : <ToggleLeft size={26} />}
                                </button>
                              </div>
                           </div>
                           <div className={`space-y-2 transition-opacity ${(!useShorts || !useGlobalCountFilter) ? 'opacity-30' : ''}`}>
                              <div className="flex justify-between items-center text-xs">
                                <span className="text-[#5a5a7a]">Max Target</span>
                                {useGlobalCountFilter ? (
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      min={1}
                                      max={150}
                                      disabled={!useShorts}
                                      value={targetShorts}
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        if (v === '') { setTargetShorts(''); return; }
                                        setTargetShorts(Math.min(150, Math.max(1, Number(v))));
                                      }}
                                      className="w-14 text-right bg-[#f0f0f8] border border-[#d4d5e2] rounded px-2 py-0.5 text-violet-600 font-medium text-xs focus:outline-none focus:border-violet-500/50 disabled:opacity-50"
                                    />
                                    <span className="text-violet-600 font-medium">개</span>
                                  </div>
                                ) : (
                                  <span className="text-violet-600 font-medium">전체 수집</span>
                                )}
                              </div>
                              <input
                               type="range"
                               min="1"
                               max="150"
                               disabled={!useShorts || !useGlobalCountFilter}
                               value={Number(targetShorts) || 1}
                               onChange={(e) => setTargetShorts(Number(e.target.value))}
                               className="w-full appearance-none bg-[#eeeef6] h-1.5 rounded-full accent-violet-500"
                              />
                           </div>
                        </div>

                        {/* Longform Count Filter */}
                        <div className="space-y-3">
                           <div className="flex justify-between items-center">
                              <label className="text-xs text-[#1a1a2e] flex items-center gap-1.5">
                                <MonitorPlay size={13} className="text-[#1a1a2e]" /> Longform Target
                              </label>
                              <div className="flex items-center gap-3">
                                <button
                                  disabled={!useGlobalCountFilter}
                                  onClick={() => setUseLongs(!useLongs)}
                                  className={`${(useLongs && useGlobalCountFilter) ? 'text-violet-600' : 'text-[#1a1a2e]'} transition-opacity ${!useGlobalCountFilter ? 'opacity-30' : ''}`}
                                >
                                  {(useLongs && useGlobalCountFilter) ? <ToggleRight size={26} /> : <ToggleLeft size={26} />}
                                </button>
                              </div>
                           </div>
                           <div className={`space-y-2 transition-opacity ${(!useLongs || !useGlobalCountFilter) ? 'opacity-30' : ''}`}>
                              <div className="flex justify-between items-center text-xs">
                                <span className="text-[#5a5a7a]">Max Target</span>
                                {useGlobalCountFilter ? (
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      min={1}
                                      max={100}
                                      disabled={!useLongs}
                                      value={targetLong}
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        if (v === '') { setTargetLong(''); return; }
                                        setTargetLong(Math.min(100, Math.max(1, Number(v))));
                                      }}
                                      className="w-14 text-right bg-[#f0f0f8] border border-[#d4d5e2] rounded px-2 py-0.5 text-[#5a5a7a] font-medium text-xs focus:outline-none focus:border-zinc-400 disabled:opacity-50"
                                    />
                                    <span className="text-[#5a5a7a] font-medium">개</span>
                                  </div>
                                ) : (
                                  <span className="text-[#5a5a7a] font-medium">전체 수집</span>
                                )}
                              </div>
                              <input
                               type="range"
                               min="1"
                               max="100"
                               disabled={!useLongs || !useGlobalCountFilter}
                               value={Number(targetLong) || 1}
                               onChange={(e) => setTargetLong(Number(e.target.value))}
                               className="w-full appearance-none bg-[#eeeef6] h-1.5 rounded-full accent-zinc-400"
                              />
                           </div>
                        </div>
                    </div>

                    <div className="mt-auto">
                      <button
                        onClick={handleChannelStart}
                        disabled={isProcessing}
                        className="w-full bg-violet-600 hover:bg-violet-500 text-white py-3.5 rounded-lg font-medium text-sm flex items-center justify-center gap-2.5 transition-all active:scale-95 disabled:opacity-50"
                      >
                        {isProcessing ? <Loader2 className="animate-spin" size={16} /> : <Play fill="currentColor" size={14} />}
                        {isProcessing ? '분석 중...' : '분석 시작'}
                      </button>
                    </div>
                  </div>
               </div>

              {/* Progress */}
              {isProcessing && channelResults.length > 0 && (
                <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm p-5 space-y-3 animate-in fade-in duration-300">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-sm font-medium text-[#0f0f23]">
                      <Loader2 size={14} className="animate-spin text-violet-600" /> 분석 진행 중
                    </div>
                    <span className="text-xs text-[#5a5a7a] tabular-nums">{channelDone} / {channelTotal} 완료 · {channelProgress}%</span>
                  </div>
                  <div className="w-full bg-white/8 rounded-full h-1 overflow-hidden">
                    <div className="h-full bg-violet-500 rounded-full transition-all duration-700" style={{ width: `${channelProgress}%` }} />
                  </div>
                  <div className="space-y-1 max-h-20 overflow-y-auto">
                    {channelResults.filter(r => r.status !== 'pending').slice(-4).map((r, i) => (
                      <div key={i} className="flex items-center gap-2 text-xs text-[#1a1a2e]">
                        {r.status === 'completed' ? <CheckCircle2 size={11} className="text-emerald-500 shrink-0" /> : r.status === 'error' ? <AlertCircle size={11} className="text-red-500 shrink-0" /> : <Loader2 size={11} className="animate-spin text-violet-600 shrink-0" />}
                        <span className="truncate">{r.channelName !== '데이터 수집 중...' ? r.channelName : r.channelId}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Results Panel */}
              {channelResults.length > 0 && (
                <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm overflow-hidden">
                  <button onClick={() => setShowChannelResults(p => !p)} className="w-full flex items-center justify-between px-6 py-4 hover:bg-[#f5f5fc] transition-colors">
                    <div className="flex items-center gap-2.5">
                      {showChannelResults ? <ChevronDown size={15} className="text-[#5a5a7a]" /> : <ChevronRight size={15} className="text-[#5a5a7a]" />}
                      <span className="text-sm font-medium text-[#0f0f23]">분석 결과</span>
                      <span className="text-xs text-[#1a1a2e]">{channelResults.filter(r => r.status === 'completed').length}개 완료{channelResults.filter(r => r.status === 'error').length > 0 ? ` · ${channelResults.filter(r => r.status === 'error').length}개 오류` : ''}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {isProcessing ? <Loader2 size={12} className="animate-spin text-violet-600" /> : channelResults.some(r => r.status === 'completed') ? <CheckCircle2 size={12} className="text-emerald-500" /> : null}
                    </div>
                  </button>
                  {showChannelResults && (
                    <div className="border-t border-[#e0e1ef]">
                      <div className="flex items-center justify-between px-6 py-3 border-b border-[#e0e1ef] bg-[#f2f3f8]/50">
                        <div className="flex gap-1">
                          {(['table','chart'] as ResultTab[]).map(t => (
                            <button key={t} onClick={() => setChannelResultTab(t)} className={`px-3 py-1 rounded text-xs font-medium transition-all ${channelResultTab === t ? 'bg-violet-600 text-white' : 'text-[#5a5a7a] hover:text-[#5a5a7a] hover:bg-[#f0f0fa]'}`}>
                              {t === 'table' ? 'TABLE' : 'CHART'}
                            </button>
                          ))}
                        </div>
                        <div className="flex gap-1.5">
                          <button onClick={handleDownloadExcel} className="flex items-center gap-1 px-2.5 py-1 bg-[#f0f0f8] hover:bg-[#eaeaf4] text-[#1a1a2e] hover:text-[#0f0f23] rounded text-xs transition-all"><FileSpreadsheet size={11} /> Excel</button>
                          <button onClick={() => { const hdr = ['채널명','채널ID','구독자수','숏폼_조회수평균','숏폼_조회수중앙값','숏폼_좋아요평균','숏폼_좋아요중앙값','숏폼_댓글평균','숏폼_댓글중앙값','롱폼_조회수평균','롱폼_조회수중앙값','롱폼_좋아요평균','롱폼_좋아요중앙값','롱폼_댓글평균','롱폼_댓글중앙값'].join('\t'); const rows = channelResults.map(r => [r.channelName, r.channelId, r.subscriberCount, r.avgShortsViews, r.medianShortsViews ?? 0, r.avgShortsLikes ?? 0, r.medianShortsLikes ?? 0, r.avgShortsComments ?? 0, r.medianShortsComments ?? 0, r.avgLongViews, r.medianLongViews ?? 0, r.avgLongLikes ?? 0, r.medianLongLikes ?? 0, r.avgLongComments ?? 0, r.medianLongComments ?? 0].join('\t')); navigator.clipboard.writeText([hdr, ...rows].join('\n')); }} className="flex items-center gap-1 px-2.5 py-1 bg-[#f0f0f8] hover:bg-[#eaeaf4] text-[#1a1a2e] hover:text-[#0f0f23] rounded text-xs transition-all"><Clipboard size={11} /> 복사</button>
                        </div>
                      </div>
                      {channelResultTab === 'table' && (
                        <div className="overflow-x-auto">
                          <p className="px-6 pt-3 text-[10px] text-[#a0a0b8]">숏폼·롱폼으로 나눈 조회수·좋아요·댓글 — 각 칸 <span className="font-semibold text-[#5a5a7a]">상단=평균</span>, <span className="text-[#9a9ab2]">하단=중앙값</span></p>
                          <table className="w-full text-left border-collapse">
                            <thead className="bg-[#f4f5fb] text-[#5a5a7a] text-[11px]">
                              <tr>
                                <th rowSpan={2} className="px-6 py-3 font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8] align-bottom">Channel</th>
                                <th rowSpan={2} className="px-4 py-3 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8] align-bottom">Subscribers</th>
                                <th colSpan={3} className="px-4 py-2 text-center font-bold text-[11px] text-violet-600 border-l border-[#e4e5f0] bg-violet-50/40">숏폼 (Shorts)</th>
                                <th colSpan={3} className="px-4 py-2 text-center font-bold text-[11px] text-[#3a3a58] border-l border-[#e4e5f0] bg-[#f0f0f8]/60">롱폼 (Longform)</th>
                                <th rowSpan={2} className="px-4 py-3 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8] align-bottom">Detail</th>
                              </tr>
                              <tr>
                                <th className="px-4 py-2 text-right font-semibold text-[10px] text-[#8888a8] border-l border-[#e4e5f0]">조회수</th>
                                <th className="px-4 py-2 text-right font-semibold text-[10px] text-[#8888a8]">좋아요</th>
                                <th className="px-4 py-2 text-right font-semibold text-[10px] text-[#8888a8]">댓글</th>
                                <th className="px-4 py-2 text-right font-semibold text-[10px] text-[#8888a8] border-l border-[#e4e5f0]">조회수</th>
                                <th className="px-4 py-2 text-right font-semibold text-[10px] text-[#8888a8]">좋아요</th>
                                <th className="px-4 py-2 text-right font-semibold text-[10px] text-[#8888a8]">댓글</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#ececf5]">
                              {channelResults.map(r => (
                                <tr key={r.channelId} className="hover:bg-[#f5f5fc] transition-colors group">
                                  <td className="px-6 py-3.5 flex items-center gap-3">
                                    {r.thumbnail ? <img src={r.thumbnail} className="w-8 h-8 rounded-lg object-cover border border-[#e0e1ef] shrink-0" /> : <div className="w-8 h-8 bg-[#f0f1f8] rounded-lg flex items-center justify-center shrink-0"><Loader2 className="animate-spin text-[#1a1a2e]" size={13} /></div>}
                                    <div className="min-w-0">
                                      <div className="text-[12px] font-semibold text-[#3a3a5a] group-hover:text-violet-600 transition-colors flex items-center gap-1.5 truncate max-w-[220px]">
                                        {r.channelName}
                                        {r.status === 'error' && <span className="text-[10px] bg-red-50 text-red-600 px-1.5 py-0.5 rounded shrink-0">Error</span>}
                                        {r.status === 'processing' && <Loader2 size={10} className="animate-spin text-violet-600 shrink-0" />}
                                        {r.status === 'pending' && <span className="text-[10px] text-[#1a1a2e] shrink-0">대기</span>}
                                      </div>
                                      <div className="text-[10px] text-[#1a1a2e] font-mono mt-0.5 truncate max-w-[200px]">{r.status === 'error' ? r.error : r.channelId}</div>
                                    </div>
                                  </td>
                                  <td className="px-4 py-3.5 text-center"><span className="bg-[#f0f0f8] px-2.5 py-1 rounded text-[#1a1a2e] text-xs border border-[#e0e1ef]">{r.status === 'completed' ? formatNumber(r.subscriberCount) : '—'}</span></td>
                                  {([
                                    ['avgShortsViews', 'medianShortsViews', true, 'text-violet-600'],
                                    ['avgShortsLikes', 'medianShortsLikes', false, 'text-[#1a1a2e]'],
                                    ['avgShortsComments', 'medianShortsComments', false, 'text-[#1a1a2e]'],
                                    ['avgLongViews', 'medianLongViews', true, 'text-[#3a3a58]'],
                                    ['avgLongLikes', 'medianLongLikes', false, 'text-[#1a1a2e]'],
                                    ['avgLongComments', 'medianLongComments', false, 'text-[#1a1a2e]'],
                                  ] as [keyof ChannelResult, keyof ChannelResult, boolean, string][]).map(([ak, mk, grp], ci) => (
                                    <td key={ci} className={`px-4 py-3.5 text-right ${grp ? 'border-l border-[#f0f0f6]' : ''}`}>
                                      <div className={`text-[13px] font-semibold tabular-nums ${(['avgShortsViews','avgLongViews'] as string[]).includes(ak as string) ? (ak === 'avgShortsViews' ? 'text-violet-600' : 'text-[#3a3a58]') : 'text-[#1a1a2e]'}`}>{r.status === 'completed' ? (((r[ak] as number) ?? 0)).toLocaleString() : '—'}</div>
                                      <div className="text-[10px] text-[#9a9ab2] tabular-nums mt-0.5">{r.status === 'completed' ? (((r[mk] as number) ?? 0)).toLocaleString() : ''}</div>
                                    </td>
                                  ))}
                                  <td className="px-4 py-3.5 text-center"><button disabled={r.status !== 'completed'} onClick={() => setSelectedChannel(r)} className="p-1.5 bg-[#f0f0f8] hover:bg-violet-600 hover:text-white text-[#1a1a2e] rounded-lg transition-all disabled:opacity-20 active:scale-90"><Eye size={14} /></button></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                      {channelResultTab === 'chart' && (
                        <div className="p-6 space-y-10">
                          {(() => {
                            const done = channelResults.filter(r => r.status === 'completed');
                            if (!done.length) return <p className="text-xs text-[#1a1a2e] text-center py-8">완료된 채널이 없습니다.</p>;

                            const tn = (s: string, n = 16) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s || '');
                            const compact = (n: number) => {
                              const v = Math.round(n || 0);
                              if (v >= 1e8) return (v / 1e8).toFixed(1).replace(/\.0$/, '') + '억';
                              if (v >= 1e4) return (v / 1e4).toFixed(1).replace(/\.0$/, '') + '만';
                              if (v >= 1e3) return (v / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
                              return String(v);
                            };
                            const subsOf = (r: ChannelResult) => parseInt(r.subscriberCount || '0', 10) || 0;

                            // ── A. 지표 비교: 평균 vs 중앙값 (지표 선택) ──
                            const metricCfg = ({
                              views:    { label: '통합 조회수', avg: '#7c3aed', med: '#c4b5fd', selAvg: (r: ChannelResult) => r.avgTotalViews,     selMed: (r: ChannelResult) => r.medianTotalViews ?? 0 },
                              likes:    { label: '좋아요',      avg: '#f43f5e', med: '#fecdd3', selAvg: (r: ChannelResult) => r.avgLikes ?? 0,     selMed: (r: ChannelResult) => r.medianLikes ?? 0 },
                              comments: { label: '댓글',        avg: '#d97706', med: '#fcd34d', selAvg: (r: ChannelResult) => r.avgComments ?? 0,  selMed: (r: ChannelResult) => r.medianComments ?? 0 },
                            } as const)[channelChartMetric];
                            const barRows = [...done].sort((a, b) => metricCfg.selAvg(b) - metricCfg.selAvg(a));
                            const barMax = Math.max(...barRows.flatMap(r => [metricCfg.selAvg(r), metricCfg.selMed(r)]), 1);
                            const BW = 820, padL = 150, padR = 86, padT = 6, padB = 30, areaW = BW - padL - padR, rowH = 40, barH = 13;
                            const BH = barRows.length * rowH + padT + padB;
                            const ticks = [0, 0.25, 0.5, 0.75, 1];

                            // ── B. 구독자 대비 평균 조회수 산점도 (log-log, 버블=좋아요) ──
                            const subsV = done.map(r => Math.max(subsOf(r), 1));
                            const viewV = done.map(r => Math.max(r.avgTotalViews, 1));
                            const lminX = Math.log10(Math.min(...subsV)), lmaxX = Math.log10(Math.max(...subsV));
                            const lminY = Math.log10(Math.min(...viewV)), lmaxY = Math.log10(Math.max(...viewV));
                            const spanX = (lmaxX - lminX) || 1, spanY = (lmaxY - lminY) || 1;
                            const maxLike = Math.max(...done.map(r => r.avgLikes ?? 0), 1);
                            const SW = 820, sL = 60, sR = 20, sT = 16, sB = 46, SH = 380, plotW = SW - sL - sR, plotH = SH - sT - sB;
                            const sx = (v: number) => sL + ((Math.log10(Math.max(v, 1)) - lminX) / spanX) * plotW;
                            const sy = (v: number) => sT + (1 - (Math.log10(Math.max(v, 1)) - lminY) / spanY) * plotH;
                            const rOf = (lk: number) => 6 + Math.sqrt((lk || 0) / maxLike) * 20;
                            const xTk = [lminX, (lminX + lmaxX) / 2, lmaxX].map(l => Math.pow(10, l));
                            const yTk = [lminY, (lminY + lmaxY) / 2, lmaxY].map(l => Math.pow(10, l));

                            // ── C. 참여율 (평균 좋아요/댓글 ÷ 평균 조회수) ──
                            const eng = [...done].map(r => ({
                              id: r.channelId, name: r.channelName,
                              like: r.avgTotalViews > 0 ? ((r.avgLikes ?? 0) / r.avgTotalViews) * 100 : 0,
                              comment: r.avgTotalViews > 0 ? ((r.avgComments ?? 0) / r.avgTotalViews) * 100 : 0,
                            })).sort((a, b) => b.like - a.like);
                            const maxLikeR = Math.max(...eng.map(e => e.like), 0.1);
                            const maxCmtR = Math.max(...eng.map(e => e.comment), 0.1);

                            return (
                              <>
                                {/* A. 지표 비교 (평균 vs 중앙값) */}
                                <div>
                                  <div className="flex items-center justify-between flex-wrap gap-3 mb-4">
                                    <p className="text-[13px] font-semibold text-[#0f0f23] flex items-center gap-1.5"><BarChart3 size={14} className="text-violet-600" /> 지표 비교 · 평균 vs 중앙값</p>
                                    <div className="flex items-center gap-3">
                                      <div className="flex items-center gap-1 p-1 bg-[#f0f0f8] rounded-lg">
                                        {([['views', '조회수'], ['likes', '좋아요'], ['comments', '댓글']] as [typeof channelChartMetric, string][]).map(([m, l]) => (
                                          <button key={m} onClick={() => setChannelChartMetric(m)} className={`px-3 py-1 rounded text-xs font-medium transition-all ${channelChartMetric === m ? 'bg-white text-violet-600 shadow-sm' : 'text-[#8888a8] hover:text-[#4a4a6a]'}`}>{l}</button>
                                        ))}
                                      </div>
                                      <div className="flex items-center gap-3 text-[10px] text-[#8888a8]">
                                        <span className="flex items-center gap-1"><span className="w-3 h-2.5 rounded-sm" style={{ background: metricCfg.avg }} /> 평균</span>
                                        <span className="flex items-center gap-1"><span className="w-3 h-2.5 rounded-sm" style={{ background: metricCfg.med }} /> 중앙값</span>
                                      </div>
                                    </div>
                                  </div>
                                  <div className="overflow-x-auto">
                                    <svg viewBox={`0 0 ${BW} ${BH}`} className="w-full" style={{ minWidth: 520 }}>
                                      {ticks.map(t => { const x = padL + t * areaW; return (
                                        <g key={t}>
                                          <line x1={x} y1={padT} x2={x} y2={BH - padB} stroke="#eceaf6" strokeWidth="1" />
                                          <text x={x} y={BH - padB + 15} textAnchor="middle" fontSize="9" fill="#a0a0b8">{compact(barMax * t)}</text>
                                        </g>
                                      ); })}
                                      {barRows.map((r, i) => {
                                        const cy = padT + i * rowH + rowH / 2;
                                        const av = metricCfg.selAvg(r), md = metricCfg.selMed(r);
                                        const avW = Math.max((av / barMax) * areaW, 0), mdW = Math.max((md / barMax) * areaW, 0);
                                        return (
                                          <g key={r.channelId}>
                                            <text x={padL - 10} y={cy} textAnchor="end" dominantBaseline="middle" fontSize="11" fontWeight="500" fill="#3a3a5a">{tn(r.channelName)}</text>
                                            <rect x={padL} y={cy - barH - 1} width={avW} height={barH} rx="3" fill={metricCfg.avg} />
                                            <text x={padL + avW + 6} y={cy - barH / 2 - 1} dominantBaseline="middle" fontSize="10" fontWeight="700" fill="#3a3a5a">{compact(av)}</text>
                                            <rect x={padL} y={cy + 1} width={mdW} height={barH} rx="3" fill={metricCfg.med} />
                                            <text x={padL + mdW + 6} y={cy + barH / 2 + 1} dominantBaseline="middle" fontSize="10" fill="#9a9ab2">{compact(md)}</text>
                                          </g>
                                        );
                                      })}
                                    </svg>
                                  </div>
                                  <p className="text-[10px] text-[#a0a0b8] mt-1">평균과 중앙값의 차이가 클수록 일부 인기 영상에 수치가 쏠려 있다는 의미입니다({metricCfg.label}).</p>
                                </div>

                                {/* B. 구독자 대비 평균 조회수 산점도 */}
                                <div>
                                  <p className="text-[13px] font-semibold text-[#0f0f23] flex items-center gap-1.5 mb-1"><Activity size={14} className="text-violet-600" /> 구독자 대비 평균 조회수</p>
                                  <p className="text-[10px] text-[#a0a0b8] mb-3">대각선 위쪽일수록 구독자 규모 대비 조회수가 높은 채널 · 버블 크기 = 평균 좋아요 (양축 로그 스케일)</p>
                                  <div className="overflow-x-auto">
                                    <svg viewBox={`0 0 ${SW} ${SH}`} className="w-full" style={{ minWidth: 520 }}>
                                      <line x1={sL} y1={sT} x2={sL} y2={sT + plotH} stroke="#d8d8e6" strokeWidth="1" />
                                      <line x1={sL} y1={sT + plotH} x2={sL + plotW} y2={sT + plotH} stroke="#d8d8e6" strokeWidth="1" />
                                      {yTk.map((v, i) => { const y = sy(v); return (
                                        <g key={`y${i}`}>
                                          <line x1={sL} y1={y} x2={sL + plotW} y2={y} stroke="#f0eff8" strokeWidth="1" />
                                          <text x={sL - 6} y={y} textAnchor="end" dominantBaseline="middle" fontSize="9" fill="#a0a0b8">{compact(v)}</text>
                                        </g>
                                      ); })}
                                      {xTk.map((v, i) => { const x = sx(v); return (
                                        <text key={`x${i}`} x={x} y={sT + plotH + 16} textAnchor="middle" fontSize="9" fill="#a0a0b8">{compact(v)}</text>
                                      ); })}
                                      <text x={sL + plotW} y={sT + plotH + 32} textAnchor="end" fontSize="10" fill="#8888a8">구독자 수 →</text>
                                      <text x={sL - 44} y={sT + 2} fontSize="10" fill="#8888a8">↑ 평균 조회수</text>
                                      {done.map(r => {
                                        const cx = sx(Math.max(subsOf(r), 1)), cyv = sy(Math.max(r.avgTotalViews, 1)), rr = rOf(r.avgLikes ?? 0);
                                        return (
                                          <g key={r.channelId}>
                                            <circle cx={cx} cy={cyv} r={rr} fill="#7c3aed" fillOpacity="0.2" stroke="#7c3aed" strokeWidth="1.5" />
                                            {done.length <= 14 && <text x={cx} y={cyv - rr - 3} textAnchor="middle" fontSize="9" fontWeight="500" fill="#5a5a7a">{tn(r.channelName, 10)}</text>}
                                          </g>
                                        );
                                      })}
                                    </svg>
                                  </div>
                                </div>

                                {/* C. 참여율 */}
                                <div>
                                  <p className="text-[13px] font-semibold text-[#0f0f23] flex items-center gap-1.5 mb-3"><Target size={14} className="text-violet-600" /> 참여율 (평균 좋아요·댓글 ÷ 평균 조회수)</p>
                                  <div className="grid md:grid-cols-2 gap-x-10 gap-y-5">
                                    {([['좋아요율', 'like', '#f43f5e', maxLikeR], ['댓글율', 'comment', '#d97706', maxCmtR]] as [string, 'like' | 'comment', string, number][]).map(([title, key, color, mx]) => (
                                      <div key={key}>
                                        <p className="text-[11px] font-medium text-[#5a5a7a] mb-2 flex items-center gap-1.5">
                                          {key === 'like' ? <ThumbsUp size={11} style={{ color }} /> : <MessageSquare size={11} style={{ color }} />}{title}
                                        </p>
                                        <div className="space-y-1.5">
                                          {eng.map(e => (
                                            <div key={e.id} className="flex items-center gap-3">
                                              <span className="text-[11px] text-[#5a5a7a] w-24 truncate shrink-0">{tn(e.name, 12)}</span>
                                              <div className="flex-1 bg-[#f0f0f8] rounded-full h-1.5 overflow-hidden">
                                                <div className="h-full rounded-full transition-all duration-500" style={{ width: `${Math.min(100, (e[key] / mx) * 100)}%`, background: color }} />
                                              </div>
                                              <span className="text-[11px] text-[#1a1a2e] w-14 text-right shrink-0 tabular-nums">{e[key].toFixed(2)}%</span>
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </>
                            );
                          })()}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

          ) : activeTab === 'video-config' ? (
            <div className="space-y-6 animate-in fade-in duration-300">
              {/* Header */}
              <div>
                <h2 className="text-[22px] font-bold text-[#0f0f23] tracking-tight">단일 영상 분석</h2>
                <p className="text-[13px] text-[#5a5a7a] mt-1">YouTube 영상 URL 또는 ID로 조회수·댓글 분석</p>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-5 gap-5">
                {/* Left: list input */}
                <div className="xl:col-span-3 bg-white rounded-xl border border-[#e4e5f0] shadow-sm p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <label className="text-[12px] font-semibold text-[#3a3a5a] flex items-center gap-1.5">
                      <Video size={13} className="text-violet-600" /> Video List
                      {videoList.length > 0 && <span className="bg-violet-50 text-violet-700 px-1.5 py-0.5 rounded text-[10px]">{videoList.length}</span>}
                    </label>
                    {videoList.length > 0 && (
                      <button onClick={() => setVideoInput('')} className="text-xs text-[#1a1a2e] hover:text-red-600 transition-colors flex items-center gap-1"><Trash2 size={11} /> 전체 삭제</button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={videoDraft}
                      onChange={e => setVideoDraft(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && addVideoItem()}
                      onPaste={e => {
                        const text = e.clipboardData.getData('text');
                        const lines = text.split(/[\r\n\t]+/).map(s => s.trim()).filter(Boolean);
                        if (lines.length <= 1) return;
                        e.preventDefault();
                        setVideoInput(prev => {
                          const existing = prev ? prev + '\n' : '';
                          return existing + lines.join('\n');
                        });
                        setVideoDraft('');
                      }}
                      placeholder="영상 URL 또는 ID 입력 후 Enter (여러 줄 붙여넣기 가능)"
                      className="flex-1 bg-[#f0f0f8] border border-[#d4d5e2] rounded-lg px-3 py-2 text-[13px] text-[#1a1a2e] font-mono placeholder:text-[#a8a8c0] focus:outline-none focus:border-violet-500/50 focus:ring-1 focus:ring-violet-500/20"
                    />
                    <button onClick={addVideoItem} className="flex items-center gap-1.5 px-3 py-2 bg-violet-600 hover:bg-violet-500 text-white text-xs rounded-lg transition-all active:scale-95"><Plus size={13} /> 추가</button>
                  </div>
                  <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                    {videoList.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-10 text-[#1a1a2e] space-y-2"><Video size={26} strokeWidth={1} /><p className="text-xs">영상을 추가하세요</p></div>
                    ) : videoList.map((v, i) => (
                      <div key={i} className="flex items-center gap-2 bg-[#f2f2f8] hover:bg-[#eeeef8] border border-[#e0e1ef] rounded-lg px-3 py-2 group transition-colors">
                        <div className="w-1.5 h-1.5 bg-[#eeeffe] rounded-full shrink-0" />
                        <span className="flex-1 text-xs font-mono text-[#5a5a7a] truncate">{v}</span>
                        <button onClick={() => removeVideoItem(i)} className="opacity-0 group-hover:opacity-100 text-[#1a1a2e] hover:text-red-600 transition-all"><X size={13} /></button>
                      </div>
                    ))}
                  </div>
                </div>
                {/* Right: Run */}
                <div className="xl:col-span-2 flex flex-col gap-4">
                  <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm p-5 space-y-3 flex-1">
                    <h3 className="text-[12px] font-semibold text-[#3a3a5a]">수집 설정</h3>
                    <p className="text-xs text-[#1a1a2e] leading-relaxed">URL 또는 11자리 영상 ID를 입력하세요. 중복은 자동으로 제거됩니다.</p>
                    <div className="bg-[#f2f2f8] rounded-lg p-3 space-y-1">
                      <p className="text-[10px] text-[#1a1a2e]">지원 형식</p>
                      <p className="text-[10px] text-[#1a1a2e] font-mono">youtube.com/watch?v=xxx</p>
                      <p className="text-[10px] text-[#1a1a2e] font-mono">youtu.be/xxx</p>
                      <p className="text-[10px] text-[#1a1a2e] font-mono">youtube.com/shorts/xxx</p>
                    </div>
                  </div>
                  <button onClick={handleVideoStart} disabled={isProcessing} className="w-full bg-violet-600 hover:bg-violet-500 text-white py-3.5 rounded-lg font-medium text-sm flex items-center justify-center gap-2.5 transition-all active:scale-95 disabled:opacity-50">
                    {isProcessing ? <Loader2 className="animate-spin" size={16} /> : <MonitorPlay size={16} />}
                    {isProcessing ? '수집 중...' : '수집 시작'}
                  </button>
                </div>
              </div>

              {/* Progress */}
              {isProcessing && videoResults.length > 0 && (
                <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm p-5 space-y-3 animate-in fade-in duration-300">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-sm font-medium text-[#0f0f23]"><Loader2 size={14} className="animate-spin text-violet-600" /> 수집 진행 중</div>
                    <span className="text-xs text-[#5a5a7a] tabular-nums">{videoDone} / {videoTotal} 완료 · {videoProgress}%</span>
                  </div>
                  <div className="w-full bg-white/8 rounded-full h-1 overflow-hidden">
                    <div className="h-full bg-violet-500 rounded-full transition-all duration-700" style={{ width: `${videoProgress}%` }} />
                  </div>
                </div>
              )}

              {/* Results Panel */}
              {videoResults.length > 0 && (
                <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm overflow-hidden">
                  <button onClick={() => setShowVideoResults(p => !p)} className="w-full flex items-center justify-between px-6 py-4 hover:bg-[#f5f5fc] transition-colors">
                    <div className="flex items-center gap-2.5">
                      {showVideoResults ? <ChevronDown size={15} className="text-[#5a5a7a]" /> : <ChevronRight size={15} className="text-[#5a5a7a]" />}
                      <span className="text-sm font-medium text-[#0f0f23]">수집 결과</span>
                      <span className="text-xs text-[#1a1a2e]">{videoResults.filter(v => v.status === 'completed').length}개 완료</span>
                    </div>
                    {!isProcessing && videoResults.some(v => v.status === 'completed') && <CheckCircle2 size={12} className="text-emerald-500" />}
                  </button>
                  {showVideoResults && (
                    <div className="border-t border-[#e0e1ef]">
                      <div className="flex items-center justify-between px-6 py-3 border-b border-[#e0e1ef] bg-[#f2f3f8]/50">
                        <div className="flex gap-1">
                          {(['table','chart','raw'] as ResultTab[]).map(t => (
                            <button key={t} onClick={() => setVideoResultTab(t)} className={`px-3 py-1 rounded text-xs font-medium transition-all ${videoResultTab === t ? 'bg-violet-600 text-white' : 'text-[#5a5a7a] hover:text-[#5a5a7a] hover:bg-[#f0f0fa]'}`}>
                              {t === 'table' ? 'TABLE' : t === 'chart' ? 'CHART' : 'RAW DATA'}
                            </button>
                          ))}
                        </div>
                        <div className="flex gap-1.5">
                          <button onClick={handleDownloadExcel} className="flex items-center gap-1 px-2.5 py-1 bg-[#f0f0f8] hover:bg-[#eaeaf4] text-[#1a1a2e] hover:text-[#0f0f23] rounded text-xs transition-all"><FileSpreadsheet size={11} /> Excel</button>
                          <button onClick={() => { const hdr = '제목\t채널\t조회수\t좋아요\t댓글'; const rows = videoResults.map(r => [r.title, r.channelTitle, r.viewCount, r.likeCount, r.commentCount].join('\t')); navigator.clipboard.writeText([hdr, ...rows].join('\n')); }} className="flex items-center gap-1 px-2.5 py-1 bg-[#f0f0f8] hover:bg-[#eaeaf4] text-[#1a1a2e] hover:text-[#0f0f23] rounded text-xs transition-all"><Clipboard size={11} /> 복사</button>
                        </div>
                      </div>
                      {videoResultTab === 'table' && (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse">
                            <thead className="bg-[#f4f5fb] text-[#5a5a7a] text-[11px]">
                              <tr>
                                <th className="px-6 py-3.5 font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Video</th>
                                <th className="px-6 py-3.5 font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Channel</th>
                                <th className="px-6 py-3.5 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Likes / Comments</th>
                                <th className="px-6 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Views</th>
                                <th className="px-6 py-3.5 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Detail</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#ececf5]">
                              {videoResults.map(v => (
                                <tr key={v.videoId} className="hover:bg-[#f5f5fc] transition-colors group">
                                  <td className="px-6 py-3.5 flex items-center gap-3">
                                    {v.thumbnail ? <img src={v.thumbnail} className={`rounded-lg object-cover border border-[#e0e1ef] shrink-0 ${v.isShort ? 'w-7 h-10' : 'w-14 h-9'}`} /> : <div className="w-8 h-8 bg-[#f0f1f8] rounded-lg flex items-center justify-center shrink-0"><Loader2 className="animate-spin text-[#1a1a2e]" size={13} /></div>}
                                    <div className="min-w-0">
                                      <div className="text-[12px] font-semibold text-[#3a3a5a] group-hover:text-violet-600 transition-colors truncate max-w-[280px]">{v.title}</div>
                                      <div className="text-[10px] text-[#1a1a2e] font-mono mt-0.5">{v.status === 'error' ? v.error : v.videoId}</div>
                                    </div>
                                  </td>
                                  <td className="px-6 py-4 text-[13px] text-[#1a1a2e]">{v.channelTitle || '—'}</td>
                                  <td className="px-6 py-3.5 text-center">
                                    <div className="text-xs text-violet-600 flex items-center justify-center gap-1"><ThumbsUp size={10} /> {v.likeCount.toLocaleString()}</div>
                                    <div className="text-[10px] text-[#1a1a2e] flex items-center justify-center gap-1 mt-0.5"><MessageSquare size={10} /> {v.commentCount.toLocaleString()}</div>
                                  </td>
                                  <td className="px-6 py-3.5 text-right text-sm font-semibold text-[#1a1a2e] tabular-nums">{v.viewCount.toLocaleString()}</td>
                                  <td className="px-6 py-3.5 text-center flex items-center justify-center gap-1.5">
                                    <button disabled={v.status !== 'completed'} onClick={() => setSelectedVideo(v)} className="p-1.5 bg-[#f0f0f8] hover:bg-[#eaeaf4] text-[#1a1a2e] rounded-lg transition-all disabled:opacity-20 active:scale-90"><Eye size={13} /></button>
                                    <a href={v.isShort ? `https://youtube.com/shorts/${v.videoId}` : `https://youtube.com/watch?v=${v.videoId}`} target="_blank" className="p-1.5 bg-[#f0f0f8] hover:bg-violet-600 text-[#1a1a2e] hover:text-white rounded-lg transition-all"><ExternalLink size={13} /></a>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                      {videoResultTab === 'chart' && (
                        <div className="p-6">
                          {(() => {
                            const done = videoResults.filter(v => v.status === 'completed');
                            if (!done.length) return <p className="text-xs text-[#1a1a2e] text-center py-8">완료된 영상이 없습니다.</p>;
                            const maxViews = Math.max(...done.map(v => v.viewCount), 1);
                            return (
                              <div>
                                <p className="text-[12px] font-semibold text-[#3a3a5a] mb-3 flex items-center gap-1.5"><Eye size={12} className="text-violet-600" /> 조회수 분포</p>
                                <div className="space-y-2">
                                  {done.slice(0, 20).map(v => (
                                    <div key={v.videoId} className="flex items-center gap-3">
                                      <span className="text-xs text-[#1a1a2e] w-36 truncate shrink-0">{v.title}</span>
                                      <div className="flex-1 bg-[#f0f0f8] rounded-full h-1.5 overflow-hidden">
                                        <div className="h-full bg-violet-500 rounded-full transition-all duration-500" style={{ width: `${(v.viewCount / maxViews) * 100}%` }} />
                                      </div>
                                      <span className="text-xs text-[#1a1a2e] w-20 text-right tabular-nums shrink-0">{v.viewCount.toLocaleString()}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      )}
                      {videoResultTab === 'raw' && (
                        <pre className="p-6 text-[11px] text-[#5a5a7a] overflow-auto max-h-96 font-mono leading-relaxed">{JSON.stringify(videoResults.map(v => ({ videoId: v.videoId, title: v.title, viewCount: v.viewCount, likeCount: v.likeCount, commentCount: v.commentCount, status: v.status })), null, 2)}</pre>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : false ? (
            /* ── 광고 분석 탭 (제거됨) ─────────────────────────────────────────── */
            <div className="space-y-6 animate-in fade-in duration-300">
              {/* Header */}
              <div>
                <h2 className="text-[22px] font-bold text-[#0f0f23] tracking-tight">채널 광고 분석</h2>
                <p className="text-[13px] text-[#5a5a7a] mt-1">채널별 광고 영상 수 및 광고 비율 분석</p>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-5 gap-5">
                {/* Left: list input */}
                <div className="xl:col-span-3 bg-white rounded-xl border border-[#e4e5f0] shadow-sm p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <label className="text-[12px] font-semibold text-[#3a3a5a] flex items-center gap-1.5">
                      <List size={13} className="text-violet-600" /> Channel List
                      {adList.length > 0 && <span className="bg-violet-50 text-violet-700 px-1.5 py-0.5 rounded text-[10px]">{adList.length}</span>}
                    </label>
                    {adList.length > 0 && (
                      <button onClick={clearAdList} className="text-xs text-[#1a1a2e] hover:text-red-600 transition-colors flex items-center gap-1"><Trash2 size={11} /> 전체 삭제</button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={adDraft}
                      onChange={e => setAdDraft(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && addAdItem()}
                      placeholder="UC코드 또는 채널 URL 입력 후 Enter"
                      className="flex-1 bg-[#f0f0f8] border border-[#d4d5e2] rounded-lg px-3 py-2 text-[13px] text-[#1a1a2e] font-mono placeholder:text-[#a8a8c0] focus:outline-none focus:border-violet-500/50 focus:ring-1 focus:ring-violet-500/20"
                    />
                    <button onClick={addAdItem} className="flex items-center gap-1.5 px-3 py-2 bg-violet-600 hover:bg-violet-500 text-white text-xs rounded-lg transition-all active:scale-95"><Plus size={13} /> 추가</button>
                  </div>
                  <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                    {adList.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-10 text-[#1a1a2e] space-y-2"><List size={26} strokeWidth={1} /><p className="text-xs">채널을 추가하세요</p></div>
                    ) : adList.map((ch, i) => (
                      <div key={i} className="flex items-center gap-2 bg-[#f2f2f8] hover:bg-[#eeeef8] border border-[#e0e1ef] rounded-lg px-3 py-2 group transition-colors">
                        <div className="w-1.5 h-1.5 bg-[#eeeffe] rounded-full shrink-0" />
                        <span className="flex-1 text-xs font-mono text-[#5a5a7a] truncate">{ch}</span>
                        <button onClick={() => removeAdItem(i)} className="opacity-0 group-hover:opacity-100 text-[#1a1a2e] hover:text-red-600 transition-all"><X size={13} /></button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Right: options + run */}
                <div className="xl:col-span-2 flex flex-col gap-4">
                  {/* Date filter */}
                  <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm p-5 space-y-4">
                    <div className="flex items-center justify-between pb-2 border-b border-[#e0e1ef]">
                      <h3 className="text-xs font-medium text-[#0f0f23] flex items-center gap-1.5"><Calendar size={13} className="text-violet-600" /> 분석 기간</h3>
                      <button
                        onClick={() => setAdUseDateFilter(!adUseDateFilter)}
                        className={`px-2.5 py-0.5 rounded-full text-xs font-medium transition-all ${adUseDateFilter ? 'bg-violet-600 text-white' : 'bg-[#f0f0f8] text-[#5a5a7a]'}`}
                      >
                        {adUseDateFilter ? 'Enabled' : 'Disabled'}
                      </button>
                    </div>
                    <div className={`grid grid-cols-4 gap-1.5 transition-opacity ${!adUseDateFilter ? 'opacity-30 pointer-events-none' : ''}`}>
                      {(['all', '90d', '30d', '7d'] as AnalysisPeriod[]).map(p => (
                        <button key={p} onClick={() => setAdPeriod(p)} className={`py-2 text-xs font-medium rounded-lg transition-all ${adPeriod === p ? 'bg-white text-black' : 'bg-[#f0f0f8] text-[#1a1a2e] hover:bg-[#eaeaf4] hover:text-[#1a1a2e]'}`}>
                          {periodLabels[p]}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mt-auto">
                    <button
                      onClick={handleAdStart}
                      disabled={isProcessing}
                      className="w-full bg-violet-600 hover:bg-violet-500 text-white py-3.5 rounded-lg font-medium text-sm flex items-center justify-center gap-2.5 transition-all active:scale-95 disabled:opacity-50"
                    >
                      {isProcessing ? <Loader2 className="animate-spin" size={16} /> : <Play fill="currentColor" size={14} />}
                      {isProcessing ? '분석 중...' : '광고 분석 시작'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Progress */}
              {isProcessing && adResults.length > 0 && (
                <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm p-5 space-y-3 animate-in fade-in duration-300">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-sm font-medium text-[#0f0f23]"><Loader2 size={14} className="animate-spin text-violet-600" /> 분석 진행 중</div>
                    <span className="text-xs text-[#5a5a7a] tabular-nums">{adDone} / {adTotal} 완료 · {adProgress}%</span>
                  </div>
                  <div className="w-full bg-white/8 rounded-full h-1 overflow-hidden">
                    <div className="h-full bg-violet-500 rounded-full transition-all duration-700" style={{ width: `${adProgress}%` }} />
                  </div>
                </div>
              )}

              {/* Results Panel */}
              {adResults.length > 0 && (
                <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm overflow-hidden">
                  <button onClick={() => setShowAdResults(p => !p)} className="w-full flex items-center justify-between px-6 py-4 hover:bg-[#f5f5fc] transition-colors">
                    <div className="flex items-center gap-2.5">
                      {showAdResults ? <ChevronDown size={15} className="text-[#5a5a7a]" /> : <ChevronRight size={15} className="text-[#5a5a7a]" />}
                      <span className="text-sm font-medium text-[#0f0f23]">광고 분석 결과</span>
                      <span className="text-xs text-[#1a1a2e]">{adResults.filter(r => r.status === 'completed').length}개 완료</span>
                    </div>
                    {!isProcessing && adResults.some(r => r.status === 'completed') && <CheckCircle2 size={12} className="text-emerald-500" />}
                  </button>
                  {showAdResults && (
                    <div className="border-t border-[#e0e1ef]">
                      <div className="flex items-center justify-between px-6 py-3 border-b border-[#e0e1ef] bg-[#f2f3f8]/50">
                        <div className="flex gap-1">
                          {(['table','chart','raw'] as ResultTab[]).map(t => (
                            <button key={t} onClick={() => setAdResultTab(t)} className={`px-3 py-1 rounded text-xs font-medium transition-all ${adResultTab === t ? 'bg-violet-600 text-white' : 'text-[#5a5a7a] hover:text-[#5a5a7a] hover:bg-[#f0f0fa]'}`}>
                              {t === 'table' ? 'TABLE' : t === 'chart' ? 'CHART' : 'RAW DATA'}
                            </button>
                          ))}
                        </div>
                        <button onClick={handleDownloadExcel} className="flex items-center gap-1 px-2.5 py-1 bg-[#f0f0f8] hover:bg-[#eaeaf4] text-[#1a1a2e] hover:text-[#0f0f23] rounded text-xs transition-all"><FileSpreadsheet size={11} /> Excel</button>
                      </div>
                      {adResultTab === 'table' && (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse">
                            <thead className="bg-[#f4f5fb] text-[#5a5a7a] text-[11px]">
                              <tr>
                                <th className="px-6 py-3.5 font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Channel</th>
                                <th className="px-6 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Total Videos</th>
                                <th className="px-6 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Ad Videos</th>
                                <th className="px-6 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Ad Ratio</th>
                                <th className="px-6 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Avg Ad Views</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#ececf5]">
                              {adResults.map(r => (
                                <tr key={r.channelId} className="hover:bg-[#f5f5fc] transition-colors group">
                                  <td className="px-6 py-3.5 flex items-center gap-3">
                                    {r.thumbnail ? <img src={r.thumbnail} className="w-8 h-8 rounded-lg object-cover border border-[#e0e1ef] shrink-0" /> : <div className="w-8 h-8 bg-[#f0f1f8] rounded-lg flex items-center justify-center shrink-0"><Loader2 className="animate-spin text-[#1a1a2e]" size={13} /></div>}
                                    <div className="min-w-0">
                                      <div className="text-[12px] font-semibold text-[#3a3a5a] truncate max-w-[200px] group-hover:text-violet-600 transition-colors">{r.channelName}</div>
                                      <div className="text-[10px] text-[#1a1a2e] font-mono mt-0.5 truncate max-w-[180px]">{r.status === 'error' ? <span className="text-red-600">{r.error}</span> : r.channelId}</div>
                                    </div>
                                  </td>
                                  <td className="px-6 py-4 text-right text-[13px] text-[#1a1a2e] tabular-nums">{r.status === 'completed' ? r.totalVideoCount.toLocaleString() : '—'}</td>
                                  <td className="px-6 py-4 text-right text-[13px] text-violet-600 tabular-nums font-medium">{r.status === 'completed' ? r.totalAdCount.toLocaleString() : '—'}</td>
                                  <td className="px-6 py-3.5 text-right">
                                    {r.status === 'completed' ? (
                                      <span className={`text-xs font-semibold ${r.adRatio >= 50 ? 'text-red-600' : r.adRatio >= 20 ? 'text-yellow-400' : 'text-emerald-600'}`}>
                                        {r.adRatio.toFixed(1)}%
                                      </span>
                                    ) : '—'}
                                  </td>
                                  <td className="px-6 py-4 text-right text-[13px] text-[#5a5a7a] tabular-nums">{r.status === 'completed' && r.avgAdViews > 0 ? r.avgAdViews.toLocaleString() : '—'}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                      {adResultTab === 'chart' && (
                        <div className="p-6 space-y-6">
                          {(() => {
                            const done = adResults.filter(r => r.status === 'completed');
                            if (!done.length) return <p className="text-xs text-[#1a1a2e] text-center py-8">완료된 채널이 없습니다.</p>;
                            const maxAd = Math.max(...done.map(r => r.totalAdCount), 1);
                            return (
                              <>
                                <div>
                                  <p className="text-[12px] font-semibold text-[#3a3a5a] mb-3">광고 영상 수</p>
                                  <div className="space-y-2">
                                    {done.map(r => (
                                      <div key={r.channelId} className="flex items-center gap-3">
                                        <span className="text-xs text-[#5a5a7a] w-28 truncate shrink-0">{r.channelName}</span>
                                        <div className="flex-1 bg-[#f0f0f8] rounded-full h-1.5 overflow-hidden">
                                          <div className="h-full bg-violet-500 rounded-full transition-all duration-500" style={{ width: `${(r.totalAdCount / maxAd) * 100}%` }} />
                                        </div>
                                        <span className="text-xs text-[#1a1a2e] w-16 text-right shrink-0 tabular-nums">{r.totalAdCount}</span>
                                        <span className={`text-xs w-14 text-right shrink-0 font-medium ${r.adRatio >= 50 ? 'text-red-600' : r.adRatio >= 20 ? 'text-yellow-400' : 'text-emerald-600'}`}>{r.adRatio.toFixed(1)}%</span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </>
                            );
                          })()}
                        </div>
                      )}
                      {adResultTab === 'raw' && (
                        <pre className="p-6 text-[11px] text-[#5a5a7a] overflow-auto max-h-96 font-mono leading-relaxed">{JSON.stringify(adResults.map(r => ({ channelId: r.channelId, channelName: r.channelName, totalVideoCount: r.totalVideoCount, totalAdCount: r.totalAdCount, adRatio: r.adRatio, avgAdViews: r.avgAdViews, status: r.status })), null, 2)}</pre>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

          ) : activeTab === 'live-config' ? (
            /* ── 라이브 지표 분석 탭 (CHZZK/SOOP · softc) ──────────────────── */
            <div className="space-y-6 animate-in fade-in duration-300">
              {/* Header */}
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-[22px] font-bold text-[#0f0f23] tracking-tight">라이브 지표 분석</h2>
                  <p className="text-[13px] text-[#5a5a7a] mt-1">CHZZK / SOOP 방송 시청자 지표 수집 · viewership.softc.one</p>
                </div>
                {liveMode === 'backend' && (localAgentRunning ? (
                  <div className="flex items-center gap-2 px-3 py-1.5 bg-emerald-500/10 border border-emerald-500/20 rounded-lg">
                    <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse" />
                    <span className="text-xs text-emerald-600 font-medium">로컬 에이전트 연결됨</span>
                  </div>
                ) : (
                  <button
                    onClick={() => setShowInstallModal(true)}
                    className="flex items-center gap-2 px-3 py-1.5 bg-orange-50 border border-orange-500/30 rounded-lg hover:bg-orange-500/20 transition-colors"
                  >
                    <span className="w-1.5 h-1.5 bg-orange-400 rounded-full animate-pulse" />
                    <span className="text-xs text-orange-600 font-medium">로컬 에이전트 설치 필요</span>
                  </button>
                ))}
              </div>

              {/* 로컬 에이전트 배너 */}
              {softcExtVersion ? (
                /* SoftC 크롬 확장 연결됨 (테스트) — 최우선 */
                <div className="flex items-center gap-2 px-4 py-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl">
                  <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse" />
                  <span className="text-xs text-emerald-600 font-medium">SoftC 크롬 확장 연결됨 (v{softcExtVersion} · 테스트) · 내 크롬에서 직접 수집, undetected_chromedriver 불필요</span>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-violet-50 border border-violet-200 rounded-xl">
                  <span className="text-xs text-violet-700">테스트: SoftC 크롬 확장을 설치하면 에이전트 없이 내 크롬에서 바로 수집합니다. 설치 후 이 페이지를 새로고침하세요.</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <a href={SOFTC_EXTENSION_ZIP_URL} className="px-2.5 py-1 bg-violet-600 hover:bg-violet-700 text-white text-[11px] rounded-lg">확장 다운로드(zip)</a>
                    <a href={SOFTC_EXTENSION_GUIDE_URL} target="_blank" rel="noreferrer" className="px-2.5 py-1 bg-white border border-violet-200 text-violet-700 text-[11px] rounded-lg">설치 방법</a>
                  </div>
                </div>
              )}
              {softcExtVersion ? null : softcLocalRunning ? (
                /* SoftC 연결됨 — 최우선 */
                <div className="flex items-center gap-2 px-4 py-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl">
                  <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse" />
                  <span className="text-xs text-emerald-600 font-medium">SoftC 에이전트 연결됨 (port 8002) · headless=False 수집 모드</span>
                </div>
              ) : localAgentRunning ? (
                /* tubemetric-agent 연결됨 — all-in-one 설치로 충분 */
                <div className="flex items-center justify-between px-4 py-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl">
                  <div className="flex items-center gap-2">
                    <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse" />
                    <span className="text-xs text-emerald-600 font-medium">라이브 에이전트 연결됨 (port 8001) · Playwright 수집 모드</span>
                  </div>
                  <button
                    onClick={() => setShowSoftcInstallModal(true)}
                    className="shrink-0 px-2.5 py-1 bg-[#f0f0f8] hover:bg-orange-50 text-[#8888a8] hover:text-orange-600 text-[11px] rounded-lg transition-colors border border-[#e0e1ef]"
                  >
                    SoftC 업그레이드 (선택)
                  </button>
                </div>
              ) : (
                /* 에이전트 없음 — 설치 필요 */
                <div className="bg-orange-500/5 border border-orange-200 rounded-xl p-4 flex items-start gap-3">
                  <AlertCircle size={16} className="text-orange-600 mt-0.5 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-orange-600">로컬 에이전트가 필요합니다</p>
                    <p className="text-xs text-[#5a5a7a] mt-1">
                      로컬 에이전트 설치 탭에서 전체 패키지를 설치하면 바로 수집 가능합니다.
                    </p>
                  </div>
                  <button
                    onClick={() => setActiveTab('install')}
                    className="shrink-0 px-3 py-1.5 bg-violet-600 hover:bg-violet-700 text-white text-xs font-medium rounded-lg transition-colors"
                  >
                    설치 탭으로 이동
                  </button>
                </div>
              )}

              {/* SoftC 에이전트 설치 모달 */}
              {showSoftcInstallModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
                  <div className="bg-white border border-[#d4d5e2] rounded-2xl p-7 w-full max-w-md mx-4 shadow-2xl">
                    <div className="flex items-center justify-between mb-5">
                      <h3 className="text-base font-semibold text-[#0f0f23] flex items-center gap-2">
                        <ShieldCheck size={18} className="text-orange-600" />
                        TubeMetric SoftC Scraper 설치
                      </h3>
                      <button onClick={() => { setShowSoftcInstallModal(false); setWaitingForSoftcAgent(false); }} className="text-[#8888a8] hover:text-[#1a1a2e]">
                        <X size={18} />
                      </button>
                    </div>
                    <div className="space-y-4 text-xs text-[#5a5a7a]">
                      <p>라이브 지표를 PC의 Chrome으로 직접 수집하는 에이전트입니다.</p>
                      <div className="bg-[#f0f0f8] rounded-lg p-3 space-y-1.5">
                        <p className="flex items-center gap-2"><CheckCircle2 size={13} className="text-emerald-600" /> headless=False · 실제 Chrome 창 실행</p>
                        <p className="flex items-center gap-2"><CheckCircle2 size={13} className="text-emerald-600" /> undetected_chromedriver — bot 감지 우회</p>
                        <p className="flex items-center gap-2"><CheckCircle2 size={13} className="text-emerald-600" /> Windows 시작 시 자동 실행</p>
                        <p className="flex items-center gap-2"><Info size={13} className="text-[#8888a8]" /> PC에 Chrome이 설치되어 있어야 합니다</p>
                      </div>
                    </div>
                    <div className="mt-6 space-y-2">
                      {(detectOS() === 'windows' || detectOS() === 'other') && (
                        <a
                          href={SOFTC_INSTALLER_URLS.windows}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            setWaitingForSoftcAgent(true);
                            const stop = waitForSoftcAgent(() => {
                              setSoftcLocalRunning(true);
                              setShowSoftcInstallModal(false);
                              setWaitingForSoftcAgent(false);
                            });
                            setTimeout(stop, 180000);
                          }}
                          className="flex items-center justify-center gap-2 w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-lg transition-colors"
                        >
                          <Download size={15} />
                          Windows용 설치파일 다운로드 (.exe)
                        </a>
                      )}
                      {(detectOS() === 'macos' || detectOS() === 'other') && (
                        <a
                          href={SOFTC_INSTALLER_URLS.macos}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            setWaitingForSoftcAgent(true);
                            const stop = waitForSoftcAgent(() => {
                              setSoftcLocalRunning(true);
                              setShowSoftcInstallModal(false);
                              setWaitingForSoftcAgent(false);
                            });
                            setTimeout(stop, 180000);
                          }}
                          className="flex items-center justify-center gap-2 w-full py-2.5 bg-[#eeeffe] hover:bg-violet-100 text-violet-700 text-sm font-medium rounded-lg transition-colors"
                        >
                          <Download size={15} />
                          macOS용 설치파일 다운로드 (.pkg)
                        </a>
                      )}
                    </div>
                    {waitingForSoftcAgent && (
                      <div className="mt-4 flex items-center gap-2 text-xs text-[#8888a8]">
                        <Loader2 size={13} className="animate-spin" />
                        설치 후 에이전트 연결 대기 중... (자동으로 감지됩니다)
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 설치 모달 */}
              {showInstallModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
                  <div className="bg-white border border-[#d4d5e2] rounded-2xl p-7 w-full max-w-md mx-4 shadow-2xl">
                    <div className="flex items-center justify-between mb-5">
                      <h3 className="text-base font-semibold text-[#0f0f23] flex items-center gap-2">
                        <ShieldCheck size={18} className="text-orange-600" />
                        TubeMetric Local Agent 설치
                      </h3>
                      <button onClick={() => { setShowInstallModal(false); setWaitingForAgent(false); }} className="text-[#8888a8] hover:text-[#1a1a2e]">
                        <X size={18} />
                      </button>
                    </div>

                    <div className="space-y-4 text-xs text-[#5a5a7a]">
                      <p>라이브 지표 · Instagram · TikTok 분석에 필요한 모든 에이전트를 한 번에 설치합니다.</p>
                      <div className="bg-[#f0f0f8] rounded-lg p-3 space-y-1.5">
                        <p className="flex items-center gap-2"><CheckCircle2 size={13} className="text-emerald-600" /> Python 런타임 및 모든 패키지 내장</p>
                        <p className="flex items-center gap-2"><CheckCircle2 size={13} className="text-emerald-600" /> 라이브 지표(8001) + Instagram·TikTok(8003) 동시 설치</p>
                        <p className="flex items-center gap-2"><CheckCircle2 size={13} className="text-emerald-600" /> Windows 시작 시 자동 실행</p>
                        <p className="flex items-center gap-2"><CheckCircle2 size={13} className="text-emerald-600" /> 본인 IP/VPN으로 수집 (차단 우회)</p>
                      </div>
                    </div>

                    <div className="mt-6 space-y-2">
                      {/* OS별 다운로드 버튼 */}
                      {(detectOS() === 'windows' || detectOS() === 'other') && (
                        <a
                          href={ALL_INSTALLER_URLS.windows}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            setWaitingForAgent(true);
                            const stop = waitForLocalAgent(() => {
                              setLocalAgentRunning(true);
                              setShowInstallModal(false);
                              setWaitingForAgent(false);
                            });
                            // 3분 후 자동 중단
                            setTimeout(stop, 180000);
                          }}
                          className="flex items-center justify-center gap-2 w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-lg transition-colors"
                        >
                          <Download size={15} />
                          Windows용 설치파일 다운로드 (.exe)
                        </a>
                      )}
                      {(detectOS() === 'macos' || detectOS() === 'other') && (
                        <a
                          href={ALL_INSTALLER_URLS.macos}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            setWaitingForAgent(true);
                            const stop = waitForLocalAgent(() => {
                              setLocalAgentRunning(true);
                              setShowInstallModal(false);
                              setWaitingForAgent(false);
                            });
                            setTimeout(stop, 180000);
                          }}
                          className="flex items-center justify-center gap-2 w-full py-2.5 bg-[#eeeffe] hover:bg-violet-100 text-violet-700 text-sm font-medium rounded-lg transition-colors"
                        >
                          <Download size={15} />
                          macOS용 설치파일 다운로드 (.pkg)
                        </a>
                      )}
                    </div>

                    {waitingForAgent && (
                      <div className="mt-4 flex items-center gap-2 text-xs text-[#8888a8]">
                        <Loader2 size={13} className="animate-spin" />
                        설치 후 에이전트 연결 대기 중... (자동으로 감지됩니다)
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 가이드 토글 */}
              <div className="bg-white border border-[#e0e1ef] rounded-xl overflow-hidden">
                <button
                  onClick={() => setShowSoftcGuide(v => !v)}
                  className="w-full flex items-center justify-between px-5 py-3.5 hover:bg-[#eeeef8] transition-colors"
                >
                  <p className="text-[12px] font-semibold text-[#3a3a5a] flex items-center gap-2">
                    <Info size={13} className="text-orange-600" />
                    로컬 에이전트 사용 가이드
                  </p>
                  <span className={`text-[#8888a8] transition-transform ${showSoftcGuide ? 'rotate-180' : ''}`}>▾</span>
                </button>

                {showSoftcGuide && (
                  <div className="px-5 pb-5 space-y-3 border-t border-[#e0e1ef]">
                    <div className="space-y-2 text-xs text-[#1a1a2e] pt-3">
                      <p className="font-medium text-[#0f0f23]">로컬 에이전트 (TubeMetric SoftC Scraper)</p>
                      <p>① 위 [설치하기]에서 OS에 맞는 파일을 다운받아 설치합니다.</p>
                      <p>② 설치 완료 후 자동 실행되며 포트 <code className="bg-white/8 px-1.5 py-0.5 rounded">8002</code>에서 서버가 시작됩니다.</p>
                      <p>③ 연결됨 표시가 나타나면 크리에이터 ID를 입력하고 수집을 시작합니다.</p>
                      <div className="bg-[#f0f0f8] rounded-lg p-3 space-y-1.5 mt-2">
                        <p className="flex items-center gap-2"><CheckCircle2 size={12} className="text-emerald-600 shrink-0" /> headless=False — 실제 Chrome 창이 열려 수집합니다</p>
                        <p className="flex items-center gap-2"><CheckCircle2 size={12} className="text-emerald-600 shrink-0" /> undetected_chromedriver — bot 탐지 우회</p>
                        <p className="flex items-center gap-2"><CheckCircle2 size={12} className="text-emerald-600 shrink-0" /> 페이지네이션 자동 처리 · 100행 기준 강제 다음 페이지</p>
                        <p className="flex items-center gap-2"><CheckCircle2 size={12} className="text-emerald-600 shrink-0" /> 실패 시 자동 재시도 (최대 2회)</p>
                        <p className="flex items-center gap-2"><Info size={12} className="text-[#8888a8] shrink-0" /> PC에 Google Chrome이 설치되어 있어야 합니다</p>
                        <p className="flex items-center gap-2"><Info size={12} className="text-[#8888a8] shrink-0" /> Windows 시작 시 자동 실행, macOS LaunchAgent 등록</p>
                      </div>
                      <p className="text-[#8888a8]">크리에이터 ID 형식: <code className="bg-white/8 px-1 rounded">chzzk:채널ID</code> 또는 <code className="bg-white/8 px-1 rounded">soop:아이디</code></p>
                    </div>
                  </div>
                )}
              </div>

              {/* 작동 방식 (가이드 내부로 이동 — 하위 호환용 빈 div 유지) */}
              <div className="bg-white border border-[#e0e1ef] rounded-xl p-5 space-y-3" style={{display:'none'}}>
                <p className="text-[12px] font-semibold text-[#3a3a5a] flex items-center gap-2"><Tv2 size={13} className="text-orange-500" /> 작동 방식</p>
                <div className="space-y-1.5 text-xs text-[#1a1a2e]">
                  <p>① 아래에서 플랫폼(CHZZK/SOOP)과 크리에이터 ID를 입력합니다.</p>
                  <p>② 로컬 에이전트가 <strong>Chrome</strong>으로 <code className="bg-white/8 px-1.5 py-0.5 rounded">viewership.softc.one</code>에서 데이터를 수집합니다.</p>
                  <p>③ 평균 시청자 수, 최고 시청자 수, 방송 시간 등의 지표가 표시됩니다.</p>
                </div>
                <div className="border-t border-[#e0e1ef] pt-3 text-[10px] text-[#5a5a7a]">
                  입력 형식: <code className="bg-white/8 px-1 rounded">크리에이터ID</code> 또는 <code className="bg-white/8 px-1 rounded">chzzk:ID</code> / <code className="bg-white/8 px-1 rounded">soop:ID</code>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-5 gap-5">
                {/* Left: creator input */}
                <div className="xl:col-span-3 bg-white rounded-xl border border-[#e4e5f0] shadow-sm p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <label className="text-[12px] font-semibold text-[#3a3a5a] flex items-center gap-1.5">
                      <Tv2 size={13} className="text-orange-500" /> Creator List
                      {liveList.length > 0 && <span className="bg-orange-500/20 text-orange-600 px-1.5 py-0.5 rounded text-[10px]">{liveList.length}</span>}
                    </label>
                    {liveList.length > 0 && (
                      <button onClick={clearLiveList} className="text-xs text-[#5a5a7a] hover:text-red-600 transition-colors flex items-center gap-1"><Trash2 size={11} /> 전체 삭제</button>
                    )}
                  </div>


                  <div className="flex gap-2">
                    <CreatorAutocomplete
                      value={liveDraft}
                      onChange={setLiveDraft}
                      onCommit={addLiveItem}
                      onAddMultiple={vals => { const parsed = vals.map(v => parseLiveUrl(v)).filter(Boolean); setLiveInput(prev => { const add = parsed.join('\n'); return prev ? prev + '\n' + add : add; }); setLiveDraft(''); }}
                      creators={creators}
                      field="live"
                      placeholder="CHZZK·SOOP URL 또는 크리에이터명 입력 (여러 줄 붙여넣기 가능)"
                      className="w-full bg-[#f0f0f8] border border-[#d4d5e2] rounded-lg px-3 py-2 text-[13px] text-[#1a1a2e] font-mono placeholder:text-[#a8a8c0] focus:outline-none focus:border-orange-500/50 focus:ring-1 focus:ring-orange-500/20"
                    />
                    <button onClick={addLiveItem} className="flex items-center gap-1.5 px-3 py-2 bg-orange-600 hover:bg-orange-500 text-white text-xs rounded-lg transition-all active:scale-95"><Plus size={13} /> 추가</button>
                  </div>
                  <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                    {liveList.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-10 text-[#5a5a7a] space-y-2"><Tv2 size={26} strokeWidth={1} /><p className="text-xs">크리에이터를 추가하세요</p></div>
                    ) : liveList.map((u, i) => (
                      <div key={i} className="flex items-center gap-2 bg-[#f2f2f8] hover:bg-[#eeeef8] border border-[#e0e1ef] rounded-lg px-3 py-2 group transition-colors">
                        <span className={`text-xs shrink-0 px-1.5 py-0.5 rounded ${u.includes('soop') ? 'bg-purple-500/20 text-purple-400' : 'bg-blue-500/20 text-blue-400'}`}>
                          {u.includes('soop:') ? 'SOOP' : u.includes('chzzk:') ? 'CHZZK' : livePlatform.toUpperCase()}
                        </span>
                        <span className="flex-1 text-xs font-mono text-[#1a1a2e] truncate">{u.includes(':') ? u.split(':')[1] : u}</span>
                        <button onClick={() => removeLiveItem(i)} className="opacity-0 group-hover:opacity-100 text-[#5a5a7a] hover:text-red-600 transition-all"><X size={13} /></button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Right: date range + run */}
                <div className="xl:col-span-2 flex flex-col gap-4">
                  {/* 날짜 범위 */}
                  <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm p-5 space-y-4">
                    <h3 className="text-xs font-medium text-[#0f0f23] flex items-center gap-1.5"><CalendarDays size={13} className="text-orange-500" /> 수집 기간</h3>
                    <div className="space-y-3">
                      <div className="group relative bg-[#f0f0f8] border border-[#e0e1ef] hover:border-orange-500/30 rounded-xl p-3 transition-all">
                        <label className="absolute -top-2 left-3 bg-white px-1.5 text-xs text-[#5a5a7a] group-hover:text-orange-600">Start</label>
                        <div className="flex items-center gap-2">
                          <Calendar size={13} className="text-orange-500 shrink-0" />
                          <input
                            type="date"
                            value={liveStartDate}
                            onChange={e => setLiveStartDate(e.target.value)}
                            className="w-full bg-transparent border-none text-[#1a1a2e] text-sm focus:ring-0 cursor-pointer outline-none [color-scheme:light]"
                          />
                        </div>
                      </div>
                      <div className="group relative bg-[#f0f0f8] border border-[#e0e1ef] hover:border-orange-500/30 rounded-xl p-3 transition-all">
                        <label className="absolute -top-2 left-3 bg-white px-1.5 text-xs text-[#5a5a7a] group-hover:text-orange-600">End</label>
                        <div className="flex items-center gap-2">
                          <Calendar size={13} className="text-orange-500 shrink-0" />
                          <input
                            type="date"
                            value={liveEndDate}
                            onChange={e => setLiveEndDate(e.target.value)}
                            className="w-full bg-transparent border-none text-[#1a1a2e] text-sm focus:ring-0 cursor-pointer outline-none [color-scheme:light]"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Status */}
                  {liveJobStatus !== 'idle' && (
                    <div className={`flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-medium ${
                      liveJobStatus === 'submitting' ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20' :
                      liveJobStatus === 'done'       ? 'bg-emerald-50 text-emerald-700 border border-emerald-500/20' :
                                                       'bg-red-50 text-red-700 border border-red-500/20'
                    }`}>
                      {liveJobStatus === 'submitting' && <Loader2 size={13} className="animate-spin shrink-0" />}
                      {liveJobStatus === 'done'  && <CheckCircle2 size={13} className="shrink-0" />}
                      {liveJobStatus === 'error' && <AlertCircle size={13} className="shrink-0" />}
                      <span>{{
                        submitting: softcExtVersion ? `softc.one에서 수집 중... (크롬 확장)${liveProgressMsg ? ` · ${liveProgressMsg}` : ''}` : softcLocalRunning ? 'softc.one에서 수집 중... (headless=False Chrome)' : 'softc.one에서 수집 중... (Playwright)',
                        done:       '완료! 아래에서 결과를 확인하세요.',
                        error:      liveErrorMsg ? `오류: ${liveErrorMsg}` : '백엔드 연결 실패 또는 수집 오류',
                        idle:       '',
                      }[liveJobStatus]}</span>
                    </div>
                  )}

                  {/* 테스트: 확장 프로그램이 탐지한 softc.one 내부 API 호출 목록 (향후 JSON API 직접 호출 전환용) */}
                  {liveApiCaptures.length > 0 && (
                    <details className="text-[11px] text-[#5a5a7a] bg-[#f7f7fc] border border-[#ececf6] rounded-xl px-3 py-2">
                      <summary className="cursor-pointer font-medium">softc.one 내부 API 탐지 결과 ({liveApiCaptures.length}건 · 테스트용)</summary>
                      <div className="mt-2 space-y-2 max-h-64 overflow-auto">
                        {liveApiCaptures.map((c, i) => (
                          <div key={i} className="border-t border-[#ececf6] pt-2">
                            <div className="font-mono break-all">{c.method} {c.status} {c.url}</div>
                            <div className="text-[#a0a0b8]">{c.contentType} · {c.size.toLocaleString()} bytes</div>
                            <pre className="mt-1 whitespace-pre-wrap break-all text-[10px] bg-white border border-[#ececf6] rounded p-1.5 max-h-24 overflow-auto">{c.preview.slice(0, 600)}</pre>
                          </div>
                        ))}
                      </div>
                      <button
                        onClick={() => {
                          const blob = new Blob([JSON.stringify(liveApiCaptures, null, 2)], { type: 'application/json' });
                          const a = document.createElement('a');
                          a.href = URL.createObjectURL(blob);
                          a.download = `softc-api-captures-${Date.now()}.json`;
                          a.click();
                        }}
                        className="mt-2 px-2.5 py-1 bg-white border border-[#ececf6] rounded-lg"
                      >JSON 저장</button>
                    </details>
                  )}

                  <div className="mt-auto">
                    <button
                      onClick={handleLiveRequest}
                      disabled={liveJobStatus === 'submitting' || (!softcExtVersion && !softcLocalRunning && !localAgentRunning)}
                      className="w-full bg-orange-600 hover:bg-orange-500 disabled:opacity-50 text-white py-3.5 rounded-lg font-medium text-sm flex items-center justify-center gap-2.5 transition-all active:scale-95"
                    >
                      {liveJobStatus === 'submitting'
                        ? <Loader2 className="animate-spin" size={16} />
                        : <Tv2 size={16} />}
                      {liveJobStatus === 'submitting' ? '수집 중...' : '방송 지표 수집'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Results */}
              {liveResults.length > 0 && (
                <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm overflow-hidden">
                  <div className="flex items-center justify-between px-6 py-4 border-b border-[#e0e1ef]">
                    <div className="flex items-center gap-2.5">
                      <Tv2 size={14} className="text-orange-500" />
                      <span className="text-sm font-medium text-[#0f0f23]">수집 결과</span>
                      <span className="text-xs text-[#5a5a7a]">{liveResults.length}개 크리에이터</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button onClick={handleDownloadLiveExcel} className="flex items-center gap-1 px-2.5 py-1 bg-[#f0f0f8] hover:bg-[#eaeaf4] text-[#1a1a2e] hover:text-[#0f0f23] rounded text-xs transition-all"><FileSpreadsheet size={11} /> Excel</button>
                      <button onClick={() => { const hdr = '크리에이터\t플랫폼\t방송수\t평균시청자\t최고시청자\t총방송시간(h)'; const rows = liveResults.map(r => [r.creatorId, r.platform, r.streamCount, r.avgViewers, r.peakViewers, (r.totalDurationMin/60).toFixed(1)].join('\t')); navigator.clipboard.writeText([hdr, ...rows].join('\n')); }} className="flex items-center gap-1 px-2.5 py-1 bg-[#f0f0f8] hover:bg-[#eaeaf4] text-[#1a1a2e] hover:text-[#0f0f23] rounded text-xs transition-all"><Clipboard size={11} /> 복사</button>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-[#f4f5fb] text-[#5a5a7a] text-[11px]">
                        <tr>
                          <th className="px-6 py-3.5 font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Creator</th>
                          <th className="px-6 py-3.5 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Platform</th>
                          <th className="px-6 py-3.5 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">방송 수</th>
                          <th className="px-6 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">평균 시청자</th>
                          <th className="px-6 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">최고 시청자</th>
                          <th className="px-6 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">총 방송시간</th>
                          <th className="px-6 py-3.5 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Detail</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#ececf5]">
                        {liveResults.map(r => (
                          <tr key={`${r.platform}-${r.creatorId}`} className="hover:bg-[#f5f5fc] transition-colors group">
                            <td className="px-6 py-3.5">
                              <div className="flex items-center gap-2.5">
                                <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${r.platform === 'CHZZK' ? 'bg-blue-500/20' : 'bg-purple-500/20'}`}>
                                  <Tv2 size={14} className={r.platform === 'CHZZK' ? 'text-blue-400' : 'text-purple-400'} />
                                </div>
                                <div>
                                  <div className="text-xs font-medium text-[#1a1a2e] group-hover:text-orange-600 transition-colors">{r.creatorId}</div>
                                  {r.error && <div className="text-[10px] text-red-600 mt-0.5">{r.error}</div>}
                                </div>
                              </div>
                            </td>
                            <td className="px-6 py-3.5 text-center">
                              <span className={`text-[10px] px-2 py-0.5 rounded ${r.platform === 'CHZZK' ? 'bg-blue-500/10 text-blue-400' : 'bg-purple-500/10 text-purple-400'}`}>
                                {r.platform}
                              </span>
                            </td>
                            <td className="px-6 py-3.5 text-center">
                              <span className="bg-[#f0f0f8] px-2.5 py-1 rounded text-[#1a1a2e] text-xs border border-[#e0e1ef]">{r.streamCount}</span>
                            </td>
                            <td className="px-6 py-3.5 text-right text-sm font-semibold text-orange-600 tabular-nums">{r.avgViewers.toLocaleString()}</td>
                            <td className="px-6 py-4 text-right text-[13px] text-red-600 tabular-nums font-medium">{r.peakViewers.toLocaleString()}</td>
                            <td className="px-6 py-4 text-right text-[13px] text-[#1a1a2e] tabular-nums">{Math.round(r.totalDurationMin / 60)}시간 {r.totalDurationMin % 60}분</td>
                            <td className="px-6 py-3.5 text-center">
                              <button
                                onClick={() => setSelectedLiveCreator(r)}
                                disabled={!r.streamCount}
                                className="p-1.5 bg-[#f0f0f8] hover:bg-orange-600 hover:text-white text-[#1a1a2e] rounded-lg transition-all disabled:opacity-20 active:scale-90"
                              >
                                <Eye size={14} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

          ) : activeTab === 'relationship-config' ? (
            /* ── 채팅 참여자 관계도 (overlap · viewership.softc.one) 탭 ──────── */
            (() => {
              const result = ovResult;
              const nodes = result?.nodes ?? [];
              const links = result?.links ?? [];
              const center = nodes.find(n => n.isCenter) ?? nodes[0] ?? null;
              const others = center ? nodes.filter(n => n.id !== center.id) : nodes;

              // 중심 ↔ 상대 링크 가중치 (방향 무관)
              const weightOf = (id: string): number => {
                if (!center) return 0;
                const l = links.find(e =>
                  (e.source === center.id && e.target === id) ||
                  (e.target === center.id && e.source === id));
                return l ? l.weight : 0;
              };
              // 관계 강도(strength) 기준 — softc.one과 동일
              const valOf = (n: typeof nodes[number]) =>
                (n.strength ?? (n.value > 0 ? n.value : weightOf(n.id))) || 0;
              const ranked = [...others].sort((a, b) => valOf(b) - valOf(a));
              // 그래프에는 관계가 강한 상위 15개만 (softc.one 동일) · 랭킹표는 전체
              const graphOthers = ranked.slice(0, 15);
              const graphNodes = center ? [center, ...graphOthers] : graphOthers;

              // ── 방사형 레이아웃 (중심 채널 기준) ──
              const W = 820, H = 540, cx = W / 2, cy = H / 2 - 4;
              const pos: Record<string, { x: number; y: number }> = {};
              if (center) pos[center.id] = { x: cx, y: cy };
              const M = graphOthers.length;
              graphOthers.forEach((n, k) => {
                const ang = -Math.PI / 2 + (k / Math.max(M, 1)) * Math.PI * 2;
                const rr = M <= 1 ? 175 : 140 + (k / Math.max(M - 1, 1)) * 95;
                pos[n.id] = { x: cx + Math.cos(ang) * rr, y: cy + Math.sin(ang) * rr };
              });

              const maxW = Math.max(...graphOthers.map(n => valOf(n)), 1);
              const maxVal = Math.max(...graphOthers.map(n => valOf(n)), 1);
              const nodeR = (n: typeof nodes[number]) => {
                const base = n.isCenter ? 32 : 17;
                return base + 20 * Math.sqrt(Math.max(valOf(n), 0) / maxVal);
              };
              const platColor = (p: string) => /chzzk/i.test(p) ? '#3b82f6' : '#a855f7';
              const initialOf = (s: string) => (s || '?').trim().charAt(0).toUpperCase();

              // ── 정교화: 노드 위치(드래그 override) ──
              const posOf = (id: string) => relPos[id] ?? pos[id] ?? { x: cx, y: cy };

              // ── 정교화: 랭킹표 정렬 (열 클릭) ──
              const metricOf = (n: typeof nodes[number], key: typeof relSort.key): number | null => {
                if (key === 'strength') return (n.strength ?? valOf(n)) ?? null;
                if (key === 'thisPct') return n.thisPct ?? null;
                if (key === 'otherPct') return n.otherPct ?? null;
                return n.lift ?? null;
              };
              const sortedRanked = [...ranked].sort((a, b) => {
                const av = metricOf(a, relSort.key), bv = metricOf(b, relSort.key);
                const an = av == null ? -Infinity : av, bn = bv == null ? -Infinity : bv;
                return relSort.dir === 'desc' ? bn - an : an - bn;
              });
              const toggleSort = (key: typeof relSort.key) =>
                setRelSort(s => s.key === key ? { key, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: 'desc' });

              // ── 정교화: 그래프 ↔ 표 포커스 (hover=일시, click=고정) ──
              const focusId = relSelected ?? relFocus;
              // 중심을 포커스하면 전부 강조, 상대를 포커스하면 그 상대+중심만 강조
              const isRelated = (id: string): boolean => {
                if (focusId == null) return true;
                if (focusId === center?.id) return true;
                return id === focusId || id === center?.id;
              };

              const setZoom = (f: number) => setRelView(v => ({ ...v, scale: Math.min(3, Math.max(0.4, v.scale * f)) }));
              const resetView = () => { setRelView({ scale: 1, tx: 0, ty: 0 }); setRelPos({}); setRelSelected(null); setRelFocus(null); };

              const periodStartShown = ovPeriodStart || defaultPeriodStart(relPeriod);
              const canRun = ovStatus !== 'loading' && (softcLocalRunning || localAgentRunning || isBackendAvailable());

              return (
            <div className="space-y-6 animate-in fade-in duration-300">
              {/* Header */}
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-[22px] font-bold text-[#0f0f23] tracking-tight">관계도</h2>
                    <span className="flex items-center gap-1 text-[10px] font-bold text-red-500 bg-red-50 px-2 py-0.5 rounded-full"><span className="w-1.5 h-1.5 bg-red-500 rounded-full" /> NEW</span>
                  </div>
                  <p className="text-[13px] text-[#5a5a7a] mt-1">같은 사람이 채팅한 방송끼리 연결한 관계도 · 월간 · viewership.softc.one</p>
                </div>
                {/* 월간 고정 */}
                <span className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-white text-violet-600 shadow-sm border border-[#ececf6]">월간</span>
              </div>

              {/* 입력 카드 — 채널 1개만 넣어도 동작 */}
              <div className="bg-white rounded-2xl border border-[#ececf6] p-5">
                <div className="flex flex-col lg:flex-row lg:items-end gap-3">
                  {/* 플랫폼 */}
                  <div className="shrink-0">
                    <label className="block text-[11px] font-medium text-[#8888a8] mb-1.5">플랫폼</label>
                    <div className="flex items-center gap-1 p-1 bg-[#f0f0f8] rounded-xl">
                      {([['soop', 'SOOP'], ['chzzk', 'CHZZK']] as ['soop' | 'chzzk', string][]).map(([p, lbl]) => (
                        <button
                          key={p}
                          onClick={() => setOvPlatform(p)}
                          className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all ${ovPlatform === p ? 'bg-white text-violet-600 shadow-sm' : 'text-[#8888a8] hover:text-[#4a4a6a]'}`}
                        >{lbl}</button>
                      ))}
                    </div>
                  </div>
                  {/* 채널 ID / URL (크리에이터 자동완성) */}
                  <div className="flex-1 min-w-0">
                    <label className="block text-[11px] font-medium text-[#8888a8] mb-1.5">채널 ID 또는 softc.one URL</label>
                    <CreatorAutocomplete
                      value={ovInput}
                      onChange={setOvInput}
                      onCommit={() => handleOverlapRequest()}
                      creators={creators}
                      field="live"
                      placeholder="예: 시리안_레인  ·  soop:sirianrain  ·  https://viewership.softc.one/channel/afreeca/sirianrain/overlap"
                      className="w-full text-[13px] text-[#1a1a2e] bg-[#f7f7fc] border border-[#ececf6] rounded-xl px-3.5 py-2.5 focus:outline-none focus:ring-2 focus:ring-violet-200 focus:border-violet-300 transition-all"
                    />
                  </div>
                  {/* periodStart */}
                  <div className="shrink-0">
                    <label className="block text-[11px] font-medium text-[#8888a8] mb-1.5">월 시작일(1일)</label>
                    <input
                      type="date"
                      value={periodStartShown}
                      onChange={e => setOvPeriodStart(e.target.value)}
                      className="text-[13px] text-[#1a1a2e] bg-[#f7f7fc] border border-[#ececf6] rounded-xl px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-violet-200 focus:border-violet-300 transition-all"
                    />
                  </div>
                  {/* 수집 버튼 */}
                  <button
                    onClick={handleOverlapRequest}
                    disabled={!canRun}
                    className="shrink-0 inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-violet-600 hover:bg-violet-700 disabled:bg-[#c8c8d8] disabled:cursor-not-allowed text-white text-[13px] font-semibold rounded-xl transition-all active:scale-95"
                  >
                    {ovStatus === 'loading'
                      ? <><Loader2 size={15} className="animate-spin" /> 수집 중…</>
                      : <><Network size={15} /> 관계도 수집</>}
                  </button>
                </div>
                {!softcLocalRunning && !localAgentRunning && !isBackendAvailable() && (
                  <p className="mt-3 text-[11px] text-amber-600 flex items-center gap-1.5"><AlertCircle size={12} /> 관계도 수집은 SoftC 에이전트(8002)·라이브 지표 에이전트(8001) 또는 클라우드 백엔드가 필요합니다.</p>
                )}
                {(softcLocalRunning || localAgentRunning) && (
                  <p className="mt-3 text-[11px] text-[#a0a0b8] flex items-center gap-1.5">
                    <Share2 size={12} /> 수집 엔진: {softcLocalRunning ? 'SoftC 에이전트 (undetected_chromedriver · 봇 감지 우회 최강)' : '라이브 지표 에이전트 (Playwright + 설치 Chrome)'}
                  </p>
                )}
              </div>

              {/* 에러 */}
              {ovStatus === 'error' && ovError && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3">
                  <AlertCircle size={16} className="text-red-500 mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-red-700">관계도를 가져오지 못했습니다</p>
                    <p className="text-[12px] text-red-500 mt-0.5 break-words">{ovError}</p>
                  </div>
                </div>
              )}

              {/* 본문 */}
              {ovStatus === 'loading' ? (
                <div className="bg-white rounded-2xl border border-[#ececf6] p-16 text-center">
                  <Loader2 size={28} className="mx-auto text-violet-500 animate-spin" />
                  <p className="text-[13px] text-[#8888a8] mt-4">viewership.softc.one에서 관계도를 수집하는 중입니다…</p>
                  <p className="text-[11px] text-[#b0b0c8] mt-1">SPA 렌더링 특성상 최대 1분가량 소요될 수 있습니다.</p>
                </div>
              ) : !result ? (
                <div className="bg-white rounded-2xl border border-[#ececf6] p-12 text-center">
                  <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-violet-50 flex items-center justify-center">
                    <Network size={26} className="text-violet-400" />
                  </div>
                  <h3 className="text-[15px] font-bold text-[#0f0f23]">채널 하나만 입력하면 관계도가 그려집니다</h3>
                  <p className="text-[13px] text-[#8888a8] mt-2 leading-relaxed">
                    위에서 채널 ID(또는 softc.one URL)와 기간을 선택하고 <span className="text-violet-600 font-medium">관계도 수집</span>을 누르세요.<br />
                    같은 사람이 채팅한 방송끼리 연결한 관계도가 여기에 나타납니다.
                  </p>
                </div>
              ) : nodes.length === 0 ? (
                <div className="bg-white rounded-2xl border border-[#ececf6] p-12 text-center">
                  <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-violet-50 flex items-center justify-center">
                    <Network size={26} className="text-violet-400" />
                  </div>
                  <h3 className="text-[15px] font-bold text-[#0f0f23]">이 기간에는 관계도 데이터가 없습니다</h3>
                  <p className="text-[13px] text-[#8888a8] mt-2 leading-relaxed">
                    다른 주/월을 선택하거나 채널 ID를 확인해 보세요.
                  </p>
                </div>
              ) : (
                <>
                  {/* 관계도 카드 */}
                  <div className="bg-white rounded-2xl border border-[#ececf6] overflow-hidden">
                    <div className="flex items-center justify-between px-5 py-4 border-b border-[#f0f0f8] flex-wrap gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-violet-50 flex items-center justify-center">
                          <Share2 size={15} className="text-violet-600" />
                        </div>
                        <div>
                          <h3 className="text-[14px] font-bold text-[#0f0f23]">채팅 참여자 관계도</h3>
                          <p className="text-[11px] text-[#8888a8]">같은 사람이 채팅한 방송끼리 연결했습니다. 선이 굵을수록 관계가 강합니다.</p>
                        </div>
                      </div>
                      {/* 줌 컨트롤 */}
                      <div className="flex items-center gap-1">
                        <button onClick={() => setZoom(1.2)} className="w-8 h-8 flex items-center justify-center rounded-lg bg-[#f5f5fc] hover:bg-[#ececf6] text-[#5a5a7a] transition-all active:scale-90" title="확대"><ZoomIn size={15} /></button>
                        <button onClick={() => setZoom(1 / 1.2)} className="w-8 h-8 flex items-center justify-center rounded-lg bg-[#f5f5fc] hover:bg-[#ececf6] text-[#5a5a7a] transition-all active:scale-90" title="축소"><ZoomOut size={15} /></button>
                        <button onClick={resetView} className="w-8 h-8 flex items-center justify-center rounded-lg bg-[#f5f5fc] hover:bg-[#ececf6] text-[#5a5a7a] transition-all active:scale-90" title="원래대로"><Maximize2 size={14} /></button>
                      </div>
                    </div>

                    {/* SVG 그래프 */}
                    <div className="relative bg-[#fafaff]" style={{ height: 480 }}>
                      <svg
                        viewBox={`0 0 ${W} ${H}`}
                        className={`w-full h-full ${relDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
                        onMouseDown={e => { relDragRef.current = { x: e.clientX, y: e.clientY, tx: relView.tx, ty: relView.ty }; setRelDragging(true); }}
                        onMouseMove={e => {
                          const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
                          const sx = W / rect.width, sy = H / rect.height;
                          // 노드 드래그 우선
                          if (relNodeDragRef.current) {
                            const d = relNodeDragRef.current;
                            const nx = d.ox + (e.clientX - d.x) * sx / relView.scale;
                            const ny = d.oy + (e.clientY - d.y) * sy / relView.scale;
                            if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 2) relDraggedRef.current = true;
                            setRelPos(prev => ({ ...prev, [d.id]: { x: nx, y: ny } }));
                            return;
                          }
                          if (!relDragRef.current) return;
                          const d = relDragRef.current;
                          setRelView(v => ({ ...v, tx: d.tx + (e.clientX - d.x) * sx, ty: d.ty + (e.clientY - d.y) * sy }));
                        }}
                        onMouseUp={() => { relDragRef.current = null; relNodeDragRef.current = null; setRelDragging(false); }}
                        onMouseLeave={() => { relDragRef.current = null; relNodeDragRef.current = null; setRelDragging(false); setRelFocus(null); }}
                      >
                        <defs>
                          <pattern id="relGrid" width="32" height="32" patternUnits="userSpaceOnUse">
                            <path d="M 32 0 L 0 0 0 32" fill="none" stroke="#edecfa" strokeWidth="1" />
                          </pattern>
                          {graphNodes.map((n, i) => (
                            <clipPath key={i} id={`ovclip-${i}`}><circle cx="0" cy="0" r={nodeR(n)} /></clipPath>
                          ))}
                        </defs>
                        <rect x="0" y="0" width={W} height={H} fill="url(#relGrid)" />
                        <g transform={`translate(${relView.tx} ${relView.ty}) scale(${relView.scale})`}>
                          {/* 중심 → 상대 연결선 (굵기 = 관계 강도) */}
                          {center && graphOthers.map((n, i) => {
                            const p = posOf(n.id); const hp = posOf(center.id);
                            if (!p || !hp) return null;
                            const w = valOf(n);
                            const lit = isRelated(n.id);
                            return (
                              <line key={`l${i}`} x1={hp.x} y1={hp.y} x2={p.x} y2={p.y}
                                stroke={focusId && lit ? 'rgba(124,58,237,0.8)' : 'rgba(124,58,237,0.45)'}
                                strokeOpacity={lit ? 1 : 0.12}
                                strokeWidth={1.5 + (w / maxW) * 9} strokeLinecap="round"
                                style={{ transition: 'stroke-opacity .18s' }} />
                            );
                          })}
                          {/* 노드 */}
                          {graphNodes.map((n, i) => {
                            const p = posOf(n.id); if (!p) return null;
                            const r = nodeR(n);
                            const fill = n.isCenter ? '#7c3aed' : platColor(n.platform);
                            const lit = isRelated(n.id);
                            const pinned = relSelected === n.id;
                            return (
                              <g key={n.id} transform={`translate(${p.x} ${p.y})`}
                                style={{ cursor: 'pointer', opacity: lit ? 1 : 0.22, transition: 'opacity .18s' }}
                                onMouseEnter={() => { if (!relNodeDragRef.current) setRelFocus(n.id); }}
                                onMouseLeave={() => setRelFocus(null)}
                                onMouseDown={ev => { ev.stopPropagation(); relDraggedRef.current = false; relNodeDragRef.current = { id: n.id, x: ev.clientX, y: ev.clientY, ox: p.x, oy: p.y }; }}
                                onClick={ev => { ev.stopPropagation(); if (relDraggedRef.current) { relDraggedRef.current = false; return; } setRelSelected(cur => cur === n.id ? null : n.id); }}>
                                {(n.isCenter || pinned) && <circle r={r + 6} fill="none" stroke={n.isCenter ? 'rgba(124,58,237,0.25)' : platColor(n.platform)} strokeOpacity={pinned ? 0.6 : 1} strokeWidth="2.5" />}
                                <circle r={r} fill={fill} fillOpacity={n.isCenter ? 1 : 0.92} stroke="#ffffff" strokeWidth="2.5" />
                                {n.image
                                  ? <image href={n.image} x={-r} y={-r} width={r * 2} height={r * 2}
                                      clipPath={`url(#ovclip-${i})`} preserveAspectRatio="xMidYMid slice" />
                                  : <text textAnchor="middle" dy=".35em" fontSize={Math.max(11, r * 0.8)} fontWeight="700" fill="#ffffff" style={{ pointerEvents: 'none' }}>{initialOf(n.label)}</text>}
                                <text textAnchor="middle" y={r + 14} fontSize="12" fontWeight={n.isCenter || pinned ? 700 : 500}
                                  fill="#1a1a2e" stroke="#fafaff" strokeWidth="3" paintOrder="stroke"
                                  style={{ pointerEvents: 'none' }}>{n.label}</text>
                              </g>
                            );
                          })}
                        </g>
                      </svg>
                      {/* 범례 */}
                      <div className="absolute bottom-3 left-3 flex items-center gap-3 text-[10px] text-[#8888a8] bg-white/80 backdrop-blur px-2.5 py-1.5 rounded-lg border border-[#f0f0f8]">
                        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#7c3aed]" /> 중심 채널</span>
                        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#3b82f6]" /> CHZZK</span>
                        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#a855f7]" /> SOOP</span>
                      </div>
                    </div>
                    <div className="px-5 py-2.5 border-t border-[#f0f0f8] bg-[#fcfcff]">
                      <p className="text-[10px] text-[#a0a0b8] leading-relaxed">
                        * viewership.softc.one의 관계도 데이터를 그대로 표시합니다. 노드 크기·선 굵기는 관계 강도에 비례하며, 그래프에는 상위 15개 채널만 표시됩니다. 노드에 마우스를 올리면 해당 연결만 강조되고, 클릭하면 고정됩니다. 노드를 드래그해 배치를 바꿀 수 있습니다.
                      </p>
                    </div>
                  </div>

                  {/* 관계 랭킹 */}
                  <div className="bg-white rounded-2xl border border-[#ececf6] overflow-hidden">
                    <div className="flex items-center justify-between px-5 py-4 border-b border-[#f0f0f8] flex-wrap gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-[14px] font-bold text-[#0f0f23]">관계 랭킹</h3>
                        <span className="text-[11px] text-[#8888a8]">중심 채널 <strong className="text-violet-600">{center?.label ?? '-'}</strong> 기준 · {ranked.length}개 채널 · 열 머리글을 눌러 정렬</span>
                      </div>
                      {relSelected && (
                        <button onClick={() => setRelSelected(null)}
                          className="text-[11px] font-medium text-violet-600 bg-violet-50 hover:bg-violet-100 border border-violet-200 rounded-lg px-2.5 py-1 transition-all">
                          선택 해제
                        </button>
                      )}
                    </div>
                    {ranked.length === 0 ? (
                      <div className="px-5 py-10 text-center text-[13px] text-[#8888a8]">
                        이 기간에는 연결된 다른 채널이 없습니다.
                      </div>
                    ) : (() => {
                      const maxStrength = Math.max(...ranked.map(n => n.strength ?? valOf(n)), 1);
                      const maxLift     = Math.max(...ranked.map(n => n.lift ?? 0), 1);
                      const fmt = (v: number | null | undefined, d = 1) =>
                        (v === null || v === undefined) ? '-' : v.toFixed(d);
                      const arrow = (k: typeof relSort.key) => relSort.key === k ? (relSort.dir === 'desc' ? '▼' : '▲') : '⇅';
                      const SortTh = ({ k, label }: { k: typeof relSort.key; label: string }) => (
                        <th className="px-5 py-3 text-right font-medium">
                          <button onClick={() => toggleSort(k)}
                            className={`inline-flex items-center gap-1 transition-colors ${relSort.key === k ? 'text-violet-600 font-semibold' : 'hover:text-[#4a4a6a]'}`}>
                            {label}<span className={`text-[8px] ${relSort.key === k ? 'opacity-100' : 'opacity-40'}`}>{arrow(k)}</span>
                          </button>
                        </th>
                      );
                      return (
                      <>
                        {/* 데스크톱 테이블 */}
                        <div className="hidden lg:block overflow-x-auto">
                          <table className="w-full">
                            <thead>
                              <tr className="text-[11px] text-[#8888a8] border-b border-[#f0f0f8]">
                                <th className="px-5 py-3 text-left font-medium w-12">#</th>
                                <th className="px-5 py-3 text-left font-medium">채널</th>
                                <SortTh k="thisPct" label="이 채널 중" />
                                <SortTh k="otherPct" label="상대 채널 중" />
                                <SortTh k="lift" label="Lift" />
                                <SortTh k="strength" label="관계 강도" />
                              </tr>
                            </thead>
                            <tbody>
                              {sortedRanked.map((n, i) => {
                                const lit = focusId === n.id;
                                return (
                                <tr key={n.id}
                                  onMouseEnter={() => setRelFocus(n.id)} onMouseLeave={() => setRelFocus(null)}
                                  onClick={() => setRelSelected(cur => cur === n.id ? null : n.id)}
                                  className={`border-b border-[#f6f6fb] cursor-pointer transition-colors ${lit ? 'bg-violet-50/70' : relSelected === n.id ? 'bg-violet-50/40' : 'hover:bg-[#fafaff]'}`}>
                                  <td className="px-5 py-3 text-[13px] font-bold text-[#b0b0c8] tabular-nums">{i + 1}</td>
                                  <td className="px-5 py-3">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      {n.image
                                        ? <img src={n.image} alt="" className="w-7 h-7 rounded-md object-cover shrink-0 bg-[#f0f0f8]" onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />
                                        : <span className="w-7 h-7 rounded-md flex items-center justify-center text-[11px] font-bold text-white shrink-0" style={{ background: platColor(n.platform) }}>{initialOf(n.label)}</span>}
                                      <span className="text-[13px] font-semibold text-[#1a1a2e] truncate max-w-[180px]">{n.label}</span>
                                      <span className={`text-[9px] px-1.5 py-0.5 rounded shrink-0 ${/chzzk/i.test(n.platform) ? 'bg-blue-50 text-blue-500' : 'bg-purple-50 text-purple-500'}`}>{/chzzk/i.test(n.platform) ? 'CHZZK' : 'SOOP'}</span>
                                    </div>
                                  </td>
                                  <td className="px-5 py-3 text-right">
                                    <div className="inline-flex items-center gap-2 justify-end">
                                      <div className="w-16 h-1.5 bg-[#f0f0f8] rounded-full overflow-hidden"><div className="h-full rounded-full" style={{ width: `${Math.min(100, n.thisPct ?? 0)}%`, background: 'rgb(193,117,24)' }} /></div>
                                      <span className="text-[13px] font-medium text-[#1a1a2e] tabular-nums w-12">{fmt(n.thisPct)}%</span>
                                    </div>
                                  </td>
                                  <td className="px-5 py-3 text-right">
                                    <div className="inline-flex items-center gap-2 justify-end">
                                      <div className="w-16 h-1.5 bg-[#f0f0f8] rounded-full overflow-hidden"><div className="h-full rounded-full" style={{ width: `${Math.min(100, n.otherPct ?? 0)}%`, background: 'rgb(193,117,24)' }} /></div>
                                      <span className="text-[13px] font-medium text-[#1a1a2e] tabular-nums w-12">{fmt(n.otherPct)}%</span>
                                    </div>
                                  </td>
                                  <td className="px-5 py-3 text-right">
                                    <div className="inline-flex items-center gap-2 justify-end">
                                      <div className="w-14 h-1.5 bg-[#f0f0f8] rounded-full overflow-hidden"><div className="h-full rounded-full" style={{ width: `${Math.min(100, ((n.lift ?? 0) / maxLift) * 100)}%`, background: 'rgb(120,120,120)' }} /></div>
                                      <span className="text-[13px] font-medium text-[#5a5a7a] tabular-nums w-12">{fmt(n.lift, 2)}x</span>
                                    </div>
                                  </td>
                                  <td className="px-5 py-3 text-right">
                                    <div className="inline-flex items-center gap-2 justify-end">
                                      <div className="w-20 h-1.5 bg-[#f0f0f8] rounded-full overflow-hidden"><div className="h-full rounded-full" style={{ width: `${Math.min(100, ((n.strength ?? valOf(n)) / maxStrength) * 100)}%`, background: 'rgb(24,83,193)' }} /></div>
                                      <span className="text-[13px] font-bold text-violet-600 tabular-nums w-14">{fmt(n.strength ?? valOf(n), 2)}</span>
                                    </div>
                                  </td>
                                </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>

                        {/* 모바일 카드 */}
                        <div className="lg:hidden divide-y divide-[#f6f6fb]">
                          {sortedRanked.map((n, i) => (
                            <div key={n.id} onClick={() => setRelSelected(cur => cur === n.id ? null : n.id)}
                              className={`px-4 py-3.5 ${relSelected === n.id ? 'bg-violet-50/50' : ''}`}>
                              <div className="flex items-center gap-2.5 mb-2.5">
                                <span className="text-[12px] font-bold text-[#b0b0c8] tabular-nums w-5 text-left">{i + 1}</span>
                                {n.image
                                  ? <img src={n.image} alt="" className="w-7 h-7 rounded-md object-cover shrink-0 bg-[#f0f0f8]" onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />
                                  : <span className="w-7 h-7 rounded-md flex items-center justify-center text-[11px] font-bold text-white shrink-0" style={{ background: platColor(n.platform) }}>{initialOf(n.label)}</span>}
                                <span className="text-[13px] font-semibold text-[#1a1a2e] truncate flex-1 text-left">{n.label}</span>
                                <span className="text-[13px] font-bold text-violet-600 tabular-nums">{fmt(n.strength ?? valOf(n), 1)}</span>
                              </div>
                              <div className="grid grid-cols-3 gap-2 text-center">
                                <div className="bg-[#fafaff] rounded-lg py-1.5"><p className="text-[9px] text-[#a0a0b8]">이 채널 중</p><p className="text-[12px] font-semibold text-[#1a1a2e] tabular-nums">{fmt(n.thisPct)}%</p></div>
                                <div className="bg-[#fafaff] rounded-lg py-1.5"><p className="text-[9px] text-[#a0a0b8]">상대 채널 중</p><p className="text-[12px] font-semibold text-[#1a1a2e] tabular-nums">{fmt(n.otherPct)}%</p></div>
                                <div className="bg-[#fafaff] rounded-lg py-1.5"><p className="text-[9px] text-[#a0a0b8]">Lift</p><p className="text-[12px] font-semibold text-[#1a1a2e] tabular-nums">{fmt(n.lift, 2)}x</p></div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                      );
                    })()}
                  </div>
                </>
              )}
            </div>
              );
            })()
          ) : activeTab === 'instagram-config' ? (
            /* ── Instagram 릴스 분석 탭 ──────────────────────────────────────── */
            <div className="space-y-6 animate-in fade-in duration-300">
              {/* Header */}
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-[22px] font-bold text-[#0f0f23] tracking-tight">Instagram 릴스 분석</h2>
                  <p className="text-[13px] text-[#5a5a7a] mt-1">로컬 서버를 통해 릴스 조회수·좋아요·댓글 수집</p>
                </div>
                {igLocalRunning ? (
                  <div className="flex items-center gap-2 px-3 py-1.5 bg-emerald-500/10 border border-emerald-500/20 rounded-lg">
                    <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse" />
                    <span className="text-xs text-emerald-600 font-medium">로컬 에이전트 연결됨 (port 8003)</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 px-3 py-1.5 bg-amber-500/10 border border-amber-500/20 rounded-lg">
                    <span className="w-1.5 h-1.5 bg-amber-400 rounded-full" />
                    <span className="text-xs text-amber-400 font-medium">로컬 에이전트 필요</span>
                  </div>
                )}
              </div>

              {/* 크롬 확장(테스트) 상태 */}
              {socialExtReady ? (
                <div className="flex items-center gap-2 px-4 py-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl">
                  <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse" />
                  <span className="text-xs text-emerald-600 font-medium">크롬 확장 연결됨 (v{softcExtVersion} · 테스트) · 내 크롬의 Instagram 로그인으로 수집, 에이전트 불필요</span>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-violet-50 border border-violet-200 rounded-xl">
                  <span className="text-xs text-violet-700">{softcExtVersion ? `설치된 확장(v${softcExtVersion})은 Instagram을 지원하지 않습니다. 새 버전으로 업데이트하세요.` : '테스트: 크롬 확장을 설치하면 에이전트 없이 내 크롬에서 바로 수집합니다.'} 설치 후 새로고침하세요.</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <a href={SOFTC_EXTENSION_ZIP_URL} className="px-2.5 py-1 bg-violet-600 hover:bg-violet-700 text-white text-[11px] rounded-lg">확장 다운로드(zip)</a>
                    <a href={SOFTC_EXTENSION_GUIDE_URL} target="_blank" rel="noreferrer" className="px-2.5 py-1 bg-white border border-violet-200 text-violet-700 text-[11px] rounded-lg">설치 방법</a>
                  </div>
                </div>
              )}

              {/* Instagram 에이전트 설치 배너 */}
              {!socialExtReady && !igLocalRunning && (
                <div className="bg-orange-500/5 border border-orange-200 rounded-xl p-4 flex items-start gap-3">
                  <AlertCircle size={16} className="text-orange-600 mt-0.5 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-orange-300">Instagram 로컬 에이전트가 필요합니다</p>
                    <p className="text-xs text-[#5a5a7a] mt-1">
                      PC에 에이전트를 설치하면 Chrome으로 직접 수집합니다. GitHub 토큰 없이 즉시 사용 가능합니다.
                    </p>
                  </div>
                  <button
                    onClick={() => setShowInstagramInstallModal(true)}
                    className="shrink-0 px-3 py-1.5 bg-orange-500 hover:bg-orange-600 text-white text-xs font-medium rounded-lg transition-colors"
                  >
                    설치하기
                  </button>
                </div>
              )}
              {igLocalRunning && (
                <div className="flex items-center gap-2 px-4 py-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl">
                  <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse" />
                  <span className="text-xs text-emerald-600 font-medium">로컬 에이전트 연결됨 (port 8003)</span>
                </div>
              )}

              {/* Instagram 에이전트 설치 모달 */}
              {showInstagramInstallModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
                  <div className="bg-white border border-[#d4d5e2] rounded-2xl p-7 w-full max-w-md mx-4 shadow-2xl">
                    <div className="flex items-center justify-between mb-5">
                      <h3 className="text-base font-semibold text-[#0f0f23] flex items-center gap-2">
                        <ShieldCheck size={18} className="text-orange-600" />
                        TubeMetric Instagram Scraper 설치
                      </h3>
                      <button onClick={() => { setShowInstagramInstallModal(false); setWaitingForInstagramAgent(false); }} className="text-[#8888a8] hover:text-[#1a1a2e]">
                        <X size={18} />
                      </button>
                    </div>
                    <div className="space-y-4 text-xs text-[#5a5a7a]">
                      <p>라이브 지표 · Instagram · TikTok 분석에 필요한 모든 에이전트를 한 번에 설치합니다.</p>
                      <div className="bg-[#f0f0f8] rounded-lg p-3 space-y-1.5">
                        <p className="flex items-center gap-2"><CheckCircle2 size={13} className="text-emerald-600" /> Python 런타임 및 모든 패키지 내장</p>
                        <p className="flex items-center gap-2"><CheckCircle2 size={13} className="text-emerald-600" /> 라이브 지표(8001) + Instagram·TikTok(8003) 동시 설치</p>
                        <p className="flex items-center gap-2"><CheckCircle2 size={13} className="text-emerald-600" /> Windows 시작 시 자동 실행</p>
                        <p className="flex items-center gap-2"><Info size={13} className="text-[#8888a8]" /> PC에 Chrome이 설치되어 있어야 합니다</p>
                      </div>
                    </div>
                    <div className="mt-6 space-y-2">
                      {(detectOS() === 'windows' || detectOS() === 'other') && (
                        <a
                          href={ALL_INSTALLER_URLS.windows}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            setWaitingForInstagramAgent(true);
                            const stop = waitForInstagramAgent(() => {
                              setIgLocalRunning(true);
                              setShowInstagramInstallModal(false);
                              setWaitingForInstagramAgent(false);
                            });
                            setTimeout(stop, 180000);
                          }}
                          className="flex items-center justify-center gap-2 w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-lg transition-colors"
                        >
                          <Download size={15} />
                          Windows용 설치파일 다운로드 (.exe)
                        </a>
                      )}
                      {(detectOS() === 'macos' || detectOS() === 'other') && (
                        <a
                          href={ALL_INSTALLER_URLS.macos}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            setWaitingForInstagramAgent(true);
                            const stop = waitForInstagramAgent(() => {
                              setIgLocalRunning(true);
                              setShowInstagramInstallModal(false);
                              setWaitingForInstagramAgent(false);
                            });
                            setTimeout(stop, 180000);
                          }}
                          className="flex items-center justify-center gap-2 w-full py-2.5 bg-[#eeeffe] hover:bg-violet-100 text-violet-700 text-sm font-medium rounded-lg transition-colors"
                        >
                          <Download size={15} />
                          macOS용 설치파일 다운로드 (.pkg)
                        </a>
                      )}
                    </div>
                    {waitingForInstagramAgent && (
                      <div className="mt-4 flex items-center gap-2 text-xs text-[#8888a8]">
                        <Loader2 size={13} className="animate-spin" />
                        설치 후 에이전트 연결 대기 중... (자동으로 감지됩니다)
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 작동 방식 안내 */}
              <div className="bg-white border border-[#e0e1ef] rounded-xl p-5 space-y-3">
                <p className="text-xs font-medium text-[#5a5a7a] flex items-center gap-2"><Activity size={13} className="text-violet-600" /> 작동 방식</p>
                {igLocalRunning ? (
                  <div className="space-y-1.5 text-xs text-[#5a5a7a]">
                    <p>① 아래에서 계정을 입력하고 <strong className="text-[#5a5a7a]">릴스 수집</strong>을 클릭합니다.</p>
                    <p>② 로컬 PC의 <code className="bg-white/8 px-1.5 py-0.5 rounded">instagram_server.py</code>(port 8003)가 Chrome으로 릴스 탭 직접 크롤링.</p>
                    <p>③ 완료 시 결과가 바로 아래 패널에 표시됩니다.</p>
                  </div>
                ) : (
                  <div className="space-y-1.5 text-xs text-[#5a5a7a]">
                    <p>① 아래에서 계정을 입력하고 <strong className="text-[#5a5a7a]">수집 요청</strong>을 클릭합니다.</p>
                    <p>② GitHub <code className="bg-white/8 px-1.5 py-0.5 rounded">results/queue/</code>에 요청 파일이 생성됩니다.</p>
                    <p>③ 로컬 PC의 <code className="bg-white/8 px-1.5 py-0.5 rounded">local_server.py</code>가 감지 → Chrome으로 릴스 탭 직접 크롤링.</p>
                    <p>④ 완료 후 GitHub에 결과 push → 아래 결과 패널에 자동 반영.</p>
                  </div>
                )}
                <div className="border-t border-[#e0e1ef] pt-3 text-xs space-y-1">
                  {igLocalRunning ? (
                    <p className="text-emerald-600">로컬 에이전트 연결됨 — GitHub 토큰 없이 즉시 수집 가능합니다.</p>
                  ) : (
                    <p className="text-[#5a5a7a]">로컬 PC에서 실제 Chrome을 실행하므로 봇 감지 없이 공개 계정을 수집합니다.</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-5 gap-5">
                {/* Left: list input */}
                <div className="xl:col-span-3 bg-white rounded-xl border border-[#e4e5f0] shadow-sm p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <label className="text-[12px] font-semibold text-[#3a3a5a] flex items-center gap-1.5">
                      <Instagram size={13} className="text-pink-500" /> Account List
                      {igList.length > 0 && <span className="bg-pink-500/20 text-pink-600 px-1.5 py-0.5 rounded text-[10px]">{igList.length}</span>}
                    </label>
                    {igList.length > 0 && (
                      <button onClick={clearIgList} className="text-xs text-[#1a1a2e] hover:text-red-600 transition-colors flex items-center gap-1"><Trash2 size={11} /> 전체 삭제</button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <CreatorAutocomplete
                      value={igDraft}
                      onChange={setIgDraft}
                      onCommit={addIgItem}
                      creators={creators}
                      field="instagram"
                      placeholder="@username · 크리에이터명 입력 후 Enter"
                      className="w-full bg-[#f0f0f8] border border-[#d4d5e2] rounded-lg px-3 py-2 text-[13px] text-[#1a1a2e] font-mono placeholder:text-[#a8a8c0] focus:outline-none focus:border-pink-500/50 focus:ring-1 focus:ring-pink-500/20"
                    />
                    <button onClick={addIgItem} className="flex items-center gap-1.5 px-3 py-2 bg-pink-600 hover:bg-pink-500 text-white text-xs rounded-lg transition-all active:scale-95"><Plus size={13} /> 추가</button>
                  </div>
                  <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                    {igList.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-10 text-[#1a1a2e] space-y-2"><Instagram size={26} strokeWidth={1} /><p className="text-xs">계정을 추가하세요</p></div>
                    ) : igList.map((u, i) => (
                      <div key={i} className="flex items-center gap-2 bg-[#f2f2f8] hover:bg-[#eeeef8] border border-[#e0e1ef] rounded-lg px-3 py-2 group transition-colors">
                        <span className="text-pink-600 text-xs shrink-0">@</span>
                        <span className="flex-1 text-xs font-mono text-[#5a5a7a] truncate">{u}</span>
                        <button onClick={() => removeIgItem(i)} className="opacity-0 group-hover:opacity-100 text-[#1a1a2e] hover:text-red-600 transition-all"><X size={13} /></button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Right: options + run */}
                <div className="xl:col-span-2 flex flex-col gap-4">
                  {/* Amount slider */}
                  <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm p-5 space-y-4">
                    <h3 className="text-xs font-medium text-[#0f0f23] flex items-center gap-1.5"><Activity size={13} className="text-pink-500" /> 수집 개수 설정</h3>
                    <div className="space-y-3">
                      <div className="flex justify-between text-xs">
                        <span className="text-[#5a5a7a]">계정당 릴스 수</span>
                        <span className="text-pink-600 font-medium">{igAmount}개</span>
                      </div>
                      <input
                        type="range" min={5} max={50} step={5}
                        value={igAmount}
                        onChange={e => setIgAmount(Number(e.target.value))}
                        className="w-full appearance-none bg-[#eeeef6] h-1.5 rounded-full accent-pink-500"
                      />
                      <div className="flex justify-between text-[10px] text-[#1a1a2e]">
                        <span>5개</span><span>50개</span>
                      </div>
                    </div>
                    <p className="text-[10px] text-[#1a1a2e]">최신 릴스부터 수집합니다. 많을수록 시간이 오래 걸립니다.</p>
                    <div className="border-t border-[#e0e1ef] pt-3 space-y-2">
                      <p className="text-xs text-[#5a5a7a]">Headless 모드</p>
                      <div className="flex gap-2">
                        <button
                          onClick={() => setIgHeadless(true)}
                          className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-all ${igHeadless ? 'bg-pink-600 text-white' : 'bg-[#f0f0f8] text-[#8888a8] hover:bg-[#eaeaf4]'}`}
                        >ON</button>
                        <button
                          onClick={() => setIgHeadless(false)}
                          className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-all ${!igHeadless ? 'bg-[#eeeffe] text-violet-700' : 'bg-[#f0f0f8] text-[#8888a8] hover:bg-[#eaeaf4]'}`}
                        >OFF</button>
                      </div>
                      <p className="text-[10px] text-[#1a1a2e]">OFF 시 브라우저 창이 열림 (좋아요·댓글 수집 불안정 시 사용)</p>
                    </div>
                  </div>

                  {/* Status */}
                  {igJobStatus !== 'idle' && (
                    <div className={`flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-medium ${
                      igJobStatus === 'pending'    ? 'bg-yellow-500/10 text-yellow-400 border border-yellow-500/20' :
                      igJobStatus === 'submitting' ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20' :
                      igJobStatus === 'done'       ? 'bg-emerald-50 text-emerald-700 border border-emerald-500/20' :
                                                     'bg-red-50 text-red-700 border border-red-500/20'
                    }`}>
                      {(igJobStatus === 'submitting' || igJobStatus === 'pending') && <Loader2 size={13} className="animate-spin shrink-0" />}
                      {igJobStatus === 'done'  && <CheckCircle2 size={13} className="shrink-0" />}
                      {igJobStatus === 'error' && <AlertCircle size={13} className="shrink-0" />}
                      <span>{{
                        submitting: socialExtReady ? `수집 중... (크롬 확장)${igProgressMsg ? ` · ${igProgressMsg}` : ''}` : igLocalRunning ? '수집 중...' : '요청 전송 중...',
                        pending:    '로컬 서버 처리 중... (10초마다 확인)',
                        done:       '완료! 아래에서 결과를 확인하세요.',
                        error:      socialExtReady ? `수집 실패${igProgressMsg ? ` — ${igProgressMsg}` : ''}` : igLocalRunning ? '수집 실패 — instagram_server.py 실행 여부 확인' : '요청 실패 — 백엔드 연결 또는 local_server.py 실행 여부 확인',
                        idle:       '',
                      }[igJobStatus]}</span>
                    </div>
                  )}

                  <div className="mt-auto">
                    <button
                      onClick={handleIgRequest}
                      disabled={igJobStatus === 'submitting' || igJobStatus === 'pending'}
                      className="w-full bg-pink-600 hover:bg-pink-500 disabled:opacity-50 text-white py-3.5 rounded-lg font-medium text-sm flex items-center justify-center gap-2.5 transition-all active:scale-95"
                    >
                      {(igJobStatus === 'submitting' || igJobStatus === 'pending')
                        ? <Loader2 className="animate-spin" size={16} />
                        : <Instagram size={16} />}
                      {igJobStatus === 'pending' ? '로컬 서버 처리 대기 중...' : (socialExtReady || igLocalRunning) ? '릴스 수집' : '수집 요청 전송'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Results */}
              {(igResults.length > 0 || igResultsLoading) && (
                <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm overflow-hidden">
                  <div className="flex items-center justify-between px-6 py-4 border-b border-[#e0e1ef]">
                    <div className="flex items-center gap-2.5">
                      <Instagram size={14} className="text-pink-500" />
                      <span className="text-sm font-medium text-[#0f0f23]">수집 결과</span>
                      <span className="text-xs text-[#1a1a2e]">{igResults.length}개 계정</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button onClick={() => { const hdr = '계정\t릴스수\t평균조회수\t평균좋아요\t평균댓글\t수집일'; const rows = igResults.map(r => [r.username, r.reelCount, r.avgViews, r.avgLikes, r.avgComments, r.scrapedAt ? new Date(r.scrapedAt).toLocaleDateString('ko-KR') : ''].join('\t')); navigator.clipboard.writeText([hdr, ...rows].join('\n')); }} className="flex items-center gap-1 px-2.5 py-1.5 bg-[#f0f0f8] hover:bg-[#eaeaf4] rounded-lg text-xs text-[#1a1a2e] hover:text-[#0f0f23] transition-all"><Clipboard size={11} /> 복사</button>
                      <button onClick={loadIgResults} className="flex items-center gap-1.5 px-3 py-1.5 bg-[#f0f0f8] hover:bg-[#eaeaf4] rounded-lg text-xs text-[#1a1a2e] hover:text-[#0f0f23] transition-all">
                        {igResultsLoading ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />} 새로고침
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-[#f4f5fb] text-[#5a5a7a] text-[11px]">
                        <tr>
                          <th className="px-6 py-3.5 font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Account</th>
                          <th className="px-6 py-3.5 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Reels</th>
                          <th className="px-6 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Avg Views</th>
                          <th className="px-6 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Avg Likes</th>
                          <th className="px-6 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Avg Comments</th>
                          <th className="px-6 py-3.5 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Scraped At</th>
                          <th className="px-6 py-3.5 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Detail</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#ececf5]">
                        {igResultsLoading ? (
                          <tr><td colSpan={7} className="py-16 text-center"><Loader2 className="animate-spin mx-auto text-[#1a1a2e]" size={22} /></td></tr>
                        ) : igResults.map(r => (
                          <tr key={r.username} className="hover:bg-[#f5f5fc] transition-colors group">
                            <td className="px-6 py-3.5">
                              <div className="flex items-center gap-2.5">
                                <div className="w-8 h-8 rounded-full bg-gradient-to-br from-pink-500 to-violet-600 flex items-center justify-center shrink-0">
                                  <span className="text-white text-xs font-bold">{r.username[0]?.toUpperCase()}</span>
                                </div>
                                <div>
                                  <div className="text-[12px] font-semibold text-[#3a3a5a] group-hover:text-pink-600 transition-colors">@{r.username}</div>
                                  {r.error && <div className="text-[10px] text-red-600 mt-0.5">{r.error}</div>}
                                </div>
                              </div>
                            </td>
                            <td className="px-6 py-3.5 text-center">
                              <span className="bg-[#f0f0f8] px-2.5 py-1 rounded text-[#1a1a2e] text-xs border border-[#e0e1ef]">{r.reelCount}</span>
                            </td>
                            <td className="px-6 py-3.5 text-right text-sm font-semibold text-pink-600 tabular-nums">{r.avgComments.toLocaleString()}</td>
                            <td className="px-6 py-4 text-right text-[13px] text-violet-600 tabular-nums">{r.avgLikes.toLocaleString()}</td>
                            <td className="px-6 py-3.5 text-right text-sm font-semibold text-[#1a1a2e] tabular-nums">{r.avgViews.toLocaleString()}</td>
                            <td className="px-6 py-4 text-center text-[13px] text-[#1a1a2e] font-mono">
                              {new Date(r.scrapedAt).toLocaleDateString('ko-KR')}
                            </td>
                            <td className="px-6 py-3.5 text-center">
                              <button
                                onClick={() => setSelectedIgUser(r)}
                                disabled={!r.reelCount}
                                className="p-1.5 bg-[#f0f0f8] hover:bg-pink-600 hover:text-white text-[#1a1a2e] rounded-lg transition-all disabled:opacity-20 active:scale-90"
                              >
                                <Eye size={14} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

            </div>

          ) : activeTab === 'tiktok-config' ? (
            /* ── TikTok 영상 분석 탭 ──────────────────────────────────────── */
            <div className="space-y-6 animate-in fade-in duration-300">
              {/* Header */}
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-[22px] font-bold text-[#0f0f23] tracking-tight">TikTok 영상 분석</h2>
                  <p className="text-[13px] text-[#5a5a7a] mt-1">클라우드 백엔드(yt-dlp)를 통해 조회수·좋아요·댓글 수집</p>
                </div>
                {isBackendAvailable() ? (
                  <div className="flex items-center gap-2 px-3 py-1.5 bg-emerald-500/10 border border-emerald-500/20 rounded-lg">
                    <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse" />
                    <span className="text-xs text-emerald-600 font-medium">클라우드 연결</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 px-3 py-1.5 bg-red-500/10 border border-red-500/20 rounded-lg">
                    <span className="w-1.5 h-1.5 bg-red-400 rounded-full" />
                    <span className="text-xs text-red-600 font-medium">백엔드 필요</span>
                  </div>
                )}
              </div>

              {/* 크롬 확장(테스트) 상태 */}
              {socialExtReady ? (
                <div className="flex items-center gap-2 px-4 py-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl">
                  <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse" />
                  <span className="text-xs text-emerald-600 font-medium">크롬 확장 연결됨 (v{softcExtVersion} · 테스트) · 내 크롬에서 TikTok 수집, 에이전트·yt-dlp 불필요</span>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-violet-50 border border-violet-200 rounded-xl">
                  <span className="text-xs text-violet-700">{softcExtVersion ? `설치된 확장(v${softcExtVersion})은 TikTok을 지원하지 않습니다. 새 버전으로 업데이트하세요.` : '테스트: 크롬 확장을 설치하면 에이전트 없이 내 크롬에서 바로 수집합니다.'} 설치 후 새로고침하세요.</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <a href={SOFTC_EXTENSION_ZIP_URL} className="px-2.5 py-1 bg-violet-600 hover:bg-violet-700 text-white text-[11px] rounded-lg">확장 다운로드(zip)</a>
                    <a href={SOFTC_EXTENSION_GUIDE_URL} target="_blank" rel="noreferrer" className="px-2.5 py-1 bg-white border border-violet-200 text-violet-700 text-[11px] rounded-lg">설치 방법</a>
                  </div>
                </div>
              )}

              {/* 에이전트 상태 배너 */}
              {!socialExtReady && !igLocalRunning && (
                <div className="bg-cyan-500/5 border border-cyan-200 rounded-xl p-4 flex items-start gap-3">
                  <AlertCircle size={16} className="text-cyan-700 mt-0.5 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-cyan-300">TikTok 로컬 에이전트가 필요합니다</p>
                    <p className="text-xs text-[#5a5a7a] mt-1">
                      PC에 에이전트를 설치하면 Chrome으로 직접 수집합니다. 고정됨 영상 제외 평균 조회수 계산.
                    </p>
                  </div>
                  <button
                    onClick={() => setShowTikTokInstallModal(true)}
                    className="shrink-0 px-3 py-1.5 bg-cyan-500 hover:bg-cyan-600 text-white text-xs font-medium rounded-lg transition-colors"
                  >
                    설치하기
                  </button>
                </div>
              )}
              {!socialExtReady && igLocalRunning && !tkAgentReady && (
                <div className="bg-amber-500/5 border border-amber-500/20 rounded-xl p-4 flex items-start gap-3">
                  <AlertCircle size={16} className="text-amber-400 mt-0.5 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-amber-300">에이전트 업데이트가 필요합니다</p>
                    <p className="text-xs text-[#5a5a7a] mt-1">
                      현재 설치된 에이전트가 TikTok 수집을 지원하지 않습니다. 최신 버전으로 재설치하세요.
                    </p>
                  </div>
                  <button
                    onClick={() => setShowTikTokInstallModal(true)}
                    className="shrink-0 px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-medium rounded-lg transition-colors"
                  >
                    업데이트
                  </button>
                </div>
              )}

              {/* TikTok 설치 모달 */}
              {showTikTokInstallModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
                  <div className="bg-white border border-[#d4d5e2] rounded-2xl p-7 w-full max-w-md mx-4 shadow-2xl">
                    <div className="flex items-center justify-between mb-5">
                      <h3 className="text-base font-semibold text-[#0f0f23] flex items-center gap-2">
                        <ShieldCheck size={18} className="text-cyan-700" />
                        TubeMetric TikTok 에이전트 설치
                      </h3>
                      <button onClick={() => { setShowTikTokInstallModal(false); setWaitingForTikTokInstall(false); }} className="text-[#8888a8] hover:text-[#1a1a2e]">
                        <X size={18} />
                      </button>
                    </div>
                    <div className="space-y-4 text-xs text-[#5a5a7a]">
                      <p>라이브 지표 · Instagram · TikTok 분석에 필요한 모든 에이전트를 한 번에 설치합니다.</p>
                      <div className="bg-[#f0f0f8] rounded-lg p-3 space-y-1.5">
                        <p className="flex items-center gap-2"><CheckCircle2 size={13} className="text-emerald-600" /> Python 런타임 및 모든 패키지 내장</p>
                        <p className="flex items-center gap-2"><CheckCircle2 size={13} className="text-emerald-600" /> 라이브 지표(8001) + Instagram·TikTok(8003) 동시 설치</p>
                        <p className="flex items-center gap-2"><CheckCircle2 size={13} className="text-emerald-600" /> yt-dlp 쿠키 방식 — bot 감지 우회</p>
                        <p className="flex items-center gap-2"><Info size={13} className="text-[#8888a8]" /> PC에 Chrome이 설치되어 있어야 합니다</p>
                      </div>
                    </div>
                    <div className="mt-6 space-y-2">
                      {(detectOS() === 'windows' || detectOS() === 'other') && (
                        <a
                          href={ALL_INSTALLER_URLS.windows}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            setWaitingForTikTokInstall(true);
                            const stop = waitForInstagramAgent(() => {
                              setIgLocalRunning(true);
                              checkInstagramAgentTikTokSupport().then(ok => setTkAgentReady(ok));
                              setShowTikTokInstallModal(false);
                              setWaitingForTikTokInstall(false);
                            });
                            setTimeout(stop, 180000);
                          }}
                          className="flex items-center justify-center gap-2 w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-lg transition-colors"
                        >
                          <Download size={15} />
                          Windows용 설치파일 다운로드 (.exe)
                        </a>
                      )}
                      {(detectOS() === 'macos' || detectOS() === 'other') && (
                        <a
                          href={ALL_INSTALLER_URLS.macos}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            setWaitingForTikTokInstall(true);
                            const stop = waitForInstagramAgent(() => {
                              setIgLocalRunning(true);
                              checkInstagramAgentTikTokSupport().then(ok => setTkAgentReady(ok));
                              setShowTikTokInstallModal(false);
                              setWaitingForTikTokInstall(false);
                            });
                            setTimeout(stop, 180000);
                          }}
                          className="flex items-center justify-center gap-2 w-full py-2.5 bg-[#eeeffe] hover:bg-violet-100 text-violet-700 text-sm font-medium rounded-lg transition-colors"
                        >
                          <Download size={15} />
                          macOS용 설치파일 다운로드 (.pkg)
                        </a>
                      )}
                    </div>
                    {waitingForTikTokInstall && (
                      <div className="mt-4 flex items-center gap-2 text-xs text-[#8888a8]">
                        <Loader2 size={13} className="animate-spin" />
                        설치 후 에이전트 연결 대기 중... (자동으로 감지됩니다)
                      </div>
                    )}
                  </div>
                </div>
              )}
              {tkAgentReady && (
                <div className="flex items-center gap-2 px-4 py-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl">
                  <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse" />
                  <span className="text-xs text-emerald-600 font-medium">TikTok 에이전트 연결됨</span>
                </div>
              )}

              {/* 작동 방식 */}
              <div className="bg-white border border-[#e0e1ef] rounded-xl p-5 space-y-3">
                <p className="text-xs font-medium text-[#5a5a7a] flex items-center gap-2"><Activity size={13} className="text-cyan-500" /> 작동 방식</p>
                {tkAgentReady ? (
                  <div className="space-y-1.5 text-xs text-[#5a5a7a]">
                    <p>① 아래에서 TikTok 계정을 입력하고 <strong className="text-[#5a5a7a]">수집 시작</strong>을 클릭합니다.</p>
                    <p>② 로컬 에이전트가 Chrome으로 TikTok 프로필을 직접 크롤링합니다.</p>
                    <p>③ 고정됨(Pinned) 영상은 제외하고 평균 조회수를 계산합니다.</p>
                    <p>④ 완료 시 결과가 바로 아래 패널에 표시됩니다.</p>
                  </div>
                ) : (
                  <div className="space-y-1.5 text-xs text-[#5a5a7a]">
                    <p>① 위 배너에서 TikTok 로컬 에이전트를 설치합니다.</p>
                    <p>② 에이전트 실행 후 TikTok 계정을 입력하고 수집을 시작합니다.</p>
                    <p>③ Chrome으로 직접 크롤링하므로 bot 감지를 우회합니다.</p>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-5 gap-5">
                {/* Left: list input */}
                <div className="xl:col-span-3 bg-white rounded-xl border border-[#e4e5f0] shadow-sm p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <label className="text-[12px] font-semibold text-[#3a3a5a] flex items-center gap-1.5">
                      <Music size={13} className="text-cyan-500" /> Account List
                      {tkList.length > 0 && <span className="bg-cyan-500/20 text-cyan-700 px-1.5 py-0.5 rounded text-[10px]">{tkList.length}</span>}
                    </label>
                    {tkList.length > 0 && (
                      <button onClick={clearTkList} className="text-xs text-[#1a1a2e] hover:text-red-600 transition-colors flex items-center gap-1"><Trash2 size={11} /> 전체 삭제</button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <CreatorAutocomplete
                      value={tkDraft}
                      onChange={setTkDraft}
                      onCommit={addTkItem}
                      creators={creators}
                      field="tiktok"
                      placeholder="@username · 크리에이터명 입력 후 Enter"
                      className="w-full bg-[#f0f0f8] border border-[#d4d5e2] rounded-lg px-3 py-2 text-[13px] text-[#1a1a2e] font-mono placeholder:text-[#a8a8c0] focus:outline-none focus:border-cyan-500/50 focus:ring-1 focus:ring-cyan-500/20"
                    />
                    <button onClick={addTkItem} className="flex items-center gap-1.5 px-3 py-2 bg-cyan-600 hover:bg-cyan-500 text-white text-xs rounded-lg transition-all active:scale-95"><Plus size={13} /> 추가</button>
                  </div>
                  <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                    {tkList.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-10 text-[#1a1a2e] space-y-2"><Music size={26} strokeWidth={1} /><p className="text-xs">계정을 추가하세요</p></div>
                    ) : tkList.map((u, i) => (
                      <div key={i} className="flex items-center gap-2 bg-[#f2f2f8] hover:bg-[#eeeef8] border border-[#e0e1ef] rounded-lg px-3 py-2 group transition-colors">
                        <span className="text-cyan-600 text-xs shrink-0">@</span>
                        <span className="flex-1 text-xs font-mono text-[#5a5a7a] truncate">{u}</span>
                        <button onClick={() => removeTkItem(i)} className="opacity-0 group-hover:opacity-100 text-[#1a1a2e] hover:text-red-600 transition-all"><X size={13} /></button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Right: options + run */}
                <div className="xl:col-span-2 flex flex-col gap-4">
                  <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm p-5 space-y-4">
                    <h3 className="text-xs font-medium text-[#0f0f23] flex items-center gap-1.5"><Activity size={13} className="text-cyan-500" /> 수집 개수 설정</h3>
                    <div className="space-y-3">
                      <div className="flex justify-between text-xs">
                        <span className="text-[#5a5a7a]">계정당 영상 수</span>
                        <span className="text-cyan-700 font-medium">{tkAmount}개</span>
                      </div>
                      <input
                        type="range" min={5} max={50} step={5}
                        value={tkAmount}
                        onChange={e => setTkAmount(Number(e.target.value))}
                        className="w-full appearance-none bg-[#eeeef6] h-1.5 rounded-full accent-cyan-500"
                      />
                      <div className="flex justify-between text-[10px] text-[#1a1a2e]">
                        <span>5개</span><span>50개</span>
                      </div>
                    </div>
                    <p className="text-[10px] text-[#1a1a2e]">최신 영상부터 수집합니다. 많을수록 시간이 오래 걸립니다.</p>

                    {/* Headless toggle */}
                    {tkAgentReady && (
                      <div className="border-t border-[#e0e1ef] pt-3 space-y-2">
                        <p className="text-xs text-[#5a5a7a]">Headless 모드</p>
                        <div className="flex gap-2">
                          <button onClick={() => setTkHeadless(true)}
                            className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-all ${tkHeadless ? 'bg-cyan-600 text-white' : 'bg-[#f0f0f8] text-[#8888a8] hover:bg-[#eaeaf4]'}`}>ON</button>
                          <button onClick={() => setTkHeadless(false)}
                            className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-all ${!tkHeadless ? 'bg-[#eeeffe] text-violet-700' : 'bg-[#f0f0f8] text-[#8888a8] hover:bg-[#eaeaf4]'}`}>OFF</button>
                        </div>
                        <p className="text-[10px] text-[#1a1a2e]">OFF 시 브라우저 창이 열림 (수집 불안정 시 사용)</p>
                      </div>
                    )}
                  </div>

                  {/* Status */}
                  {tkJobStatus !== 'idle' && (
                    <div className={`flex items-center gap-3 px-4 py-3 rounded-xl text-xs font-medium ${
                      tkJobStatus === 'submitting' ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20' :
                      tkJobStatus === 'done'       ? 'bg-emerald-50 text-emerald-700 border border-emerald-500/20' :
                                                     'bg-red-50 text-red-700 border border-red-500/20'
                    }`}>
                      {tkJobStatus === 'submitting' && <Loader2 size={13} className="animate-spin shrink-0" />}
                      {tkJobStatus === 'done'  && <CheckCircle2 size={13} className="shrink-0" />}
                      {tkJobStatus === 'error' && <AlertCircle size={13} className="shrink-0" />}
                      <span>{{
                        submitting: socialExtReady ? `크롬 확장으로 수집 중...${tkProgressMsg ? ` · ${tkProgressMsg}` : ''}` : '로컬 에이전트로 수집 중...',
                        done:       '완료! 아래에서 결과를 확인하세요.',
                        error:      socialExtReady ? `수집 실패${tkProgressMsg ? ` — ${tkProgressMsg}` : ''}` : '수집 실패 — 에이전트 오류 발생. 재시도하거나 Headless OFF로 전환해보세요.',
                        idle:       '',
                      }[tkJobStatus]}</span>
                    </div>
                  )}

                  <div className="mt-auto">
                    <button
                      onClick={handleTkRequest}
                      disabled={tkJobStatus === 'submitting' || (!socialExtReady && !tkAgentReady)}
                      className="w-full bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white py-3.5 rounded-lg font-medium text-sm flex items-center justify-center gap-2.5 transition-all active:scale-95"
                    >
                      {tkJobStatus === 'submitting'
                        ? <Loader2 className="animate-spin" size={16} />
                        : <Music size={16} />}
                      {tkJobStatus === 'submitting' ? '수집 중...' : (socialExtReady || tkAgentReady) ? '수집 시작' : igLocalRunning ? '업데이트 필요' : '에이전트 필요'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Results */}
              {(tkResults.length > 0 || tkResultsLoading) && (
                <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm overflow-hidden">
                  <div className="flex items-center justify-between px-6 py-4 border-b border-[#e0e1ef]">
                    <div className="flex items-center gap-2.5">
                      <Music size={14} className="text-cyan-500" />
                      <span className="text-sm font-medium text-[#0f0f23]">수집 결과</span>
                      <span className="text-xs text-[#1a1a2e]">{tkResults.length}개 계정</span>
                    </div>
                    <button onClick={() => { const hdr = '계정\t영상수\t평균조회수\t수집일'; const rows = tkResults.map(r => [r.username, r.videoCount, r.avgViews, r.scrapedAt ? new Date(r.scrapedAt).toLocaleDateString('ko-KR') : ''].join('\t')); navigator.clipboard.writeText([hdr, ...rows].join('\n')); }} className="flex items-center gap-1 px-2.5 py-1 bg-[#f0f0f8] hover:bg-[#eaeaf4] text-[#1a1a2e] hover:text-[#0f0f23] rounded text-xs transition-all"><Clipboard size={11} /> 복사</button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-[#f4f5fb] text-[#5a5a7a] text-[11px]">
                        <tr>
                          <th className="px-6 py-3.5 font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Account</th>
                          <th className="px-6 py-3.5 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Videos</th>
                          <th className="px-6 py-3.5 text-right font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Avg Views</th>
                          <th className="px-6 py-3.5 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Status</th>
                          <th className="px-6 py-3.5 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Scraped At</th>
                          <th className="px-6 py-3.5 text-center font-semibold text-[11px] uppercase tracking-[0.05em] text-[#8888a8]">Detail</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#ececf5]">
                        {tkResultsLoading ? (
                          <tr><td colSpan={6} className="py-16 text-center"><Loader2 className="animate-spin mx-auto text-[#1a1a2e]" size={22} /></td></tr>
                        ) : tkResults.map(r => (
                          <tr key={r.username} className="hover:bg-[#f5f5fc] transition-colors group">
                            <td className="px-6 py-3.5">
                              <div className="flex items-center gap-2.5">
                                <div className="w-8 h-8 rounded-full bg-gradient-to-br from-cyan-500 to-pink-500 flex items-center justify-center shrink-0">
                                  <span className="text-white text-xs font-bold">{r.username[0]?.toUpperCase()}</span>
                                </div>
                                <div>
                                  <div className="text-[12px] font-semibold text-[#3a3a5a] group-hover:text-cyan-700 transition-colors">@{r.username}</div>
                                  {r.error && <div className="text-[10px] text-red-600 mt-0.5">{r.error}</div>}
                                </div>
                              </div>
                            </td>
                            <td className="px-6 py-3.5 text-center">
                              <span className="bg-[#f0f0f8] px-2.5 py-1 rounded text-[#1a1a2e] text-xs border border-[#e0e1ef]">{r.videoCount}</span>
                            </td>
                            <td className="px-6 py-3.5 text-right text-sm font-semibold text-cyan-700 tabular-nums">{r.avgViews.toLocaleString()}</td>
                            <td className="px-6 py-3.5 text-center">
                              <span className={`text-[10px] px-2 py-0.5 rounded ${r.status === 'completed' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
                                {r.status === 'completed' ? '완료' : '오류'}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-center text-[13px] text-[#1a1a2e] font-mono">
                              {new Date(r.scrapedAt).toLocaleDateString('ko-KR')}
                            </td>
                            <td className="px-6 py-3.5 text-center">
                              <button
                                onClick={() => setSelectedTkUser(r)}
                                disabled={!r.videoCount}
                                className="p-1.5 bg-[#f0f0f8] hover:bg-cyan-600 hover:text-white text-[#1a1a2e] rounded-lg transition-all disabled:opacity-20 active:scale-90"
                              >
                                <Eye size={14} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

          ) : activeTab === 'creator' ? (
            /* ══════════════════════════════════════════════════════════
               Creator 탭
               ══════════════════════════════════════════════════════════ */
            <div className="animate-in fade-in duration-300 w-full space-y-6">
              {/* 헤더 */}
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-[22px] font-bold text-[#0f0f23] tracking-tight flex items-center gap-2">
                    <BookUser size={20} className="text-violet-600" /> Creator
                  </h2>
                  <p className="text-[13px] text-[#5a5a7a] mt-1">크리에이터 정보를 저장하면 분석 탭에서 자동완성으로 불러올 수 있어요</p>
                </div>
                <button
                  onClick={() => openCreatorForm()}
                  className="flex items-center gap-1.5 px-4 py-2 bg-violet-600 hover:bg-violet-700 text-white rounded-lg text-sm font-medium transition-all active:scale-95"
                >
                  <Plus size={14} /> 크리에이터 추가
                </button>
              </div>

              {/* 소속 필터 (패러블 / 외부) */}
              {creators.length > 0 && (() => {
                const cnt = {
                  all:      creators.length,
                  parable:  creators.filter(c => c.affiliation === 'parable').length,
                  external: creators.filter(c => c.affiliation === 'external').length,
                  none:     creators.filter(c => !c.affiliation).length,
                };
                const opts: ['all' | CreatorAffiliation | 'none', string][] = [
                  ['all', '전체'], ['parable', '패러블'], ['external', '외부'], ['none', '미분류'],
                ];
                const sortOpts: ['default' | 'name' | 'subscribers', string][] = [
                  ['default', '등록순'], ['name', '가나다순'], ['subscribers', '유튜브 구독자순'],
                ];
                return (
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-1.5">
                    {opts.map(([v, label]) => {
                      const on = creatorAffFilter === v;
                      return (
                        <button
                          key={v}
                          onClick={() => setCreatorAffFilter(v)}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                            on ? 'bg-violet-600 border-violet-600 text-white' : 'bg-white border-[#e0e1ef] text-[#5a5a7a] hover:border-violet-300'
                          }`}
                        >
                          {label}
                          <span className={`text-[10px] font-bold ${on ? 'text-violet-100' : 'text-[#a0a0b8]'}`}>{cnt[v]}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-2">
                    {creatorSort === 'subscribers' && (
                      <span className="text-[11px] text-[#a0a0b8]">
                        {creatorStatsUpdatedAt
                          ? `구독자 기준: ${new Date(creatorStatsUpdatedAt).toLocaleDateString('ko-KR')} (매주 월 00시 갱신)`
                          : '구독자 데이터 없음 (매주 월 00시 수집)'}
                      </span>
                    )}
                    <div className="flex items-center gap-1 p-1 bg-[#f0f0f8] rounded-lg">
                      {sortOpts.map(([v, label]) => (
                        <button
                          key={v}
                          onClick={() => setCreatorSort(v)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all ${creatorSort === v ? 'bg-white text-violet-600 shadow-sm' : 'text-[#8888a8] hover:text-[#4a4a6a]'}`}
                        >{label}</button>
                      ))}
                    </div>
                  </div>
                  </div>
                );
              })()}

              {/* 크리에이터 카드 그리드 */}
              {creators.length === 0 ? (
                <div className="bg-white border border-[#e4e5f0] rounded-2xl py-20 flex flex-col items-center gap-3">
                  <BookUser size={36} className="text-[#c0c0d4]" strokeWidth={1.2} />
                  <p className="text-[14px] text-[#8888a8]">저장된 크리에이터가 없습니다</p>
                  <button
                    onClick={() => openCreatorForm()}
                    className="mt-1 flex items-center gap-1.5 px-4 py-2 bg-violet-600 hover:bg-violet-700 text-white rounded-lg text-sm font-medium transition-all active:scale-95"
                  >
                    <Plus size={14} /> 지금 추가하기
                  </button>
                </div>
              ) : (() => {
                // 가나다순: 한글 이름 먼저(가나다), 그다음 영문·숫자 등
                const nameKey = (n: string) => (/^[\uAC00-\uD7A3\u3131-\u318E]/.test(n.trim()) ? 0 : 1);
                const byName = (a: Creator, b: Creator) =>
                  nameKey(a.name) - nameKey(b.name) || a.name.localeCompare(b.name, 'ko', { sensitivity: 'base', numeric: true });
                const subs = (c: Creator) => creatorStats[c.id]?.youtubeSubscribers ?? null;
                const visible = creators
                  .filter(c => creatorAffFilter === 'all'
                    || (creatorAffFilter === 'none' ? !c.affiliation : c.affiliation === creatorAffFilter));
                if (creatorSort === 'name') visible.sort(byName);
                else if (creatorSort === 'subscribers') visible.sort((a, b) => {
                  const sa = subs(a), sb = subs(b);
                  if (sa == null && sb == null) return byName(a, b);
                  if (sa == null) return 1;
                  if (sb == null) return -1;
                  return sb - sa || byName(a, b);
                });
                const fmtSubs = (n: number) => n >= 1e8 ? `${(n / 1e8).toFixed(1).replace(/\.0$/, '')}억`
                  : n >= 1e4 ? `${(n / 1e4).toFixed(n >= 1e6 ? 0 : 1).replace(/\.0$/, '')}만`
                  : n.toLocaleString();
                if (visible.length === 0) return (
                  <div className="bg-white border border-[#e4e5f0] rounded-2xl py-12 text-center text-[13px] text-[#8888a8]">
                    이 조건에 맞는 크리에이터가 없습니다
                  </div>
                );
                return (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-3">
                  {visible.map(c => (
                    <div key={c.id} className="group relative bg-white border border-[#e4e5f0] rounded-xl p-3 flex flex-col items-center gap-2 hover:border-violet-300 hover:shadow-sm transition-all">
                      {/* 썸네일 */}
                      {c.thumbnailUrl ? (
                        <img src={c.thumbnailUrl} className="w-12 h-12 rounded-full object-cover border border-[#e4e5f0]" />
                      ) : (
                        <div className="w-12 h-12 rounded-full bg-gradient-to-br from-violet-400 to-violet-600 flex items-center justify-center shrink-0">
                          <span className="text-white text-xl font-bold leading-none">{(c.name[0] ?? '?').toUpperCase()}</span>
                        </div>
                      )}
                      {/* 이름 */}
                      <span className="text-[11px] font-semibold text-[#1a1a2e] text-center line-clamp-2 leading-tight w-full">{c.name}</span>
                      {/* 유튜브 구독자 (주간 저장값) */}
                      {subs(c) != null && (
                        <span className="text-[10px] text-[#8888a8] leading-none" title="YouTube 구독자 (모든 채널 합계 · 매주 월요일 갱신)">구독자 {fmtSubs(subs(c)!)}</span>
                      )}
                      {/* 소속 배지 */}
                      {c.affiliation && (
                        <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold leading-none ${
                          c.affiliation === 'parable' ? 'bg-violet-100 text-violet-700' : 'bg-slate-100 text-slate-600'
                        }`}>
                          {c.affiliation === 'parable' ? '패러블' : '외부'}
                        </span>
                      )}
                      {/* 편집·삭제 버튼 (hover 시 노출) */}
                      <div className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 transition-opacity flex gap-0.5">
                        <button
                          onClick={() => openCreatorForm(c)}
                          className="p-1 rounded bg-white/90 shadow-sm hover:bg-violet-100 text-[#8888a8] hover:text-violet-700 transition-colors"
                          title="편집"
                        >
                          <Pencil size={10} />
                        </button>
                        <button
                          onClick={() => { if (confirm(`"${c.name}" 크리에이터를 삭제할까요?`)) deleteCreator(c.id); }}
                          className="p-1 rounded bg-white/90 shadow-sm hover:bg-red-50 text-[#8888a8] hover:text-red-500 transition-colors"
                          title="삭제"
                        >
                          <Trash2 size={10} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                );
              })()}

              {/* 안내 배너 */}
              {creators.length > 0 && (
                <div className="bg-violet-50 border border-violet-200 rounded-xl px-5 py-3.5 flex items-start gap-3">
                  <Info size={15} className="text-violet-500 shrink-0 mt-0.5" />
                  <p className="text-[12px] text-violet-700 leading-relaxed">
                    분석 탭의 입력창에 크리에이터 이름(예: <strong>해봄</strong>)을 입력하면 자동완성 목록이 나타납니다. 선택 시 해당 탭에 맞는 ID가 자동으로 입력됩니다.
                  </p>
                </div>
              )}
            </div>




          ) : activeTab === 'system-log' ? (
            /* ══════════════════════════════════════════════════════════
               System Log 탭 (PIN 보호)
               ══════════════════════════════════════════════════════════ */
            <div className="animate-in fade-in duration-300 w-full min-h-[70vh]">
              <SystemLogViewer
                logs={sysLogs}
                filter={sysLogFilter}
                onFilterChange={setSysLogFilter}
                onLogout={() => {}}
                subscribeRef={sysLogUnsubRef}
                onLogsUpdate={setSysLogs}
              />
            </div>

          ) : activeTab === 'install' ? (
            /* ══════════════════════════════════════════════════════════
               로컬 에이전트 통합 설치 탭
               ══════════════════════════════════════════════════════════ */
            <div className="animate-in fade-in duration-300 w-full space-y-6">
              {/* 헤더 */}
              <div>
                <h2 className="text-[22px] font-bold text-[#0f0f23] tracking-tight">로컬 에이전트 설치</h2>
                <p className="text-sm text-[#8888a8] mt-1">라이브 지표 · Instagram · TikTok 분석에 필요한 모든 에이전트를 한 번에 설치합니다</p>
              </div>

              {/* 2-column grid on wide screens */}
              <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">

                {/* 통합 설치 카드 — 넓게 */}
                <div className="xl:col-span-2 bg-gradient-to-br from-violet-600/10 to-blue-600/10 border border-violet-300 rounded-2xl p-7">
                  <div className="flex items-center gap-3 mb-5">
                    <div className="w-11 h-11 rounded-xl bg-violet-100 flex items-center justify-center shrink-0">
                      <Package2 size={22} className="text-violet-600" />
                    </div>
                    <div>
                      <div className="text-base font-bold text-[#0f0f23]">TubeMetric 전체 에이전트</div>
                      <div className="text-xs text-[#8888a8] mt-0.5">Python · 모든 패키지 내장 — 별도 설치 불필요</div>
                    </div>
                    <span className="ml-auto text-[10px] bg-violet-600/20 text-violet-700 px-2.5 py-1 rounded-full border border-violet-300 font-semibold shrink-0">권장</span>
                  </div>

                  {/* 포함 항목 */}
                  <div className="grid grid-cols-3 gap-3 mb-6">
                    {[
                      { icon: Tv2,       color: 'text-orange-600', bg: 'bg-orange-50 border-orange-200', label: '라이브 지표 분석', port: '8001' },
                      { icon: Instagram, color: 'text-pink-600',   bg: 'bg-pink-50 border-pink-200',     label: 'Instagram 분석', port: '8003' },
                      { icon: Music,     color: 'text-cyan-700',   bg: 'bg-cyan-50 border-cyan-200',     label: 'TikTok 분석',    port: '8003' },
                    ].map(({ icon: Icon, color, bg, label, port }) => (
                      <div key={label} className={`flex items-center gap-3 p-4 rounded-xl border ${bg}`}>
                        <Icon size={18} className={color} />
                        <div>
                          <div className="text-[13px] font-semibold text-[#3a3a5a]">{label}</div>
                          <div className="text-[11px] text-[#aaaac0] mt-0.5">port {port}</div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* 특징 */}
                  <div className="grid grid-cols-2 gap-2 mb-7 text-xs text-[#5a5a7a]">
                    {[
                      'Python 런타임 내장 — pip 불필요',
                      'Windows 시작 시 자동 실행',
                      'Chrome 버전 자동 감지 (146, 147, ...)',
                      'bot 감지 우회 (yt-dlp 쿠키 방식)',
                    ].map(t => (
                      <p key={t} className="flex items-center gap-2">
                        <CheckCircle2 size={13} className="text-emerald-600 shrink-0" />
                        {t}
                      </p>
                    ))}
                  </div>

                  {/* 다운로드 버튼 */}
                  <div className="flex flex-col sm:flex-row gap-3">
                    {(detectOS() === 'windows' || detectOS() === 'other') && (
                      <a
                        href={ALL_INSTALLER_URLS.windows}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          setWaitingForAgent(true);
                          const stop = waitForLocalAgent(() => {
                            setLocalAgentRunning(true);
                            setWaitingForAgent(false);
                            checkInstagramAgentTikTokSupport().then(ok => { setIgLocalRunning(ok); setTkAgentReady(ok); });
                          });
                          setTimeout(stop, 300000);
                        }}
                        className="flex items-center justify-center gap-2 flex-1 py-3.5 bg-violet-600 hover:bg-violet-700 text-white text-sm font-semibold rounded-xl transition-colors shadow-sm shadow-violet-200"
                      >
                        <Download size={16} /> Windows (.exe) 다운로드
                      </a>
                    )}
                    {(detectOS() === 'macos' || detectOS() === 'other') && (
                      <a
                        href={ALL_INSTALLER_URLS.macos}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          setWaitingForAgent(true);
                          const stop = waitForLocalAgent(() => {
                            setLocalAgentRunning(true);
                            setWaitingForAgent(false);
                            checkInstagramAgentTikTokSupport().then(ok => { setIgLocalRunning(ok); setTkAgentReady(ok); });
                          });
                          setTimeout(stop, 300000);
                        }}
                        className="flex items-center justify-center gap-2 flex-1 py-3.5 bg-[#eeeffe] hover:bg-violet-100 text-violet-700 text-sm font-semibold rounded-xl transition-colors"
                      >
                        <Download size={16} /> macOS (.pkg) 다운로드
                      </a>
                    )}
                  </div>

                  {waitingForAgent && (
                    <div className="mt-4 flex items-center gap-2 text-xs text-[#8888a8]">
                      <Loader2 size={12} className="animate-spin text-violet-600" />
                      설치 완료 후 에이전트 자동 감지 대기 중...
                    </div>
                  )}
                </div>

                {/* 오른쪽: 연결 상태 + 설치 안내 */}
                <div className="flex flex-col gap-4">
                  {/* 연결 상태 */}
                  <div className="bg-white border border-[#e0e1ef] rounded-xl p-5 space-y-3">
                    <p className="text-sm font-semibold text-[#0f0f23]">에이전트 연결 상태</p>
                    {[
                      { label: '라이브 지표 에이전트', port: '8001', ok: localAgentRunning },
                      { label: 'Instagram · TikTok 에이전트', port: '8003', ok: igLocalRunning },
                    ].map(({ label, port, ok }) => (
                      <div key={port} className="flex items-center justify-between py-2 border-b border-[#f0f0f8] last:border-0">
                        <div className="flex items-center gap-2.5 text-xs text-[#5a5a7a]">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${ok ? 'bg-emerald-400 animate-pulse' : 'bg-[#d0d0e8]'}`} />
                          <span>{label}</span>
                          <span className="text-[#c0c0d8] font-mono">:{port}</span>
                        </div>
                        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${ok ? 'text-emerald-700 bg-emerald-50' : 'text-[#9090b0] bg-[#f0f0f8]'}`}>
                          {ok ? '연결됨' : '미연결'}
                        </span>
                      </div>
                    ))}
                  </div>

                  {/* 설치 방법 */}
                  <div className="bg-white border border-[#e0e1ef] rounded-xl p-5 flex-1">
                    <p className="text-sm font-semibold text-[#0f0f23] mb-4">설치 방법</p>
                    <ol className="space-y-3 text-xs text-[#5a5a7a]">
                      {[
                        '위 다운로드 버튼으로 파일을 받습니다',
                        <>다운로드된 파일을 실행하고 <strong className="text-[#1a1a2e]">다음</strong>을 클릭합니다</>,
                        '설치가 완료되면 두 에이전트가 자동으로 시작됩니다',
                        <>이 페이지에서 연결 상태가 <span className="text-emerald-600 font-medium">연결됨</span>으로 바뀌면 수집 가능합니다</>,
                      ].map((step, i) => (
                        <li key={i} className="flex items-start gap-3">
                          <span className="w-5 h-5 rounded-full bg-violet-100 text-violet-700 text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">{i+1}</span>
                          <span className="leading-relaxed">{step}</span>
                        </li>
                      ))}
                    </ol>
                    <p className="text-[11px] text-[#aaaac0] mt-5 pt-3 border-t border-[#f0f0f8]">※ PC에 Chrome이 설치되어 있어야 합니다</p>
                  </div>
                </div>
              </div>
            </div>

          ) : (
            <div className="space-y-5 animate-in fade-in duration-300">
              {/* 헤더 */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-[22px] font-bold text-[#0f0f23] tracking-tight">데이터 대시보드</h2>
                  <p className="text-[13px] text-[#5a5a7a] mt-1">수집된 데이터를 한눈에 확인하고 엑셀로 내보내세요</p>
                </div>
                <button
                  onClick={handleDownloadExcel}
                  className="inline-flex items-center gap-2 bg-emerald-700 hover:bg-emerald-600 text-white px-5 py-2.5 rounded-lg font-medium text-sm transition-all active:scale-95 self-start sm:self-auto"
                >
                  <FileSpreadsheet size={15} /> 엑셀로 내보내기
                </button>
              </div>

              {/* 서브탭 */}
              <div className="flex gap-1 bg-[#f2f2f8] p-1 rounded-xl w-fit">
                {([
                  { id: 'channel', label: '채널 분석', icon: TrendingUp },
                  { id: 'video', label: '영상 분석', icon: Video },
                  { id: 'scraper', label: '스크래퍼 결과', icon: Activity },
                ] as const).map(tab => (
                  <button
                    key={tab.id}
                    onClick={() => { setDashboardSubTab(tab.id); if (tab.id === 'scraper') loadScraperResults(); }}
                    className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium transition-all ${
                      dashboardSubTab === tab.id ? 'bg-[#eeeef6] text-violet-700' : 'text-[#5a5a7a] hover:text-[#5a5a7a]'
                    }`}
                  >
                    <tab.icon size={13} /> {tab.label}
                    {tab.id === 'scraper' && scraperJobStatus === 'pending' && (
                      <span className="w-1.5 h-1.5 bg-yellow-400 rounded-full animate-pulse ml-0.5" />
                    )}
                  </button>
                ))}
              </div>

              {/* KPI 카드 - 채널 */}
              {dashboardSubTab === 'channel' && (() => {
                const done = channelResults.filter(r => r.status === 'completed');
                const avgS = done.length > 0 ? Math.round(done.reduce((s,r)=>s+r.avgShortsViews,0)/done.length) : 0;
                const avgL = done.length > 0 ? Math.round(done.reduce((s,r)=>s+r.avgLongViews,0)/done.length) : 0;
                const totalVids = done.reduce((s,r)=>s+r.shortsCountFound+r.longCountFound,0);
                return (
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    {[
                      { label: '완료 채널', value: done.length, sub: `전체 ${channelResults.length}개`, icon: Users, color: 'text-violet-600' },
                      { label: 'Shorts 평균 조회', value: avgS > 0 ? avgS.toLocaleString() : '—', sub: '완료 채널 기준', icon: Radio, color: 'text-violet-600' },
                      { label: 'Longform 평균 조회', value: avgL > 0 ? avgL.toLocaleString() : '—', sub: '완료 채널 기준', icon: MonitorPlay, color: 'text-[#1a1a2e]' },
                      { label: '총 수집 영상', value: totalVids.toLocaleString(), sub: '쇼츠 + 롱폼 합계', icon: Video, color: 'text-[#1a1a2e]' },
                    ].map((kpi, i) => (
                      <div key={i} className="bg-white border border-[#e0e1ef] rounded-xl p-4 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-[#5a5a7a]">{kpi.label}</span>
                          <kpi.icon size={14} className={kpi.color} />
                        </div>
                        <div className={`text-2xl font-semibold ${kpi.color}`}>{kpi.value}</div>
                        <div className="text-xs text-[#1a1a2e]">{kpi.sub}</div>
                      </div>
                    ))}
                  </div>
                );
              })()}

              {/* KPI 카드 - 영상 */}
              {dashboardSubTab === 'video' && (() => {
                const done = videoResults.filter(v => v.status === 'completed');
                const avgViews = done.length > 0 ? Math.round(done.reduce((s,v)=>s+v.viewCount,0)/done.length) : 0;
                const totalLikes = done.reduce((s,v)=>s+v.likeCount,0);
                const shortsCount = videoResults.filter(v=>v.isShort).length;
                return (
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    {[
                      { label: '분석 영상', value: done.length, sub: `전체 ${videoResults.length}개`, icon: Video, color: 'text-violet-600' },
                      { label: '평균 조회수', value: avgViews > 0 ? avgViews.toLocaleString() : '—', sub: '완료 영상 기준', icon: Eye, color: 'text-violet-600' },
                      { label: '총 좋아요', value: totalLikes.toLocaleString(), sub: '수집 영상 합계', icon: ThumbsUp, color: 'text-[#1a1a2e]' },
                      { label: 'Shorts 비율', value: videoResults.length > 0 ? `${Math.round(shortsCount/videoResults.length*100)}%` : '—', sub: `쇼츠 ${shortsCount} / 롱폼 ${videoResults.filter(v=>!v.isShort).length}`, icon: Radio, color: 'text-[#1a1a2e]' },
                    ].map((kpi, i) => (
                      <div key={i} className="bg-white border border-[#e0e1ef] rounded-xl p-4 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-[#5a5a7a]">{kpi.label}</span>
                          <kpi.icon size={14} className={kpi.color} />
                        </div>
                        <div className={`text-2xl font-semibold ${kpi.color}`}>{kpi.value}</div>
                        <div className="text-xs text-[#1a1a2e]">{kpi.sub}</div>
                      </div>
                    ))}
                  </div>
                );
              })()}

              {/* KPI 카드 - 스크래퍼 */}
              {dashboardSubTab === 'scraper' && (() => {
                const avgS = scraperResults.length > 0 ? Math.round(scraperResults.reduce((s,r)=>s+r.avgShortsViews,0)/scraperResults.length) : 0;
                const avgL = scraperResults.length > 0 ? Math.round(scraperResults.reduce((s,r)=>s+r.avgLongViews,0)/scraperResults.length) : 0;
                const lastDate = scraperResults.length > 0 && (scraperResults[0] as any).scrapedAt
                  ? new Date((scraperResults[0] as any).scrapedAt).toLocaleDateString('ko-KR') : '—';
                return (
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    {[
                      { label: '수집 채널', value: scraperResults.length, sub: '스크래퍼 결과', icon: Activity, color: 'text-violet-600' },
                      { label: 'Shorts 평균 조회', value: avgS > 0 ? avgS.toLocaleString() : '—', sub: '전체 채널 평균', icon: Radio, color: 'text-violet-600' },
                      { label: 'Longform 평균 조회', value: avgL > 0 ? avgL.toLocaleString() : '—', sub: '전체 채널 평균', icon: MonitorPlay, color: 'text-[#1a1a2e]' },
                      { label: '최근 수집일', value: lastDate, sub: '가장 최근 기준', icon: CalendarDays, color: 'text-[#1a1a2e]' },
                    ].map((kpi, i) => (
                      <div key={i} className="bg-white border border-[#e0e1ef] rounded-xl p-4 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-[#5a5a7a]">{kpi.label}</span>
                          <kpi.icon size={14} className={kpi.color} />
                        </div>
                        <div className={`text-2xl font-semibold ${kpi.color}`}>{kpi.value}</div>
                        <div className="text-xs text-[#1a1a2e]">{kpi.sub}</div>
                      </div>
                    ))}
                  </div>
                );
              })()}

              {/* ── 스크래퍼 결과 (GitHub Raw) ─────────────────────────────── */}
              {dashboardSubTab === 'scraper' && (
                <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm overflow-hidden">
                  <div className="px-6 py-4 border-b border-[#e0e1ef] flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Activity size={15} className="text-violet-600" />
                      <span className="font-medium text-[#0f0f23] text-sm">로컬 스크래퍼 결과</span>
                      <span className="text-xs text-[#1a1a2e]">from GitHub Raw</span>
                    </div>
                    <button
                      onClick={loadScraperResults}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-[#f0f0f8] hover:bg-[#eaeaf4] rounded-lg text-[12px] font-semibold text-[#3a3a5a] hover:text-[#1a1a2e] transition-all"
                    >
                      {scraperResultsLoading ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />}
                      새로고침
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-[#f4f5fb] text-[#5a5a7a] text-[11px]">
                        <tr>
                          <th className="px-6 py-4 font-medium">Channel</th>
                          <th className="px-6 py-4 text-center font-medium">Subscribers</th>
                          <th className="px-6 py-4 text-right font-medium">Shorts Avg</th>
                          <th className="px-6 py-4 text-right font-medium">Longform Avg</th>
                          <th className="px-6 py-4 text-center font-medium">Scraped At</th>
                          <th className="px-6 py-4 text-center font-medium">Detail</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#ececf5]">
                        {scraperResultsLoading ? (
                          <tr><td colSpan={6} className="py-16 text-center"><Loader2 className="animate-spin mx-auto text-[#1a1a2e]" size={24} /></td></tr>
                        ) : scraperResults.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-24 text-center">
                              <div className="flex flex-col items-center gap-3 text-[#1a1a2e]">
                                <Activity size={36} strokeWidth={1} />
                                <p className="text-sm font-medium">아직 스크래퍼 결과가 없습니다.</p>
                                <p className="text-xs">로컬 스크래퍼 탭에서 채널을 요청하세요.</p>
                              </div>
                            </td>
                          </tr>
                        ) : (
                          scraperResults.map((r) => (
                            <tr key={r.channelId} className="hover:bg-[#f5f5fc] transition-colors group">
                              <td className="px-6 py-4 flex items-center gap-4">
                                {r.thumbnail ? (
                                  <img src={r.thumbnail} className="w-10 h-10 rounded-lg object-cover border border-[#e0e1ef]" />
                                ) : (
                                  <div className="w-10 h-10 bg-[#f0f1f8] rounded-lg flex items-center justify-center"><Activity className="text-[#1a1a2e]" size={16} /></div>
                                )}
                                <div>
                                  <div className="font-medium text-[#1a1a2e] text-sm group-hover:text-violet-600 transition-colors">{r.channelName}</div>
                                  <div className="text-xs text-[#1a1a2e] font-mono mt-0.5">{r.channelId}</div>
                                </div>
                              </td>
                              <td className="px-6 py-4 text-center">
                                <span className="bg-[#f0f0f8] px-3 py-1 rounded-lg text-[#1a1a2e] text-xs border border-[#e0e1ef]">{formatNumber(r.subscriberCount)}</span>
                              </td>
                              <td className="px-6 py-4 text-right">
                                <div className="text-base font-semibold text-violet-600">{r.avgShortsViews.toLocaleString()}</div>
                                <div className="text-[13px] text-[#5a5a7a] mt-1">{r.shortsCountFound} Shorts</div>
                              </td>
                              <td className="px-6 py-4 text-right">
                                <div className="text-base font-semibold text-[#1a1a2e]">{r.avgLongViews.toLocaleString()}</div>
                                <div className="text-[13px] text-[#5a5a7a] mt-1">{r.longCountFound} Videos</div>
                              </td>
                              <td className="px-6 py-4 text-center text-xs text-[#5a5a7a] font-mono">
                                {(r as any).scrapedAt ? new Date((r as any).scrapedAt).toLocaleDateString('ko-KR') : '—'}
                              </td>
                              <td className="px-6 py-4 text-center">
                                <button
                                  onClick={() => setSelectedChannel(r)}
                                  className="p-2 bg-[#f0f0f8] hover:bg-violet-600 hover:text-white text-[#1a1a2e] rounded-lg transition-all active:scale-90"
                                >
                                  <Eye size={16} />
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {dashboardSubTab !== 'scraper' && (
              <div className="bg-white rounded-xl border border-[#e4e5f0] shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    {dashboardSubTab === 'channel' ? (
                      <>
                        <thead className="bg-[#f4f5fb] text-[#5a5a7a] text-[11px]">
                          <tr>
                            <th className="px-6 py-4 font-medium">Channel Information</th>
                            <th className="px-6 py-4 text-center font-medium">Subscribers</th>
                            <th className="px-6 py-4 text-right font-medium">Shorts Avg</th>
                            <th className="px-6 py-4 text-right font-medium">Longform Avg</th>
                            <th className="px-6 py-4 text-center font-medium">Detail</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#ececf5]">
                          {channelResults.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="py-24 text-center">
                                <div className="flex flex-col items-center gap-3 text-[#1a1a2e]">
                                  <LayoutDashboard size={36} strokeWidth={1} />
                                  <p className="text-sm font-medium">No channel data analyzed yet.</p>
                                </div>
                              </td>
                            </tr>
                          ) : (
                            channelResults.map((r) => (
                              <tr key={r.channelId} className="hover:bg-[#f5f5fc] transition-colors group">
                                <td className="px-6 py-4 flex items-center gap-4">
                                  <div className="relative">
                                    {r.thumbnail ? (
                                      <img src={r.thumbnail} className="w-10 h-10 rounded-lg object-cover border border-[#e0e1ef]" />
                                    ) : (
                                      <div className="w-10 h-10 bg-[#f0f1f8] rounded-lg flex items-center justify-center">
                                        <Loader2 className="animate-spin text-[#1a1a2e]" size={16} />
                                      </div>
                                    )}
                                  </div>
                                  <div>
                                    <div className="font-medium text-[#1a1a2e] text-sm group-hover:text-violet-600 transition-colors flex items-center gap-2">
                                      {r.channelName}
                                      {r.status === 'error' && (
                                        <span className="text-xs bg-red-50 text-red-600 px-2 py-0.5 rounded border border-red-500/20">Error</span>
                                      )}
                                    </div>
                                    <div className="text-xs text-[#1a1a2e] font-mono mt-0.5 max-w-[200px] truncate">{r.status === 'error' ? r.error : r.channelId}</div>
                                  </div>
                                </td>
                                <td className="px-6 py-4 text-center">
                                  <span className="bg-[#f0f0f8] px-3 py-1 rounded-lg text-[#1a1a2e] text-xs border border-[#e0e1ef]">
                                    {r.status === 'completed' ? formatNumber(r.subscriberCount) : '...'}
                                  </span>
                                </td>
                                <td className="px-6 py-4 text-right">
                                  <div className="text-base font-semibold text-violet-600">{r.avgShortsViews.toLocaleString()}</div>
                                  <div className="text-[13px] text-[#5a5a7a] mt-1">{r.shortsCountFound} Shorts</div>
                                </td>
                                <td className="px-6 py-4 text-right">
                                  <div className="text-base font-semibold text-[#1a1a2e]">{r.avgLongViews.toLocaleString()}</div>
                                  <div className="text-[13px] text-[#5a5a7a] mt-1">{r.longCountFound} Videos</div>
                                </td>
                                <td className="px-6 py-4 text-center">
                                  <button
                                    disabled={r.status !== 'completed'}
                                    onClick={() => setSelectedChannel(r)}
                                    className="p-2 bg-[#f0f0f8] hover:bg-violet-600 hover:text-white text-[#1a1a2e] rounded-lg transition-all disabled:opacity-20 active:scale-90"
                                  >
                                    <Eye size={16} />
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </>
                    ) : (
                      <>
                        <thead className="bg-[#f4f5fb] text-[#5a5a7a] text-[11px]">
                          <tr>
                            <th className="px-6 py-4 font-medium">Video Details</th>
                            <th className="px-6 py-4 font-medium">Channel</th>
                            <th className="px-6 py-4 text-center font-medium">Stats (Likes/Comments)</th>
                            <th className="px-6 py-4 text-right font-medium">View Count</th>
                            <th className="px-6 py-4 text-center font-medium">Detail</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#ececf5]">
                          {videoResults.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="py-24 text-center">
                                <div className="flex flex-col items-center gap-3 text-[#1a1a2e]">
                                  <MonitorPlay size={36} strokeWidth={1} />
                                  <p className="text-sm font-medium">No video data analyzed yet.</p>
                                </div>
                              </td>
                            </tr>
                          ) : (
                            videoResults.map((v) => (
                              <tr key={v.videoId} className="hover:bg-[#f5f5fc] transition-colors group">
                                <td className="px-6 py-4 flex items-center gap-4">
                                  <div className="relative shrink-0">
                                    {v.thumbnail ? (
                                      <img src={v.thumbnail} className={`rounded-lg object-cover border border-[#e0e1ef] ${v.isShort ? 'w-8 h-12' : 'w-16 h-10'}`} />
                                    ) : (
                                      <div className="w-10 h-10 bg-[#f0f1f8] rounded-lg flex items-center justify-center">
                                        <Loader2 className="animate-spin text-[#1a1a2e]" size={16} />
                                      </div>
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="font-medium text-[#1a1a2e] text-sm group-hover:text-violet-600 transition-colors truncate max-w-[300px]">{v.title}</div>
                                    <div className="text-xs text-[#1a1a2e] font-mono mt-0.5">{v.status === 'error' ? v.error : v.videoId}</div>
                                  </div>
                                </td>
                                <td className="px-6 py-4">
                                  <div className="text-sm text-[#1a1a2e]">{v.channelTitle || '...'}</div>
                                </td>
                                <td className="px-6 py-4 text-center">
                                  <div className="flex flex-col items-center gap-1">
                                    <span className="text-xs text-violet-600 flex items-center gap-1">
                                      <ThumbsUp size={11} /> {v.likeCount.toLocaleString()}
                                    </span>
                                    <span className="text-xs text-[#1a1a2e] flex items-center gap-1">
                                      <MessageSquare size={11} /> {v.commentCount.toLocaleString()}
                                    </span>
                                  </div>
                                </td>
                                <td className="px-6 py-4 text-right">
                                  <div className="text-base font-semibold text-[#1a1a2e]">{v.viewCount.toLocaleString()}</div>
                                </td>
                                <td className="px-6 py-4 text-center flex items-center justify-center gap-2">
                                  <button
                                    disabled={v.status !== 'completed'}
                                    onClick={() => setSelectedVideo(v)}
                                    className="p-2 bg-[#f0f0f8] hover:bg-[#eaeaf4] hover:text-[#1a1a2e] text-[#1a1a2e] rounded-lg transition-all disabled:opacity-20 active:scale-90"
                                  >
                                    <Eye size={16} />
                                  </button>
                                  <a
                                    href={v.isShort ? `https://youtube.com/shorts/${v.videoId}` : `https://youtube.com/watch?v=${v.videoId}`}
                                    target="_blank"
                                    className="inline-block p-2 bg-[#f0f0f8] hover:bg-violet-600 hover:text-white text-[#1a1a2e] rounded-lg transition-all active:scale-90"
                                  >
                                    <ExternalLink size={15} />
                                  </a>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </>
                    )}
                  </table>
                </div>
              </div>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};

// ── CreatorAutocomplete 컴포넌트 ─────────────────────────────────────────────
type ACField = 'youtube' | 'live' | 'instagram' | 'tiktok';

interface CreatorAutocompleteProps {
  value: string;
  onChange: (v: string) => void;
  onCommit: () => void;
  /** 여러 값을 한 번에 추가할 때 호출 (youtube/live의 경우) */
  onAddMultiple?: (values: string[]) => void;
  creators: Creator[];
  field: ACField;
  placeholder?: string;
  className?: string;
}

function getFieldValues(c: Creator, field: ACField): string[] {
  switch (field) {
    case 'youtube':   return c.youtubeChannelIds ?? [];
    case 'live':      return c.liveMetricsIds ?? [];
    case 'instagram': return c.instagramUsername ? [c.instagramUsername] : [];
    case 'tiktok':    return c.tiktokUsername ? [c.tiktokUsername] : [];
  }
}

const CreatorAutocomplete: React.FC<CreatorAutocompleteProps> = ({
  value, onChange, onCommit, onAddMultiple, creators, field, placeholder, className,
}) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const suggestions = value.trim().length > 0
    ? creators.filter(c => {
        const q = value.toLowerCase();
        return c.name.toLowerCase().includes(q) ||
          getFieldValues(c, field).some(v => v.toLowerCase().includes(q));
      })
    : [];

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const pick = (c: Creator) => {
    const vals = getFieldValues(c, field);
    if (vals.length === 0) { onChange(c.name); setOpen(false); return; }
    if (vals.length === 1) {
      onChange(vals[0]);
      setOpen(false);
    } else if (onAddMultiple) {
      // 여러 개: draft 비우고 전부 추가
      onAddMultiple(vals);
      onChange('');
      setOpen(false);
    } else {
      onChange(vals[0]);
      setOpen(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    const lines = text.split(/[\r\n\t]+/).map(s => s.trim()).filter(Boolean);
    if (lines.length <= 1) return; // 단일 값은 기본 동작
    e.preventDefault();
    if (onAddMultiple) {
      onAddMultiple(lines);
    } else {
      lines.forEach(line => { onChange(line); onCommit(); });
    }
    onChange('');
    setOpen(false);
  };

  return (
    <div ref={ref} className="relative flex-1">
      <input
        value={value}
        onChange={e => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={e => {
          if (e.key === 'Enter') { setOpen(false); onCommit(); }
          if (e.key === 'Escape') setOpen(false);
        }}
        onPaste={handlePaste}
        placeholder={placeholder}
        className={className}
      />
      {open && suggestions.length > 0 && (
        <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-white border border-[#e0e1ef] rounded-xl shadow-lg overflow-hidden max-h-52 overflow-y-auto">
          {suggestions.map(c => {
            const vals = getFieldValues(c, field);
            return (
              <button
                key={c.id}
                type="button"
                onMouseDown={e => { e.preventDefault(); pick(c); }}
                className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-violet-50 text-left transition-colors"
              >
                <div className="w-7 h-7 rounded-full bg-gradient-to-br from-violet-500 to-indigo-500 flex items-center justify-center shrink-0">
                  <span className="text-white text-[10px] font-bold">{c.name[0]?.toUpperCase()}</span>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-semibold text-[#0f0f23]">{c.name}</div>
                  {vals.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-0.5">
                      {vals.map((v, i) => <span key={i} className="text-[10px] text-[#8888a8] font-mono bg-[#f4f4f8] px-1 rounded truncate max-w-[160px]">{v}</span>)}
                    </div>
                  )}
                </div>
                {vals.length > 1 && (
                  <span className="text-[10px] text-violet-500 shrink-0 font-medium">{vals.length}개 추가</span>
                )}
                {vals.length === 0 && (
                  <span className="text-[10px] text-[#c0c0d4] shrink-0">ID 없음</span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

// ── SystemLogViewer 컴포넌트 ──────────────────────────────────────────────────
interface SystemLogViewerProps {
  logs: SystemLogEntry[];
  filter: 'all' | 'connection' | 'analysis' | 'error' | 'system';
  onFilterChange: (f: 'all' | 'connection' | 'analysis' | 'error' | 'system') => void;
  onLogout: () => void;
  subscribeRef: React.MutableRefObject<(() => void) | null>;
  onLogsUpdate: (logs: SystemLogEntry[]) => void;
}

const LEVEL_STYLE: Record<string, string> = {
  info:  'bg-emerald-50 text-emerald-700 border-emerald-200',
  warn:  'bg-yellow-50 text-yellow-700 border-yellow-200',
  error: 'bg-red-50 text-red-700 border-red-200',
};

const CAT_STYLE: Record<string, string> = {
  connection: 'bg-blue-50 text-blue-700 border-blue-200',
  analysis:   'bg-violet-50 text-violet-700 border-violet-200',
  error:      'bg-red-50 text-red-700 border-red-200',
  system:     'bg-[#f0f0f8] text-[#5a5a7a] border-[#e0e1ef]',
};

const CAT_LABEL: Record<string, string> = {
  connection: '연결',
  analysis:   '분석',
  error:      '오류',
  system:     '시스템',
};

function relTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 60)  return `${s}초 전`;
  if (s < 3600) return `${Math.floor(s/60)}분 전`;
  if (s < 86400) return `${Math.floor(s/3600)}시간 전`;
  return `${Math.floor(s/86400)}일 전`;
}

const SystemLogViewer: React.FC<SystemLogViewerProps> = ({
  logs, filter, onFilterChange, onLogout, subscribeRef, onLogsUpdate,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    const unsub = subscribeSystemLogs(onLogsUpdate);
    subscribeRef.current = unsub;
    return () => { unsub(); subscribeRef.current = null; };
  }, []);

  const filtered = filter === 'all' ? logs : filter === 'error' ? logs.filter(l => l.level === 'error' || l.level === 'warn') : logs.filter(l => l.category === filter);

  const FILTERS: Array<{ id: typeof filter; label: string }> = [
    { id: 'all',   label: '전체' },
    { id: 'error', label: '오류' },
  ];

  return (
    <div className="space-y-5">
      {/* 헤더 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-[22px] font-bold text-[#0f0f23] tracking-tight flex items-center gap-2">
            <Terminal size={20} className="text-violet-600" /> System Log
          </h2>
          <div className="flex items-center gap-2 mt-1">
            <p className="text-[13px] text-[#5a5a7a]">수집 오류 및 예외 발생 시 자동 기록됩니다</p>
            <span className={`text-[10px] px-2 py-0.5 rounded-full border font-medium ${isFirebaseConfigured() ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-yellow-50 text-yellow-700 border-yellow-200'}`}>
              {isFirebaseConfigured() ? '● Firebase 연결됨' : '● 로컬 저장'}
            </span>
          </div>
        </div>
      </div>

      {/* 필터 */}
      <div className="flex gap-1 bg-[#f2f2f8] p-1 rounded-xl w-fit">
        {FILTERS.map(f => (
          <button
            key={f.id}
            onClick={() => onFilterChange(f.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              filter === f.id ? 'bg-white text-violet-700 shadow-sm' : 'text-[#5a5a7a] hover:text-[#1a1a2e]'
            }`}
          >
            {f.label}
            {f.id !== 'all' && (
              <span className="ml-1 text-[9px] opacity-60">
                {logs.filter(l => l.category === f.id).length}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* 로그 목록 */}
      <div className="space-y-2">
        {filtered.length === 0 ? (
          <div className="bg-white border border-[#e4e5f0] rounded-xl py-16 text-center">
            <Terminal size={28} className="mx-auto text-[#c0c0d4] mb-3" />
            <p className="text-[13px] text-[#8888a8]">기록된 로그가 없습니다.</p>
          </div>
        ) : (
          filtered.map((log, idx) => {
            const key = log.id ?? `${log.timestamp}-${idx}`;
            const isOpen = expandedId === key;
            return (
              <div
                key={key}
                className={`bg-white border rounded-xl overflow-hidden transition-all ${
                  log.level === 'error' ? 'border-red-200' : 'border-[#e4e5f0]'
                }`}
              >
                <button
                  className="w-full px-5 py-3.5 flex items-start gap-3 text-left hover:bg-[#f8f8fd] transition-colors"
                  onClick={() => setExpandedId(isOpen ? null : key)}
                >
                  {/* level dot */}
                  <span className={`mt-0.5 shrink-0 text-[10px] px-1.5 py-0.5 rounded border font-bold ${LEVEL_STYLE[log.level] ?? LEVEL_STYLE.info}`}>
                    {log.level.toUpperCase()}
                  </span>
                  {/* category */}
                  <span className={`mt-0.5 shrink-0 text-[10px] px-1.5 py-0.5 rounded border font-medium ${CAT_STYLE[log.category] ?? CAT_STYLE.system}`}>
                    {CAT_LABEL[log.category] ?? log.category}
                  </span>
                  {/* message */}
                  <span className="flex-1 text-[13px] text-[#1a1a2e] font-medium leading-snug">{log.message}</span>
                  {/* time */}
                  <span className="shrink-0 text-[11px] text-[#a0a0b8] font-mono" title={log.timestamp}>
                    {relTime(log.timestamp)}
                  </span>
                  <ChevronDown size={13} className={`shrink-0 text-[#a0a0b8] transition-transform mt-0.5 ${isOpen ? 'rotate-180' : ''}`} />
                </button>
                {isOpen && (
                  <div className="px-5 pb-4 pt-3 border-t border-[#f0f0f8] text-[12px] text-[#5a5a7a] space-y-2">
                    <div className="grid grid-cols-2 gap-x-6 gap-y-1.5">
                      <div>
                        <span className="text-[10px] font-semibold text-[#a0a0b8] uppercase tracking-wide">발생 시각</span>
                        <div className="font-mono text-[11px] text-[#3a3a5a] mt-0.5">{new Date(log.timestamp).toLocaleString('ko-KR')}</div>
                      </div>
                      {(log.details as any)?.location && (
                        <div>
                          <span className="text-[10px] font-semibold text-[#a0a0b8] uppercase tracking-wide">발생 위치</span>
                          <div className="text-[11px] text-[#3a3a5a] mt-0.5 font-medium">{(log.details as any).location}</div>
                        </div>
                      )}
                      {(log.clientOS || (log.details as any)?.os) && (
                        <div>
                          <span className="text-[10px] font-semibold text-[#a0a0b8] uppercase tracking-wide">접속 컴퓨터</span>
                          <div className="text-[11px] text-[#3a3a5a] mt-0.5">{(log.details as any)?.os || log.clientOS}</div>
                        </div>
                      )}
                      {log.userAgent && (
                        <div className="col-span-2">
                          <span className="text-[10px] font-semibold text-[#a0a0b8] uppercase tracking-wide">브라우저</span>
                          <div className="text-[10px] text-[#a0a0b8] mt-0.5 font-mono truncate">{log.userAgent.slice(0, 120)}</div>
                        </div>
                      )}
                    </div>
                    {log.details && Object.keys(log.details).filter(k => !['location','os'].includes(k)).length > 0 && (
                      <pre className="bg-[#f4f5fb] rounded-lg px-3 py-2 text-[11px] font-mono overflow-x-auto whitespace-pre-wrap break-all text-[#3a3a5a]">
                        {JSON.stringify(Object.fromEntries(Object.entries(log.details).filter(([k]) => !['location','os'].includes(k))), null, 2)}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

export default App;
