// 경로: client/src/pages/admin/AdminDevEnv.jsx
// 기능: 시스템 관리자 > 개발환경 (개요 / Docker 서비스 / 배포·재기동 / 테이블 구조 / 기술 참조)
// 색상은 index.css 의 --ad-* 변수 (메일 시스템관리자와 동일한 밝은 테마)
// 주의: 화면에서 컨테이너를 직접 재기동하지 않는다(도커 소켓 미노출) — 절차/명령만 안내.

import { useEffect, useMemo, useState } from 'react'
import { adminAPI } from '../../api/adminApi'

const card = {
  background: 'var(--ad-card)', border: '1px solid rgba(15,23,42,0.08)',
  borderRadius: 12, padding: '16px 18px',
}
const h2 = { fontSize: 14, fontWeight: 700, color: 'var(--ad-text)', margin: '0 0 10px' }
const th = { textAlign: 'left', fontSize: 11, color: 'var(--ad-sub)', fontWeight: 600, padding: '8px 10px', borderBottom: '1px solid rgba(15,23,42,0.1)' }
const td = { fontSize: 12.5, color: 'var(--ad-text2)', padding: '8px 10px', borderBottom: '1px solid rgba(15,23,42,0.06)', verticalAlign: 'top' }
const mono = { fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" }

function Code({ children }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try { await navigator.clipboard.writeText(children); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch {}
  }
  return (
    <div style={{ position: 'relative', margin: '6px 0 12px' }}>
      <pre style={{ ...mono, fontSize: 12, background: '#0b1b4d', color: '#dbe5ff', borderRadius: 8,
        padding: '10px 70px 10px 12px', margin: 0, overflowX: 'auto', whiteSpace: 'pre' }}>{children}</pre>
      <button onClick={copy} style={{ position: 'absolute', top: 6, right: 6, fontSize: 11, padding: '3px 8px',
        borderRadius: 6, border: '1px solid rgba(255,255,255,0.25)', background: 'transparent', color: '#dbe5ff', cursor: 'pointer' }}>
        {copied ? '복사됨' : '복사'}
      </button>
    </div>
  )
}

/* ── 개요 ── */
const COMPONENTS = [
  ['talk-client',       'React(Vite) 빌드 + Nginx', '웹 화면(/talk), API·WS 프록시', '53080 / 53443'],
  ['talk-server',       'Node.js 20 (Express, WebSocket)', '채팅·인증·관리자 API', '127.0.0.1:58082'],
  ['talk-db',           'PostgreSQL', '메인 DB', '55433'],
  ['talk-redis',        'Redis', '세션/캐시/실시간', '127.0.0.1:6379'],
  ['talk-livekit',      'LiveKit', '음성·영상 통화/강의 (host 네트워크)', '7880'],
  ['talk-livekit-egress','LiveKit Egress', '통화 녹화/녹취', '-'],
  ['talk-coturn',       'coturn', 'TURN/STUN (통화 연결)', '3478'],
  ['talk-erp-sync',     'Node.js', 'ERP 사용자 동기화', '127.0.0.1:59090'],
  ['talk-db-backup',    'cron/pg_dump', 'DB 정기 백업', '-'],
  ['talk-log-collector','수집기', '로그 수집', '-'],
  ['talk-pgadmin',      'pgAdmin4', 'DB 관리 콘솔', '56050'],
]
function Overview() {
  return (
    <div style={card}>
      <h3 style={h2}>시스템 구성 (docker compose)</h3>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr><th style={th}>컨테이너</th><th style={th}>기술</th><th style={th}>역할</th><th style={th}>포트</th></tr></thead>
        <tbody>
          {COMPONENTS.map(r => (
            <tr key={r[0]}><td style={{ ...td, ...mono, fontWeight: 600 }}>{r[0]}</td><td style={td}>{r[1]}</td><td style={td}>{r[2]}</td><td style={{ ...td, ...mono }}>{r[3]}</td></tr>
          ))}
        </tbody>
      </table>
      <p style={{ fontSize: 12, color: 'var(--ad-sub)', margin: '10px 0 0' }}>
        접속 경로: 웹 <span style={mono}>/talk</span> · 고객사 관리자 <span style={mono}>/talk/admin</span> · 시스템 관리자 <span style={mono}>/talk/sysadmin</span>
      </p>
    </div>
  )
}

/* ── Docker 서비스 (연동 링크) ── */
function DockerServices() {
  const [list, setList] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    adminAPI.devServices().then(d => setList(d.services || [])).catch(e => setErr(e.message))
  }, [])
  return (
    <div>
      {err && <div style={{ ...card, color: '#dc2626', marginBottom: 12 }}>{err}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
        {(list || []).map(s => (
          <div key={s.id} style={card}>
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--ad-text)' }}>{s.name}</div>
            <div style={{ fontSize: 12, color: 'var(--ad-muted)', margin: '4px 0 10px', minHeight: 32 }}>{s.desc}</div>
            <div style={{ ...mono, fontSize: 11, color: 'var(--ad-sub)', wordBreak: 'break-all', marginBottom: 10 }}>{s.url}</div>
            <a href={s.url} target="_blank" rel="noopener noreferrer"
              style={{ display: 'inline-block', fontSize: 12, fontWeight: 600, padding: '6px 12px', borderRadius: 8,
                background: '#2563eb', color: '#fff', textDecoration: 'none' }}>새 탭으로 열기 ↗</a>
          </div>
        ))}
      </div>
      {list && !list.length && <div style={card}>등록된 서비스가 없습니다.</div>}
      <p style={{ fontSize: 12, color: 'var(--ad-sub)', marginTop: 12, lineHeight: 1.7 }}>
        · 링크는 접속한 호스트 주소 기준으로 만들어집니다. 방화벽에서 해당 포트가 열려 있어야 접속됩니다.<br />
        · 서비스를 더 추가하려면 서버 환경변수 <span style={mono}>DEV_SERVICE_LINKS</span>에{' '}
        <span style={mono}>{`[{"name":"이름","desc":"설명","url":"https://..."}]`}</span> 형식으로 등록합니다.<br />
        · 접속 계정/비밀번호는 화면에 표시하지 않습니다(<span style={mono}>docker/.env</span>에서 관리).
      </p>
    </div>
  )
}

