// 경로: client/src/version.js
// 개요: 앱 버전 단일 관리 파일 (Single Source of Truth)
//   - 버전 정보를 이 파일 한 곳에서만 관리한다.
//   - 시스템 소개(HelpModal) / 버전 정보(MoreSubNav) / 법적 링크(LegalLinks) 등
//     화면의 모든 버전 표기는 여기서 import 하여 사용한다.
//   - 배포할 때마다 아래 APP_BUILD 숫자만 올리면, 새로고침 후 화면의 버전으로
//     최신 배포 반영 여부를 즉시 확인할 수 있다. (예: 1.0.0+95 → 1.0.0+96)
//
// 사용 예:
//   import { APP_VERSION_FULL } from '../../version'
//   <span>v{APP_VERSION_FULL}</span>   // → v1.0.0+95

export const APP_VERSION = '1.0.1'   // 시맨틱 버전 (major.minor.patch)
export const APP_BUILD   = '198'      // 빌드 번호 — 배포마다 증가

// 표시용 전체 버전 문자열 (예: "1.0.0+95")
export const APP_VERSION_FULL = `${APP_VERSION}+${APP_BUILD}`

export default APP_VERSION_FULL
