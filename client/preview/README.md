# 화면 미리보기 (preview)

서버·DB 없이 브라우저에서 바로 열어 볼 수 있는 **화면 미리보기**입니다.
실제 화면 컴포넌트(`client/src/...`)를 그대로 쓰고, API 응답만 샘플 데이터로 바꿉니다.
앱 본 빌드(`client/vite.config.js`)와 분리되어 있어 운영 번들에는 포함되지 않습니다.

## 열기

`out/tenant-admin-preview.html` 을 더블클릭 (Chrome / Edge 권장, 인터넷 연결 불필요)

상단 노란 바에서 장면을 바꿀 수 있습니다. 주소 뒤에 `?scene=gate` 처럼 붙이면 그 장면으로 시작합니다
(`console` · `gate` · `denied` · `system`).

디자인은 assetMail **메일관리자 화면**과 같은 체계입니다(남색 사이드바 · 청회색 바탕 · 흰 카드 · 남색 [조회] 단추).
색 · 크기 값은 `client/src/pages/tenantAdmin/ui.jsx` 한 곳에 모여 있습니다.

| 장면 | 내용 |
|---|---|
| ① 고객사 관리자 화면 | 대시보드 · 구성원 · 인사 반영 현황 · 협력사 · 퇴사자 이력 · 회사 설정 · 담당자 관리 (왼쪽 메뉴) |
| ② 비밀번호 재확인 | 관리자 화면 진입 전 본인 확인 — 미리보기 비밀번호 `preview` |
| ③ 권한 없음 | 담당자가 아닌 사용자가 들어왔을 때 |
| ④ 시스템 관리자: 톡 담당자 지정 | 시스템 관리자 화면 › 회원사 관리 › '톡 담당자' 팝업 |

- 버튼(잠금 해제, 스위치, 승인/반려, 열람 등)은 실제처럼 동작하지만 **메모리에서만** 바뀝니다. 새로고침하면 초기화됩니다.
- 퇴사자 이력 › '오퇴사' 신청의 **열람** 버튼으로 열람 화면(조회조건·워터마크·첨부 받기)을 볼 수 있습니다.
- 모든 인물·회사·대화 내용은 **가상의 샘플**입니다.

## 다시 만들기 (화면 코드를 고친 뒤)

```bash
cd client
npx vite build --config preview/tenant-admin/vite.config.js
# → preview/out/tenant-admin-preview.html
```

> Windows 에서 rollup/esbuild 네이티브 바이너리 오류가 나면 Linux 컨테이너에서 빌드하세요.
> ```bash
> docker run --rm -v "$PWD":/w -w /w node:20-alpine sh -c "npm ci && npx vite build --config preview/tenant-admin/vite.config.js"
> ```

## 구성

| 파일 | 역할 |
|---|---|
| `tenant-admin/index.html` | 미리보기 진입 HTML |
| `tenant-admin/main.jsx` | 장면 전환 바 + 실제 화면 컴포넌트 렌더 |
| `tenant-admin/mock.js` | 가짜 API(샘플 데이터). **반드시 화면 모듈보다 먼저 import** — axios 기본 어댑터를 교체 |
| `tenant-admin/vite.config.js` | JS/CSS 를 HTML 하나에 인라인하는 빌드 설정 |
| `out/tenant-admin-preview.html` | 결과물 (단일 파일) |

화면에 새 API 를 추가했다면 `mock.js` 의 `route()` 에 샘플 응답을 추가하세요.
없는 API 는 화면에 "미리보기에 없는 API" 오류로 표시됩니다.