/* ── 배포 · 재기동 ── */
function Deploy() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={card}>
        <h3 style={h2}>1. 소스 갱신</h3>
        <Code>{`cd /data1/talk-docker && git pull`}</Code>
        <h3 style={h2}>2. 빌드 및 재기동</h3>
        <p style={{ fontSize: 12, color: 'var(--ad-muted)', margin: '0 0 4px' }}>클라이언트(웹 화면)만 변경한 경우</p>
        <Code>{`cd /data1/talk-docker/docker
docker compose build --no-cache talk-client && docker compose up -d --force-recreate talk-client`}</Code>
        <p style={{ fontSize: 12, color: 'var(--ad-muted)', margin: '0 0 4px' }}>서버(API/WS)를 변경한 경우</p>
        <Code>{`cd /data1/talk-docker/docker
docker compose build --no-cache talk-server && docker compose up -d --force-recreate talk-server`}</Code>
        <p style={{ fontSize: 12, color: 'var(--ad-muted)', margin: '0 0 4px' }}>전체 재기동</p>
        <Code>{`cd /data1/talk-docker/docker
docker compose up -d --build`}</Code>
      </div>
      <div style={card}>
        <h3 style={h2}>3. 상태 확인</h3>
        <Code>{`docker compose ps
docker logs --tail 100 talk-server`}</Code>
        <h3 style={h2}>백업 / 디스크</h3>
        <Code>{`cd /data1 && tar -czvf talk-docker.$(date +%Y%m%d).tar.gz talk-docker
df -h /   # 루트 사용률 확인
docker builder prune -af && docker image prune -f   # 빌드 캐시/이미지 정리`}</Code>
        <p style={{ fontSize: 12, color: '#b45309', margin: 0 }}>
          주의: <span style={mono}>docker system prune --volumes</span>, <span style={mono}>docker compose down -v</span> 는 DB 볼륨이 삭제될 수 있으니 사용하지 마세요.
        </p>
      </div>

      <div style={card}>
        <h3 style={h2}>Docker 시작 / 중지 / 재시작</h3>
        <p style={{ fontSize: 12, color: 'var(--ad-muted)', margin: '0 0 4px' }}>작업 위치: <span style={mono}>/data1/talk-docker/docker</span> (docker-compose.yml 이 있는 폴더)</p>
        <Code>{`cd /data1/talk-docker/docker

# 전체 시작 / 중지 / 재시작
docker compose up -d                 # 시작 (없으면 생성)
docker compose stop                  # 중지 (컨테이너·볼륨 유지)
docker compose start                 # 중지된 컨테이너 다시 시작
docker compose restart               # 재시작
docker compose down                  # 중지 + 컨테이너 삭제 (볼륨 유지, -v 금지)

# 특정 서비스만
docker compose restart talk-server
docker compose stop talk-client && docker compose start talk-client
docker compose up -d --force-recreate talk-server   # 설정/이미지 변경 반영`}</Code>
        <h3 style={h2}>상태 · 로그 · 접속</h3>
        <Code>{`docker compose ps                    # 서비스 상태(healthy 확인)
docker ps -a                         # 전체 컨테이너
docker logs -f --tail 100 talk-server   # 실시간 로그 (Ctrl+C 로 종료)
docker logs --since 30m talk-db      # 최근 30분 로그
docker exec -it talk-db sh           # 컨테이너 안으로 접속
docker stats --no-stream             # CPU/메모리 사용량
docker compose config                # 병합된 설정 검증`}</Code>
        <h3 style={h2}>정리 · 디스크</h3>
        <Code>{`docker system df                     # Docker 디스크 사용량
docker builder prune -af             # 빌드 캐시 삭제 (안전)
docker image prune -f                # 이름 없는 이미지 삭제 (안전)
docker volume ls                     # 볼륨 목록 (DB 데이터 확인용, 삭제 금지)`}</Code>
      </div>

      <div style={card}>
        <h3 style={h2}>Linux (Rocky/RHEL 계열) 점검 명령</h3>
        <Code>{`# 디스크
df -h                                # 마운트별 사용률 (루트 / 와 /data1 확인)
du -xh / --max-depth=2 2>/dev/null | sort -h | tail -15   # 큰 폴더 찾기
du -sh /data1/talk-docker/*          # 프로젝트 폴더 용량

# CPU / 메모리 / 프로세스
free -h                              # 메모리
top                                  # 실시간 (q 종료)
ps aux --sort=-%mem | head           # 메모리 많이 쓰는 프로세스
uptime                               # 부하(load average)

# 네트워크 / 포트
ss -tlnp | grep -E '53443|56050|58082'   # 서비스 포트 LISTEN 확인
curl -sk https://localhost:53443/health  # 서비스 응답 확인
firewall-cmd --list-ports            # 방화벽에서 열린 포트
firewall-cmd --permanent --add-port=56050/tcp && firewall-cmd --reload   # 포트 열기

# 서비스(systemd) / 로그
systemctl status docker              # Docker 데몬 상태
systemctl restart docker             # Docker 데몬 재시작 (모든 컨테이너 영향, 신중히)
journalctl -u docker --since "1 hour ago"   # Docker 데몬 로그
journalctl --disk-usage              # 시스템 로그 용량
journalctl --vacuum-size=500M        # 로그 500MB 로 정리

# 압축 / 백업
tar -czvf talk-docker.$(date +%Y%m%d).tar.gz talk-docker   # 폴더 압축
tar -tzf talk-docker.날짜.tar.gz | head                     # 압축 내용 확인`}</Code>
        <p style={{ fontSize: 12, color: '#b45309', margin: 0 }}>
          주의: <span style={mono}>systemctl restart docker</span> 와 <span style={mono}>rm -rf</span> 계열은 서비스 전체에 영향을 줍니다. 점검 시간에만 실행하세요.
        </p>
      </div>
    </div>
  )
}

