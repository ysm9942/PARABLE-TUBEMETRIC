// 차단(IP 밴) 방지 안전장치 — background.js / social.js 공통
//
// 1) 동시 수집 1개           : 작업이 돌고 있으면 새 요청을 거절
// 2) 요청 간격(속도 제한)     : 플랫폼별 최소 간격 + 랜덤 지연, 10개마다 긴 휴식
// 3) 1회·하루 한도            : 한 번에 처리할 대상 수, 하루 총 대상 수 제한
// 4) 차단 신호 감지 → 즉시 중단 + 쿨다운(지수 백오프)
//      429·403·401, 보안 검문소/퍼즐, 로그인·challenge 리다이렉트, 빈 응답 반복 등
// 5) 결과 캐시                : 같은 대상·조건은 일정 시간 재요청하지 않음
// 상태는 chrome.storage.local 에 저장되어 브라우저를 껐다 켜도 유지된다.

/* global sleep, rand */

const GUARD_CONFIG = {
  softc:     { label: '라이브 지표(softc.one)', minGapMs: 2500, perJob: 30, perDay: 200, baseCooldownMin: 3,  cacheTtlMin: 180, restEvery: 10, restMs: [30000, 60000] },
  instagram: { label: 'Instagram',             minGapMs: 4000, perJob: 20, perDay: 60,  baseCooldownMin: 3,  cacheTtlMin: 360, restEvery: 5,  restMs: [45000, 90000] },
  tiktok:    { label: 'TikTok',                minGapMs: 3000, perJob: 30, perDay: 100, baseCooldownMin: 3,  cacheTtlMin: 360, restEvery: 8,  restMs: [30000, 60000] },
};
const MAX_COOLDOWN_MIN = 10; // 3분 → 6분 → 최대 10분

class BlockedError extends Error {
  constructor(platform, reason, opts = {}) {
    super(reason);
    this.name = 'BlockedError';
    this.platform = platform;
    this.reason = reason;
    this.strike = opts.strike !== false;   // false 면 쿨다운 없이 중단만 (예: 로그인 필요)
  }
}

const todayKey = () => {
  const d = new Date(Date.now() + 9 * 3600 * 1000); // KST 기준 날짜
  return d.toISOString().slice(0, 10);
};

async function guardLoad(platform) {
  const key = `guard:${platform}`;
  const st = (await chrome.storage.local.get(key))[key] || {};
  if (st.day !== todayKey()) { st.day = todayKey(); st.dayCount = 0; }
  st.strikes = st.strikes || 0;
  st.cooldownUntil = st.cooldownUntil || 0;
  // 이전 버전에서 걸린 긴 쿨다운(30분 등)은 새 최대치로 줄인다
  const cap = (st.lastStrikeAt || Date.now()) + MAX_COOLDOWN_MIN * 60000;
  if (st.cooldownUntil > cap) st.cooldownUntil = cap;
  st.lastAt = st.lastAt || 0;
  return st;
}
async function guardSave(platform, st) {
  await chrome.storage.local.set({ [`guard:${platform}`]: st });
}

let guardBusy = null; // 실행 중인 작업 이름

