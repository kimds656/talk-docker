# assetTalk ERP 동기화 모듈

ERP DB(`getAssetErpUser()`) → assetTalk DB(`tenants` / `users`) 주기 동기화

## 디렉토리 구조

```
erp-sync/
├── sync.js                    # 동기화 핵심 로직
├── cron.js                    # 스케줄러 (컨테이너 진입점)
├── package.json
├── Dockerfile
├── docker-compose.erp-sync.yml   # 기존 compose에 추가할 파일
└── migrate_erp.sql            # DB 마이그레이션 (최초 1회)
```

## 처리 흐름

```
ERP DB (getAssetErpUser())
   ↓ 1. SELECT
erp_usrinfo  (TRUNCATE & INSERT  — raw 원본 보존)
   ↓ 2. 가공
retire_yn=Y  →  users.is_locked = true
   ↓ 3. tenants UPSERT
   tenant_id = UPPER(TRIM(company_domain))
   ↓ 4. users INSERT / UPDATE
   - 이메일 형식 검증 (오류 시 스킵 + WARN 로그)
   - ERP 비밀번호: AES 복호화 → bcrypt 해시
   - 변경 감지: tenant 이동 / username / 비밀번호
```

## 설치 및 실행

### 1. 최초 DB 마이그레이션
```bash
psql -U assettalk -d assettalk -f migrate_erp.sql
```

### 2. erp-sync 폴더 위치
프로젝트 루트 기준으로 `../erp-sync/` 위치에 두거나,
`docker-compose.erp-sync.yml`의 `context` 경로를 수정하세요.

### 3. 컨테이너 실행 (기존 서비스와 함께)
```bash
cd docker/
docker compose -f docker-compose.yml -f ../erp-sync/docker-compose.erp-sync.yml up -d
```

### 4. 즉시 1회 동기화 (수동)
```bash
docker exec assettalk-erp-sync node sync.js
```

### 5. 로그 확인
```bash
docker logs -f assettalk-erp-sync
```

## 환경 변수

| 변수            | 기본값              | 설명 |
|----------------|--------------------|----|
| `ERP_HOST`     | 172.20.200.130     | ERP DB 호스트 |
| `ERP_PORT`     | 5432               | ERP DB 포트 |
| `ERP_DB`       | kfiamdb            | ERP DB명 |
| `ERP_USER`     | aiuser             | ERP DB 사용자 |
| `ERP_PASS`     | ai5100             | ERP DB 비밀번호 |
| `ERP_CRYPT_KEY`| AssetErpSyncKey!   | ERP 비밀번호 AES 복호화 키 |
| `SYNC_CRON`    | `0 1,13 * * *`     | cron 표현식 (기본: 01:00, 13:00) |
| `BCRYPT_ROUNDS`| 10                 | bcrypt 라운드 수 |

## ERP 비밀번호 복호화 방식

ERP의 `pw` 컬럼이 AES로 암호화된 경우 `ERP_CRYPT_KEY`로 복호화 후 bcrypt 해시로 저장합니다.
ERP `pw`가 이미 평문인 경우 복호화 실패를 무시하고 원문을 bcrypt 처리합니다.

복호화 방식이 다를 경우 `sync.js`의 `convertPassword()` 함수를 수정하세요.