/* ── 테이블 구조 ── */
function Tables() {
  const [tables, setTables] = useState(null)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState({})
  useEffect(() => {
    adminAPI.devTables().then(d => setTables(d.tables || [])).catch(e => setErr(e.message))
  }, [])
  const filtered = useMemo(() => {
    const lq = q.trim().toLowerCase()
    if (!lq) return tables || []
    return (tables || []).filter(t => t.name.toLowerCase().includes(lq) || t.columns.some(c => c.name.toLowerCase().includes(lq)))
  }, [tables, q])
  if (err) return <div style={{ ...card, color: '#dc2626' }}>{err}</div>
  if (!tables) return <div style={card}>불러오는 중…</div>
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="테이블/컬럼 검색"
          style={{ flex: 1, maxWidth: 320, fontSize: 13, padding: '8px 12px', borderRadius: 8,
            border: '1px solid rgba(15,23,42,0.15)', background: 'var(--ad-card)', color: 'var(--ad-text)', outline: 'none' }} />
        <span style={{ fontSize: 12, color: 'var(--ad-sub)' }}>{filtered.length} / {tables.length} 테이블</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {filtered.map(t => {
          const isOpen = open[t.name] || (q.trim() && true)
          return (
            <div key={t.name} style={{ ...card, padding: 0, overflow: 'hidden' }}>
              <button onClick={() => setOpen(s => ({ ...s, [t.name]: !s[t.name] }))}
                style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px',
                  background: 'transparent', border: 'none', cursor: 'pointer', textAlign: 'left' }}>
                <span style={{ ...mono, fontSize: 13, fontWeight: 700, color: 'var(--ad-text)' }}>{t.name}</span>
                <span style={{ fontSize: 11, color: 'var(--ad-sub)' }}>컬럼 {t.columns.length} · 약 {t.rows.toLocaleString()}행</span>
                <span style={{ marginLeft: 'auto', color: 'var(--ad-sub)', fontSize: 12 }}>{isOpen ? '▲' : '▼'}</span>
              </button>
              {isOpen && (
                <table style={{ width: '100%', borderCollapse: 'collapse', borderTop: '1px solid rgba(15,23,42,0.08)' }}>
                  <thead><tr><th style={th}>컬럼</th><th style={th}>타입</th><th style={th}>NULL</th><th style={th}>기본값</th></tr></thead>
                  <tbody>
                    {t.columns.map(c => (
                      <tr key={c.name}>
                        <td style={{ ...td, ...mono }}>{c.name}</td>
                        <td style={td}>{c.type}</td>
                        <td style={td}>{c.nullable ? 'Y' : 'N'}</td>
                        <td style={{ ...td, ...mono, color: 'var(--ad-sub)' }}>{c.default || ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/* ── 기술 참조 ── */
const REFS = [
  ['웹 클라이언트', 'React + Vite + Tailwind, 빌드 산출물을 Nginx 가 /talk 로 서빙', 'client/'],
  ['서버', 'Node.js 20 (Express + ws), 단일 파일 중심', 'server/server.js'],
  ['DB 초기 스키마', 'PostgreSQL init SQL (01~ 순번)', 'docker/postgres/'],
  ['Compose', '전체 컨테이너 정의/환경변수', 'docker/docker-compose.yml, docker/.env'],
  ['Nginx 설정', 'API/WS/업로드 프록시, SPA 폴백', 'docker/nginx/conf.d/talk.conf'],
  ['업로드 파일', '첨부/이미지 저장소(볼륨)', 'server/uploads/'],
  ['ERP 동기화', '사용자·조직 동기화 워커', 'erp-sync/'],
  ['모바일 앱', 'Flutter (iOS/Android) — 별도 저장소', 'talk_mobile/assettalk-ios'],
  ['화면 경로', '웹 /talk · 고객사 관리자 /talk/admin · 시스템 관리자 /talk/sysadmin', 'client/src/App.jsx'],
]
function Reference() {
  return (
    <div style={card}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr><th style={th}>항목</th><th style={th}>내용</th><th style={th}>위치</th></tr></thead>
        <tbody>
          {REFS.map(r => (
            <tr key={r[0]}><td style={{ ...td, fontWeight: 600 }}>{r[0]}</td><td style={td}>{r[1]}</td><td style={{ ...td, ...mono }}>{r[2]}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function AdminDevEnv({ section }) {
  return (
    <div style={{ maxWidth: 1100 }}>
      {section === 'dev-overview' && <Overview />}
      {section === 'dev-docker'   && <DockerServices />}
      {section === 'dev-deploy'   && <Deploy />}
      {section === 'dev-tables'   && <Tables />}
      {section === 'dev-ref'      && <Reference />}
    </div>
  )
}
