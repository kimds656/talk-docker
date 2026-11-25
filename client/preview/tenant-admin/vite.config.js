// 경로: client/preview/tenant-admin/vite.config.js
// 기능: 고객사 관리자 화면 미리보기를 '파일 하나짜리 HTML' 로 빌드한다.
//   · JS/CSS 를 모두 HTML 안에 넣어 서버 없이 더블클릭(file://)으로 열린다.
//     (file:// 에서는 type="module" 외부 스크립트가 차단되므로 IIFE + 인라인)
//   · 앱 본 빌드(client/vite.config.js)와 완전히 분리 — 앱 번들에 포함되지 않는다.
// 실행: (client 폴더에서) npx vite build --config preview/tenant-admin/vite.config.js
// 결과: client/preview/out/tenant-admin-preview.html
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from 'tailwindcss'
import autoprefixer from 'autoprefixer'
import path from 'path'
import { fileURLToPath } from 'url'

const here      = path.dirname(fileURLToPath(import.meta.url))
const clientDir = path.resolve(here, '../..')
const OUT_NAME  = 'tenant-admin-preview.html'

// 번들 JS/CSS 를 HTML 에 인라인하고 나머지 파일은 지운다
function inlineAll() {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return {
    name: 'preview-inline-all',
    enforce: 'post',
    generateBundle(_, bundle) {
      const htmlKey = Object.keys(bundle).find(k => k.endsWith('.html'))
      const html = bundle[htmlKey]
      let src = String(html.source)
      let scripts = ''
      for (const [k, a] of Object.entries(bundle)) {
        if (a.type === 'chunk') {
          src = src.replace(new RegExp(`<script[^>]*src="[^"]*${esc(a.fileName)}"[^>]*></script>\\s*`), '')
          scripts += `<script>${a.code.replace(/<\/script/gi, '<\\/script')}</script>\n`
          delete bundle[k]
        } else if (k.endsWith('.css')) {
          src = src.replace(new RegExp(`<link[^>]*href="[^"]*${esc(a.fileName)}"[^>]*>`), () => `<style>${a.source}</style>`)
          delete bundle[k]
        }
      }
      src = src.replace('</body>', () => `${scripts}</body>`)   // #root 생성 이후 실행
      html.source = src
      html.fileName = OUT_NAME
    },
  }
}

export default defineConfig({
  root: here,
  base: './',
  plugins: [react(), inlineAll()],
  css: {
    postcss: {
      plugins: [tailwindcss(path.join(clientDir, 'tailwind.config.js')), autoprefixer()],
    },
  },
  build: {
    outDir: path.resolve(here, '../out'),
    emptyOutDir: false,
    sourcemap: false,
    modulePreload: false,
    cssCodeSplit: false,
    assetsInlineLimit: 100000000,
    chunkSizeWarningLimit: 5000,
    rollupOptions: {
      output: { format: 'iife', inlineDynamicImports: true },
    },
  },
})
