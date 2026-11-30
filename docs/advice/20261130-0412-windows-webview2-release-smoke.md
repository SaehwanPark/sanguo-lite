---
date: "2026-11-30T04:12:06Z"
git_commit: "19c0694dc734017a18468a7bf5b295f0eb0b6a10"
related_files:
  - .github/workflows/release.yml
  - scripts/smoke-cdp.mjs
topic: windows-webview2-release-smoke
---

### 자문 답변

게임 프로세스가 살아 있고 9222가 `ECONNREFUSED`라는 사실은 리스너가 없었다는 뜻입니다. WebView2가 초기화됐는지, 브라우저 프로세스가 디버깅 인자를 받았는지는 아직 확인되지 않았습니다. Edge의 CDP 성공은 설치본에서 이 두 조건을 보장하지 않습니다.

- **다음 CI 실행**에서 설치가 끝난 뒤 설치 경로의 EXE를 직접 실행하세요. 같은 PowerShell 단계에서 새 `WEBVIEW2_USER_DATA_FOLDER`와 `--remote-debugging-port`만 설정합니다. WebView2 브라우저 프로세스의 PID, 세션 ID, 프로필 경로, 명령줄과 포트 소유 PID를 기록하세요. 브라우저가 없으면 초기화를, 브라우저에 플래그가 없으면 환경 전달과 프로필 재사용을, 플래그가 있는데 리스너가 없으면 런타임과 DevTools 정책을 확인합니다. `/json/version`과 앱 타깃이 확인되면 기존 `smoke-cdp.mjs`를 재사용합니다.
- **CDP 리스너가 계속 열리지 않으면** 설치된 WebView2 Runtime과 호환되는 `msedgedriver`를 고정하고 WebView2 모드에서 설치 경로의 EXE를 직접 시작하세요. 먼저 타이틀을 읽는 최소 세션으로 연결을 검증한 뒤 필요한 시나리오를 옮깁니다. WebDriver도 DevTools 연결에 의존하므로 정책 차단이 확인되면 네이티브 UI 자동화로 전환하고 설치본에서 확인한 항목만 기록합니다.
- **릴리스 증거**에는 설치 EXE 경로와 해시, 런타임 버전, 타이틀과 전투 진입, 같은 프로필로 재실행한 뒤 저장 복원, 사용자 조작 후 번들 오디오 로드와 재생 진행을 남깁니다. QA 환경 변수 없이 같은 EXE를 실행해 디버깅 리스너가 열리지 않는지도 확인합니다.

### 적용

Microsoft는 관리자 권한에서 WebView2 150부터 환경 변수로 넘긴 추가 실행 인자를 무시한다고 설명한다. CI 러너의 머신 정책에 설치 실행 파일 이름으로 테스트 인자만 설정하고 종료 시 제거했다. 출시 바이너리의 설정으로 옮길 필요 없이 동일한 앱을 실행하는 경로다. [Microsoft WebView2 동작 설명](https://github.com/MicrosoftEdge/WebView2Feedback/issues/5645)
