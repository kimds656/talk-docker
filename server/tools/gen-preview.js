// 경로: server/tools/gen-preview.js
// 기능: server/lib/mail-templates.js 의 shell() 렌더 결과를 브라우저에서 바로 확인할 수
//       있는 정적 HTML(server/tools/mail-preview.html)로 출력한다.
//       - 실제 발송본은 로고를 CID 첨부(cid:assettalk-logo)로 참조하지만,
//         브라우저에는 첨부가 없으므로 data URI 로 치환해 동일하게 보이도록 한다.
//       - 샘플 데이터는 '파트너 초대' 메일(POST /api/external-invite) 기준.
// 실행: cd server/tools && node gen-preview.js

'use strict'

const fs   = require('fs')
const path = require('path')
const ML   = require('../lib/mail-templates')

const OUT_FILE = path.join(__dirname, 'mail-preview.html')

const SAMPLE = {
  inviterName:   '김득수',
  inviterTenant: '한국펀드서비스(주)',
  inviteUrl:     'https://talk.k-fs.co.kr/talk/invite/SAMPLE-TOKEN',
}

const html = ML.shell({
  subject:   '엣셋톡에 초대되었습니다',
  preheader: `${SAMPLE.inviterName}님이 엣셋톡에 초대했어요. 링크 유효기간은 72시간입니다.`,
  // [수정] 헤더의 배지('새 초대')·큰 제목('엣셋톡에 초대되었습니다') 미사용.
  //   로고 + assetTalk + 엣셋톡 까지만 노출하고 바로 본문으로 이어진다.
  body:
    ML.intro(`<strong style="color:#0f172a;">${SAMPLE.inviterName}</strong>님 <span style="color:#64748b;">(${SAMPLE.inviterTenant})</span>이 <strong style="color:#0f172a;">"엣셋톡"</strong>에 초대했습니다.`) +
    ML.callout('별도 회원가입 없이 <strong>아래 버튼 한 번</strong>으로 바로 참여할 수 있어요.', 'info') +
    ML.button('채팅 참여하기 →', SAMPLE.inviteUrl) +
    ML.rawHtml(`<p style="margin:0;font-size:12px;line-height:1.6;color:#94a3b8;">버튼이 동작하지 않으면 아래 주소를 복사해 브라우저에 붙여넣어 주세요.<br><a href="${SAMPLE.inviteUrl}" style="color:#5a5a8d;text-decoration:underline;word-break:break-all;">${SAMPLE.inviteUrl}</a></p>`, 16) +
    ML.meta([
      ['링크 유효기간', '72시간'],
      ['발송 안내',    '본 메일은 발신 전용입니다'],
      ['공개 범위',    '참여 시 귀하의 닉네임과 소속이 초청자에게 공개됩니다'],
    ]),
})

// 파일 상단 주석 — 경로/기능 표기 (프로젝트 공통 규칙)
const HEADER = `<!--
  경로: server/tools/mail-preview.html
  기능: assetTalk 파트너 초대 메일 미리보기 (발송본과 동일한 마크업)
        - 생성 : server/tools/gen-preview.js
        - 소스 : server/lib/mail-templates.js  (shell / intro / callout / button / rawHtml / meta)
        - 발송 : server/server.js  POST /api/external-invite
        - 헤더 : 네이비 gradient(#1a3a7a → #2455a4), 로고 56x52 중앙 배치
                 배지·큰제목 미사용 (로고 + assetTalk + 엣셋톡 까지만)
        - 로고 : 실제 메일은 cid:${ML.LOGO_CID} 첨부 참조
                 → 이 파일에서는 브라우저 확인용으로 data URI 치환
        - 주의 : 이 파일을 직접 수정하지 말 것.
                 server/lib/mail-templates.js 를 고친 뒤 gen-preview.js 로 재생성.
        - 생성일: ${new Date().toISOString().slice(0, 10)}
-->
`

// CID → data URI 치환 (브라우저에서 로고가 보이도록)
const logo = ML.logoAttachment[0]
const withLogo = html.replace(
  new RegExp(`cid:${ML.LOGO_CID}`, 'g'),
  `data:${logo.contentType};base64,${logo.content}`
)

// doctype 바로 뒤에 주석 삽입 (doctype 앞에 두면 구형 클라이언트에서 quirks mode 유발)
const out = withLogo.replace(/^(<!doctype html>\r?\n?)/i, `$1${HEADER}`)

fs.writeFileSync(OUT_FILE, out)
console.log('생성 완료 →', OUT_FILE, `(${out.length} bytes)`)
