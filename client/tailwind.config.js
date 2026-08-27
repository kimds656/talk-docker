/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        /* ── 비즈니스 네이비 팔레트 ──────────────────────
         * bg-0  : 전체 배경  #edf0f4
         * bg-1  : 패널/사이드바  #ffffff
         * bg-2  : 카드/모달  #f4f5f7
         * bg-3  : 입력창/호버  #edf0f4
         * bg-4  : 구분 영역  #dce1e8
         * bg-h  : 활성 행 하이라이트  #d5e3f5
         * ──────────────────────────────────────────── */
        bg: {
          0: '#edf0f4',
          1: '#ffffff',
          2: '#f4f5f7',
          3: '#edf0f4',
          4: '#dce1e8',
          h: '#d5e3f5',
        },
        brand: {
          blue:   '#2455a4',   /* 미드 네이비 — 액센트 */
          purple: '#1b3557',   /* 딥 네이비  — 헤더/CTA */
          green:  '#1e7d4a',   /* 온라인/성공 */
          orange: '#b45309',   /* 협업/경고 */
        },
        text: {
          1: '#1a2433',   /* 기본 텍스트 — 딥 차콜 */
          2: '#4e5f72',   /* 보조 텍스트 */
          3: '#8d9baa',   /* 흐린 텍스트 */
        },
      },
      opacity: { '12': '0.12' },
      fontFamily: {
        sans: ['Noto Sans KR', 'system-ui', 'sans-serif'],
        mono: ['Space Mono', 'monospace'],
      },
      animation: {
        'float':    'float 12s ease-in-out infinite',
        'slide-in': 'slideIn .2s ease',
        'fade-in':  'fadeIn .2s ease',
        'blink':    'blink 1.2s ease-in-out infinite',
      },
      keyframes: {
        float:   { '0%,100%': { transform: 'translate(0,0)' }, '50%': { transform: 'translate(30px,-30px)' } },
        slideIn: { from: { transform: 'translateX(20px)', opacity: 0 }, to: { transform: 'translateX(0)', opacity: 1 } },
        fadeIn:  { from: { opacity: 0, transform: 'translateY(8px)' }, to: { opacity: 1, transform: 'translateY(0)' } },
        blink:   { '0%,80%,100%': { opacity: .2 }, '40%': { opacity: 1 } },
      },
    },
  },
  plugins: [],
}
