# assetTalk — 파일 구조

```
assettalk/                                       ← 프로젝트 루트
│
│  package.json                                  ← 루트 패키지 (npm workspaces, 통합 스크립트)
│  .env.example                                  ← 환경변수 템플릿 → .env 로 복사 후 사용
│  README.md
│
├─ server/                                       ━━━ 백엔드 서버 ━━━
│   │
│   │  package.json                              ← 서버 의존성 (express, ws, jwt 등)
│   │  server.js                                 ← 메인 서버 (REST API + WebSocket + Web 정적 서빙)
│   │
│   ├─ uploads/                                  ← 파일 업로드 저장소 (런타임 자동 생성, .gitignore)
│   └─ client/                                   ← 웹 클라이언트 정적파일 (Docker 빌드 시 자동 복사)
│       ├─ index.html
│       ├─ styles.css
│       └─ app.js
│
├─ client-electron/                              ━━━ Electron 데스크탑 클라이언트 ━━━
│   │
│   │  package.json                              ← Electron 의존성 + electron-builder 빌드 설정
│   │  main.js                                   ← Electron 메인 프로세스 (창 생성, IPC, 파일 다이얼로그)
│   │  preload.js                                ← IPC 브릿지 (contextIsolation, electronAPI 노출)
│   │
│   ├─ src/                                      ← 렌더러 프로세스 UI
│   │   ├─ index.html                            ← 메인 화면 HTML (인증 + 채팅 레이아웃)
│   │   ├─ styles.css                            ← 다크 테마 CSS (테넌트 색상 코딩 포함)
│   │   └─ app.js                                ← 클라이언트 로직 (WebSocket, 채팅, 파일 전송)
│   │
│   ├─ assets/                                   ← 빌드 리소스 (직접 준비 필요)
│   │   ├─ icon.ico                              ← Windows 아이콘
│   │   ├─ icon.icns                             ← macOS 아이콘
│   │   └─ icon.png                              ← Linux 아이콘
│   │
│   └─ dist/                                     ← 빌드 출력 (npm run build 후 자동 생성)
│       ├─ assetTalk Setup x.x.x.exe             ← Windows NSIS 인스톨러
│       └─ assetTalk x.x.x.exe                  ← Windows Portable EXE
│
├─ client-web/                                   ━━━ 웹 클라이언트 소스 ━━━
│   └─ index.html                                ← 브라우저용 HTML (Electron과 동일 UI, IS_ELECTRON=false)
│
└─ docker/                                       ━━━ Docker / 배포 ━━━
    │
    │  Dockerfile                                ← 멀티스테이지 빌드 (node:20-alpine, 비루트 유저)
    │  docker-compose.yml                        ← 서비스 정의 (assettalk-server + nginx 프로파일)
    │
    └─ nginx/                                    ← Nginx 리버스 프록시 설정
        ├─ nginx.conf                            ← Nginx 메인 설정
        └─ conf.d/
            └─ assettalk.conf                    ← 업스트림 + WebSocket 업그레이드 + 정적파일 서빙
```

---

## 📄 파일별 역할 요약

### 루트
| 파일 | 역할 |
|------|------|
| `package.json` | npm workspaces 루트. `npm run dev` 한 번으로 서버+클라이언트 동시 실행 |
| `.env.example` | `JWT_SECRET`, `PORT`, `MAX_FILE_SIZE` 등 환경변수 템플릿 |

### server/
| 파일 | 역할 |
|------|------|
| `server.js` | Express REST API + WebSocket 서버. 멀티테넌트 격리, 파일 업로드, Web 클라이언트 정적 서빙 |
| `package.json` | 서버 의존성 선언. nodemonConfig 포함 (핫리로드 감시 경로) |
| `uploads/` | multer 파일 업로드 저장소. Docker 볼륨(`assettalk_uploads`)으로 영속 보존 |
| `client/` | Docker 빌드 시 `client-web/`과 `client-electron/src/`가 복사되어 서버가 `/` 경로로 서빙 |