const Guard = {
  config: GUARD_CONFIG,
  BlockedError,

  async status() {
    const out = {};
    for (const p of Object.keys(GUARD_CONFIG)) {
      const st = await guardLoad(p);
      const c = GUARD_CONFIG[p];
      out[p] = {
        label: c.label,
        cooldownUntil: st.cooldownUntil > Date.now() ? st.cooldownUntil : 0,
        lastReason: st.lastReason || '',
        strikes: st.strikes,
        dayCount: st.dayCount,
        perDay: c.perDay,
        perJob: c.perJob,
      };
    }
    return { busy: guardBusy, platforms: out };
  },

  async reset(platform) {
    const st = await guardLoad(platform);
    st.cooldownUntil = 0;
    st.strikes = 0;
    st.lastReason = '';
    await guardSave(platform, st);
  },

  // 작업 시작: 동시 1개, 쿨다운 중이면 거절
  async begin(platform, jobName) {
    if (guardBusy) throw new Error(`이미 다른 수집(${guardBusy})이 진행 중입니다. 끝난 뒤 다시 시도하세요. (동시 수집 1개 제한)`);
    const st = await guardLoad(platform);
    if (st.cooldownUntil > Date.now()) {
      const t = new Date(st.cooldownUntil).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
      throw new Error(`${GUARD_CONFIG[platform].label} 차단 징후(${st.lastReason || '감지됨'})로 ${t}까지 수집을 멈춘 상태입니다. IP 차단을 막기 위한 쿨다운입니다.`);
    }
    guardBusy = jobName;
  },
  end() { guardBusy = null; },

  // 1회·하루 한도에 맞게 대상 목록을 자른다
  async allowTargets(platform, targets) {
    const c = GUARD_CONFIG[platform];
    const st = await guardLoad(platform);
    const leftToday = Math.max(0, c.perDay - st.dayCount);
    const n = Math.min(targets.length, c.perJob, leftToday);
    let note = '';
    if (n < targets.length) {
      note = leftToday < Math.min(targets.length, c.perJob)
        ? `하루 한도(${c.perDay}개) 때문에 ${targets.length - n}개는 건너뛰었습니다. 내일 다시 수집하세요.`
        : `한 번에 최대 ${c.perJob}개까지만 수집합니다. 나머지 ${targets.length - n}개는 다음에 수집하세요.`;
    }
    return { allowed: targets.slice(0, n), skipped: targets.slice(n), note };
  },

  async countTarget(platform) {
    const st = await guardLoad(platform);
    st.dayCount += 1;
    await guardSave(platform, st);
  },

  // 요청(페이지 로드·API 호출) 전 호출: 최소 간격 + 랜덤 지연
  async throttle(platform) {
    const c = GUARD_CONFIG[platform];
    const st = await guardLoad(platform);
    const gap = c.minGapMs * (1 + Math.random() * 0.6) * (1 + st.strikes * 0.5); // 최근 경고가 있으면 더 느리게
    const wait = st.lastAt + gap - Date.now();
    if (wait > 0) await sleep(wait);
    st.lastAt = Date.now();
    await guardSave(platform, st);
  },

  // 대상 n개마다 긴 휴식
  async restIfNeeded(platform, doneCount, progress) {
    const c = GUARD_CONFIG[platform];
    if (doneCount > 0 && doneCount % c.restEvery === 0) {
      const ms = rand(c.restMs[0], c.restMs[1]);
      progress && progress({ stage: 'rest', message: `차단 방지를 위해 ${Math.round(ms / 1000)}초 쉬는 중...` });
      await sleep(ms);
    }
  },

  // 차단 신호: 지수 백오프 쿨다운
  async strike(platform, reason) {
    const c = GUARD_CONFIG[platform];
    const st = await guardLoad(platform);
    st.strikes += 1;
    const min = Math.min(MAX_COOLDOWN_MIN, c.baseCooldownMin * Math.pow(2, st.strikes - 1));
    st.cooldownUntil = Date.now() + min * 60000;
    st.lastReason = reason;
    st.lastStrikeAt = Date.now();
    await guardSave(platform, st);
    return { minutes: min, until: st.cooldownUntil };
  },

  // 정상 수집 성공 시 경고 횟수를 천천히 줄인다 (마지막 경고 후 1시간 지나면 1씩)
  async success(platform) {
    const st = await guardLoad(platform);
    if (st.strikes > 0 && Date.now() - (st.lastStrikeAt || 0) > 3600 * 1000) {
      st.strikes -= 1;
      st.lastStrikeAt = Date.now();
      await guardSave(platform, st);
    }
  },

  // 결과 캐시
  async cacheGet(platform, key) {
    const k = `cache:${platform}:${key}`;
    const v = (await chrome.storage.local.get(k))[k];
    if (!v) return null;
    if (Date.now() - v.at > GUARD_CONFIG[platform].cacheTtlMin * 60000) {
      await chrome.storage.local.remove(k);
      return null;
    }
    return v;
  },
  async cacheSet(platform, key, data) {
    const k = `cache:${platform}:${key}`;
    try { await chrome.storage.local.set({ [k]: { at: Date.now(), data } }); } catch (_) { /* 용량 초과 등 무시 */ }
  },

  // 공통 실행기: 대상 목록을 한도·속도·캐시·차단 감지 규칙으로 처리
  //   worker(target) → 결과 데이터 (BlockedError 를 던지면 즉시 중단)
  async runTargets({ platform, jobName, targets, keyOf, worker, failResult, progress, force }) {
    await Guard.begin(platform, jobName);
    const results = [];
    const notices = [];
    let stopped = null;
    try {
      const { allowed, skipped, note } = await Guard.allowTargets(platform, targets);
      if (note) notices.push(note);
      let fetched = 0;
      for (let i = 0; i < allowed.length; i++) {
        const t = allowed[i];
        const key = keyOf(t);
        if (!force) {
          const hit = await Guard.cacheGet(platform, key);
          if (hit) {
            const mins = Math.round((Date.now() - hit.at) / 60000);
            progress({ stage: 'cache', index: i, total: allowed.length, message: `[${i + 1}/${allowed.length}] 캐시 사용 (${mins}분 전 결과)` });
            results.push({ ...hit.data, cached: true, cachedAt: new Date(hit.at).toISOString() });
            continue;
          }
        }
        await Guard.restIfNeeded(platform, fetched, progress);
        if (fetched > 0) await sleep(rand(3000, 6000)); // 대상 간 쿨다운
        progress({ stage: 'target', index: i, total: allowed.length, message: `[${i + 1}/${allowed.length}] ${typeof t === 'string' ? t : (t.creatorId || '')}` });
        try {
          await Guard.countTarget(platform);
          const data = await worker(t);
          fetched += 1;
          results.push(data);
          if (!data.error && data.status !== 'error') {
            await Guard.cacheSet(platform, key, data);
            await Guard.success(platform);
          }
        } catch (e) {
          if (e instanceof BlockedError) {
            let msg = e.reason;
            if (e.strike) {
              const cd = await Guard.strike(platform, e.reason);
              const t2 = new Date(cd.until).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
              msg = `${GUARD_CONFIG[platform].label} 차단 징후 감지(${e.reason}) → 즉시 중단하고 ${t2}까지 ${cd.minutes}분 쉽니다.`;
            }
            stopped = msg;
            results.push(failResult(t, msg));
            for (const rest of allowed.slice(i + 1)) results.push(failResult(rest, '차단 징후로 중단되어 수집하지 않았습니다.'));
            break;
          }
          results.push(failResult(t, String(e && e.message || e)));
        }
      }
      for (const s of skipped) results.push(failResult(s, '한도 초과로 건너뜀'));
    } finally {
      Guard.end();
    }
    if (stopped) notices.unshift(stopped);
    return { results, notice: notices.join(' '), stopped: !!stopped };
  },
};

self.Guard = Guard;
