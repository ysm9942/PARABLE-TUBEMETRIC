# TubeMetric 수집기 (크롬 확장 · 테스트)

라이브 지표분석, Instagram 릴스, TikTok 수집을 `undetected_chromedriver`·로컬 에이전트 없이, **내가 평소 쓰는 크롬**에서 직접 수집하는 테스트 버전입니다.
실제 크롬이라 자동화 흔적이 없어서 Vercel 보안 검문소(“브라우저를 확인하고 있습니다”)를 평소 브라우징처럼 통과합니다.

## 설치 (1분)
1. [브랜치 zip 다운로드](https://github.com/ysm9942/PARABLE-TUBEMETRIC/archive/refs/heads/test/softc.zip) 후 압축을 풉니다.
2. 크롬 주소창에 `chrome://extensions` 입력 → 오른쪽 위 **개발자 모드** 켜기.
3. **압축해제된 확장 프로그램을 로드합니다** 클릭 → 압축 푼 폴더 안의 `softc-extension` 폴더 선택.
4. 테스트 대시보드 페이지를 **새로고침**하면 라이브 지표분석 탭에 “SoftC 크롬 확장 연결됨”이 표시됩니다.

## 동작 방식
- 대시보드에서 수집을 누르면 확장이 백그라운드 탭으로 `viewership.softc.one/channel/.../streams` 를 엽니다.
- 기존 `scraper/softc_server.py` 와 같은 규칙으로 DOM 을 파싱하고 페이지 버튼을 눌러 다음 페이지로 넘어갑니다.
  (페이지 간 2~4초, 크리에이터 간 3~6초 랜덤 대기 유지)
- 검문소가 15초 넘게 안 풀리면 softc.one 탭을 앞으로 띄웁니다. 필요하면 그 탭에서 직접 확인을 끝내면 이어서 진행됩니다.
- 수집 중 softc.one 이 내부적으로 호출하는 API(fetch/XHR)를 기록해서 결과 아래 “내부 API 탐지 결과”에 보여줍니다.
  나중에 DOM 파싱 대신 JSON API 직접 호출로 바꾸기 위한 정보입니다.

## Instagram / TikTok (v0.2.0~)
- 라이브 지표처럼 **백그라운드 탭**에서 조용히 수집하고 끝나면 닫습니다(v0.4.0~). 창이 따로 열리지 않습니다.
- 탭이 앞으로 뜨는 경우는 세 가지뿐입니다: Instagram 로그인 필요, TikTok 보안 퍼즐, 두 API 방식이 모두 막혀 화면 파싱(스크롤)으로 넘어갈 때.
- **Instagram**: 크롬에서 instagram.com 에 로그인돼 있어야 합니다. 로그인 화면이 뜨면 창을 앞으로 띄우고 2분간 기다립니다.
  수집 순서: ① Instagram 웹 내부 API(릴스 목록, 조회·좋아요·댓글·날짜·캡션 한 번에) → ② 페이지가 받은 GraphQL 응답 → ③ 기존과 같은 화면 파싱 + 릴스별 메타 태그.
  기존 에이전트의 마우스 hover 방식이 필요 없어졌습니다.
- **TikTok**: 로그인 없이도 됩니다. 페이지 안에서 영상 목록 API(`/api/post/item_list`)를 직접 호출해(TikTok 웹 SDK가 서명을 붙임) 스크롤 없이
  조회·좋아요·댓글·업로드일·길이를 수집하고, 고정 영상은 제외합니다. 실패하면 기존과 같은 화면 파싱(조회수만)으로 넘어갑니다.
  보안 퍼즐이 뜨면 창을 앞으로 띄우니 직접 풀어 주세요.

## 수집 방식 (v0.7.0, 2026년 12월 기준 조사 반영)
**Instagram** (위에서부터 순서대로 시도, 차단 신호가 오면 다음 단계로 넘어가지 않고 중단)
1. (선택) **공식 Graph API — Business Discovery**: 대시보드에서 토큰을 설정하면 1순위. 비즈니스·크리에이터 계정의 릴스 조회수·좋아요·댓글. 무료·차단 위험 없음. 개인 계정은 불가.
2. **GraphQL clips 커넥션** (`doc_id 27234427476213202`, `xdt_api__v1__clips__user__connection_v2`): 2026년 7월 instaloader 가 조회수 수집용으로 채택한 최신 경로. 페이지가 실제로 보낸 요청에서 최신 doc_id 를 자동으로 찾아 씀.
3. **REST** `/api/v1/clips/user/`
4. 페이지가 받은 응답 추출 → 5. 화면 파싱(최후 수단)

**TikTok**
1. **페이지 안에서 영상 목록 API 직접 호출**: TikTok 웹 SDK 가 X-Bogus·X-Gnarly 서명을 자동으로 붙이므로, 서명 알고리즘을 따라 만들 필요가 없음(서명 리버싱 프로젝트들은 TikTok 업데이트 때마다 깨짐). `/api/post/item_list` 와 `/api/creator/item_list` 중 페이지가 실제로 쓰는 경로를 자동 감지.
2. 첫 화면 응답 → 3. 화면 파싱(최후 수단)
- 프로필 통계(팔로워·총 좋아요·영상 수)도 함께 수집.
- 공식 TikTok API(Display API 는 본인 계정만, Research API 는 연구기관 전용)는 다른 크리에이터 조회 용도로 쓸 수 없어 제외.

## 업데이트
새 zip 을 받아 같은 위치에 덮어쓴 뒤 `chrome://extensions` 에서 확장 카드의 새로고침(↻) 버튼을 누르고, 대시보드를 새로고침합니다.
다른 폴더에 풀었다면 기존 확장을 삭제하고 새 폴더를 다시 로드하면 됩니다.

## 차단(IP 밴) 방지 안전장치 (v0.5.0~)
| 장치 | 내용 |
|---|---|
| 동시 수집 1개 | 수집이 돌고 있으면 다른 수집 요청은 거절 |
| 요청 간격 | 페이지 로드·API 호출마다 최소 간격 + 랜덤 지연 (softc 2.5초~, Instagram 4초~, TikTok 3초~), 대상 사이 3~6초 |
| 긴 휴식 | softc 10개 / Instagram 5개 / TikTok 8개마다 30~90초 휴식 |
| 한도 | 1회 최대 softc 30 / Instagram 20 / TikTok 30개, 하루 최대 200 / 60 / 100개 (KST 자정 초기화) |
| 차단 감지 → 즉시 중단 | 429·403·401, 보안 검문소 통과 실패, Instagram challenge·checkpoint, TikTok 보안 퍼즐 미해결·비정상 상태 코드 |
| 쿨다운 | 차단 감지 시 softc 10분 / Instagram 30분 / TikTok 15분부터 반복될 때마다 2배 (최대 24시간). 경고가 남아 있으면 요청 간격도 자동으로 늘림 |
| 캐시 | 같은 대상·조건은 softc 3시간, Instagram·TikTok 6시간 동안 다시 요청하지 않고 저장된 결과 사용 |
| 다른 방식으로 넘어가지 않음 | 차단 신호가 오면 화면 파싱 같은 대체 방식으로 요청을 더 보내지 않고 멈춤 |

상태는 브라우저를 껐다 켜도 유지되며, 대시보드 각 탭에 오늘 사용량과 쿨다운 상태가 표시됩니다.

## 크롬 버전 호환 (v0.3.0~)
- 크롬 드라이버를 쓰지 않으므로 크롬이 업데이트돼도 버전을 맞출 필요가 없습니다. (undetected_chromedriver 의 "Chrome 버전 불일치" 문제 자체가 없음)
- 최소 크롬 102 이상(2022년 5월 출시)이면 동작합니다. 크롬 111 미만에서는 페이지 스크립트 주입 방식으로 자동 전환되고,
  `executeScript` 의 MAIN world 가 안 되는 환경이면 기본 world 로 다시 실행합니다.
- 엣지(Edge), 웨일(Whale), 브레이브 등 크로미움 기반 브라우저에서도 같은 방법으로 설치할 수 있습니다.

## 파일
| 파일 | 역할 |
|---|---|
| `manifest.json` | MV3 설정 (softc.one 접근 권한만 요청) |
| `background.js` | 탭 열기, 검문소 대기, DOM 파싱, 페이지 이동 |
| `hook.js` | softc.one 페이지의 fetch/XHR 응답 기록 (API 탐지용) |
| `hook_social.js` | Instagram/TikTok 페이지가 받은 API 응답 기록 |
| `guard.js` | 차단 방지(속도 제한·한도·쿨다운·캐시) |
| `social.js` | Instagram 릴스 · TikTok 영상 수집 |
| `inject.js` | 구버전 크롬용: hook 스크립트를 페이지에 직접 주입 |
| `bridge.js` | 대시보드 페이지 ↔ 확장 메시지 중계 (`parable-tubemetric*.vercel.app`, `localhost` 에서만 동작) |

## 제거
`chrome://extensions` 에서 “TubeMetric 수집기 (테스트)” 삭제.