### client-electron/
| 파일 | 역할 |
|------|------|
| `main.js` | Electron 메인 프로세스. BrowserWindow 생성, 타이틀바 IPC, 파일 선택 다이얼로그 |
| `preload.js` | contextBridge로 `window.electronAPI` 노출 (minimize, maximize, close, selectFile, openExternal) |
| `src/index.html` | 인증화면(로그인/회원가입) + 메인 채팅 화면 HTML 구조 |
| `src/styles.css` | 다크 테마. 테넌트(파란색) · 크로스테넌트(주황색) · 1:1(초록색) 색상 코딩 |
| `src/app.js` | WebSocket 연결, 메시지 송수신, 테넌트 필터링, 그룹 생성, 파일 전송 전체 클라이언트 로직 |
| `package.json` | electron-builder 빌드 설정. NSIS 인스톨러 + Portable EXE 동시 생성 |

### client-web/
| 파일 | 역할 |
|------|------|
| `index.html` | 브라우저 전용 HTML. `window.electronAPI` 없이 동작 (`IS_ELECTRON = false`) |

### docker/
| 파일 | 역할 |
|------|------|
| `Dockerfile` | 2단계 빌드: deps(npm ci) → runner(비루트 `assettalk` 유저). HEALTHCHECK 포함 |
| `docker-compose.yml` | `assettalk-server` 서비스 + `nginx` 프로파일 서비스. `assettalk_uploads` 볼륨 |
| `nginx/nginx.conf` | worker, gzip, client_max_body_size(50MB) 설정 |
| `nginx/conf.d/assettalk.conf` | WebSocket `Upgrade` 헤더 처리, `/uploads/` 직접 서빙, 3600s 타임아웃 |

---

## 🚀 실행 순서

```bash
# 1. 환경변수 설정
cp .env.example .env
# .env 에서 JWT_SECRET 수정

# 2-A. 로컬 개발 (서버 + Electron 동시)
npm run install:all
npm run dev

# 2-B. Docker 배포 (서버 + Web 클라이언트)
npm run docker:up
# 웹 접속: http://localhost:8080

# 2-C. Docker + Nginx
npm run docker:nginx
# 웹 접속: http://localhost:80

# 3. Electron 배포용 빌드
npm run client:build
# → client-electron/dist/ 에 EXE 생성
```

---

## 🌐 접속 엔드포인트

| 경로 | 설명 |
|------|------|
| `http://host:8080/` | 웹 클라이언트 (브라우저) |
| `http://host:8080/api/*` | REST API |
| `ws://host:8080/` | WebSocket 실시간 통신 |
| `http://host:8080/uploads/*` | 업로드 파일 다운로드 |
| `http://host:8080/health` | 서버 상태 확인 (Docker HEALTHCHECK) |









docker exec assettalk-erp-sync node /app/sync.js --debug 2>&1 | tail -50

docker exec assettalk-postgres psql -U assettalk -d assettalk -c \
  "SELECT tenant_id, tenant_name, member_type FROM tenants WHERE member_type != 1;"


  docker exec assettalk-postgres psql -U assettalk -d assettalk -c "\d erp_sync_log"


  docker exec assettalk-postgres psql -U assettalk -d assettalk -c "\d tenants"



  명령 2개 실행함
명령 2개 실행함
전체 재빌드 명령어입니다. postgres, pgadmin은 이미지 기반이라 빌드 불필요하므로 빌드 대상만 지정합니다:

bash
cd ~/asset-talk/docker

# 빌드 대상: server, client, erp-sync 3개만
docker compose build --no-cache assettalk-server assettalk-client assettalk-erp-sync

# 전체 재시작 (postgres, pgadmin은 그대로 유지)
docker compose up -d
또는 정말 전체 다 처음부터 하려면:

bash
cd ~/asset-talk/docker

# 1. 모든 컨테이너 중지 + 빌드 캐시 삭제
docker compose down
docker builder prune -f

# 2. 전체 재빌드 + 시작
docker compose build --no-cache
docker compose up -d





# 1. 인증서 생성 스크립트 실행
bash gen-cert.sh

# 2. 파일 복사
cp docker-compose.yml  ~/asset-talk/docker/docker-compose.yml
cp assettalk.conf      ~/asset-talk/docker/nginx/conf.d/assettalk.conf
mkdir -p ~/asset-talk/docker/livekit
cp livekit.yaml        ~/asset-talk/docker/livekit/livekit.yaml
cp server.js           ~/asset-talk/server/server.js

# 3. LiveKit SDK 설치
cd ~/asset-talk/server && npm install livekit-server-sdk

# 4. 재빌드 및 시작
cd ~/asset-talk/docker
docker compose build --no-cache assettalk-server assettalk-client
docker compose up -d

# 5. 브라우저 접속
# https://172.20.200.231  → 경고창 → 고급 → 계속 진행