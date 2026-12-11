# TubeMetric SoftC 수집기 (크롬 확장 · 테스트)

라이브 지표분석을 `undetected_chromedriver` 없이, **내가 평소 쓰는 크롬**에서 직접 수집하는 테스트 버전입니다.
실제 크롬이라 자동화 흔적이 없어서 Vercel 보안 검문소(“브라우저를 확인하고 있습니다”)를 평소 브라우징처럼 통과합니다.

## 설치 (1분)
1. [브랜치 zip 다운로드](https://github.com/ysm9942/PARABLE-TUBEMETRIC/archive/refs/heads/test/softc-extension.zip) 후 압축을 풉니다.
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

## 파일
| 파일 | 역할 |
|---|---|
| `manifest.json` | MV3 설정 (softc.one 접근 권한만 요청) |
| `background.js` | 탭 열기, 검문소 대기, DOM 파싱, 페이지 이동 |
| `hook.js` | softc.one 페이지의 fetch/XHR 응답 기록 (API 탐지용) |
| `bridge.js` | 대시보드 페이지 ↔ 확장 메시지 중계 (`parable-tubemetric*.vercel.app`, `localhost` 에서만 동작) |

## 제거
`chrome://extensions` 에서 “TubeMetric SoftC 수집기 (테스트)” 삭제.
