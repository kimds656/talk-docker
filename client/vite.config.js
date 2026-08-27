// 경로: client/vite.config.js
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// CAPACITOR=1 npm run build:app 로 실행 시 앱용 빌드
const isCapacitor = process.env.CAPACITOR === '1'

export default defineConfig({
  // 앱: base='/'  (file:// 또는 capacitor:// 프로토콜)
  // 웹: base='/talk/'
  base: isCapacitor ? '/' : '/talk/',

  plugins: [react()],

  server: {
    port: 3000,
    proxy: {
      '/talk/api':     { target: 'http://talk-server:8080', changeOrigin: true, rewrite: p => p.replace(/^\/talk/, '') },
      '/talk/ws':      { target: 'ws://talk-server:8080',  ws: true,           rewrite: p => p.replace(/^\/talk/, '') },
      '/talk/uploads': { target: 'http://talk-server:8080', changeOrigin: true, rewrite: p => p.replace(/^\/talk/, '') },
    },
  },

  build: {
    outDir:   'dist',
    // 앱 빌드 시 sourcemap 제외 (APK 용량 절감, 디버깅은 Android Studio 사용)
    sourcemap: !isCapacitor,
    chunkSizeWarningLimit: 1500,

    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react':  ['react', 'react-dom', 'react-router-dom'],
          'vendor-lucide': ['lucide-react'],
          'vendor-zustand': ['zustand'],
          'admin': [
            './src/pages/AdminPage.jsx',
            './src/pages/AdminLoginPage.jsx',
          ],
        },
      },
    },

    // 앱 빌드 시 console.log 제거 (배포 용량/성능 최적화)
    ...(isCapacitor && {
      minify: 'terser',
      terserOptions: {
        compress: {
          drop_console:  true,
          drop_debugger: true,
        },
      },
    }),
  },

  define: {
    // 컴포넌트에서 import.meta.env.VITE_IS_CAPACITOR 로 접근
    'import.meta.env.VITE_IS_CAPACITOR': JSON.stringify(isCapacitor ? 'true' : 'false'),
  },
})
