// 경로: client/src/components/ui/ErrorBoundary.jsx
// 기능: React 렌더링 에러 캐치 → 흰 화면 방지
//       - 에러 발생 시 재시도 버튼 + 로그아웃 버튼 표시
//       - 개발 환경에서는 에러 상세 표시
import { Component } from 'react'

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error }
  }

  componentDidCatch(error, info) {
    console.error('[ErrorBoundary]', error, info.componentStack)
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null })
    window.location.reload()
  }

  handleLogout = () => {
    try {
      localStorage.removeItem('at_token')
      localStorage.removeItem('at_user')
    } catch {}
    window.location.href = '/login'
  }

  render() {
    if (!this.state.hasError) return this.props.children

    const isDev = import.meta.env.DEV

    return (
      <div style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center',
        justifyContent: 'center', height: '100dvh',
        background: '#f0f4fa', gap: 16, padding: 24,
        fontFamily: 'system-ui, sans-serif',
      }}>
        <div style={{
          width: 48, height: 48, borderRadius: '50%',
          background: '#feeaea', display: 'flex', alignItems: 'center',
          justifyContent: 'center', fontSize: 22,
        }}>⚠️</div>
        <div style={{ textAlign: 'center', maxWidth: 400 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: '#1a2a3a', marginBottom: 6 }}>
            화면을 불러오지 못했습니다
          </div>
          <div style={{ fontSize: 13, color: '#5a7a9a', lineHeight: 1.6 }}>
            일시적인 오류가 발생했습니다.<br />
            새로고침으로 대부분 해결됩니다.
          </div>
        </div>
        {isDev && this.state.error && (
          <pre style={{
            background: '#1a1a2e', color: '#ff6b6b', padding: '12px 16px',
            borderRadius: 8, fontSize: 11, maxWidth: 560, maxHeight: 160,
            overflow: 'auto', width: '100%', lineHeight: 1.5,
          }}>
            {this.state.error?.toString()}
          </pre>
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={this.handleRetry} style={{
            padding: '9px 20px', borderRadius: 8, border: 'none', cursor: 'pointer',
            background: '#2455a4', color: '#fff', fontSize: 13, fontWeight: 600,
          }}>새로고침</button>
          <button onClick={this.handleLogout} style={{
            padding: '9px 20px', borderRadius: 8, cursor: 'pointer', fontSize: 13,
            background: '#f0f4fa', color: '#5a7a9a',
            border: '1px solid #d0daea', fontWeight: 500,
          }}>로그아웃</button>
        </div>
      </div>
    )
  }
}
