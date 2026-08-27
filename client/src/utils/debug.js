// ─────────────────────────────────────────────────────────────
// assetTalk 클라이언트 디버그 로거
// 활성화: localStorage.setItem('debug','at:*') → 새로고침
// 모듈별: localStorage.setItem('debug','at:ws,at:room')
// 비활성: localStorage.removeItem('debug') → 새로고침
// ─────────────────────────────────────────────────────────────
const IS_DEV = typeof import.meta !== 'undefined' && import.meta.env?.DEV
const LS_KEY = typeof localStorage !== 'undefined' ? (localStorage.getItem('debug')||'') : ''
const ALL_ON = IS_DEV || LS_KEY.includes('at:*')

const COLORS = {
  ws:'#6366f1', room:'#0ea5e9', call:'#f59e0b', rec:'#ef4444',
  auth:'#10b981', store:'#8b5cf6', api:'#64748b',
  notif:'#ec4899', nav:'#84cc16', cfw:'#f97316', video:'#06b6d4',
}

function createLogger(module) {
  const color   = COLORS[module] || '#94a3b8'
  const tag     = `[AT:${module.toUpperCase()}]`
  const style   = `color:${color};font-weight:700;font-size:11px`
  const enabled = ALL_ON || LS_KEY.includes(`at:${module}`)
  const ts = () => new Date().toTimeString().slice(0,8)
  return {
    log:  (...a) => enabled && console.log(`%c${tag}`,style,ts(),...a),
    warn: (...a) => enabled && console.warn(`%c${tag}`,style,ts(),...a),
    err:  (...a) =>            console.error(`%c${tag}`,style,ts(),...a),
    table:(...a) => enabled && console.table(...a),
    grp:(label,fn)=>{ if(!enabled){fn();return}; console.groupCollapsed(`${tag} ${label}`); try{fn()}finally{console.groupEnd()} },
  }
}

export const wsLog    = createLogger('ws')
export const roomLog  = createLogger('room')
export const callLog  = createLogger('call')
export const recLog   = createLogger('rec')
export const authLog  = createLogger('auth')
export const storeLog = createLogger('store')
export const apiLog   = createLogger('api')
export const notifLog = createLogger('notif')
export const navLog   = createLogger('nav')
export const cfwLog   = createLogger('cfw')
export const videoLog = createLogger('video')
export default createLogger
