// 경로: client/src/pages/admin/AdminAlimtalk.jsx
import { useState, useEffect, useCallback, useRef } from 'react'
import { Save, RefreshCw, Edit2, CheckCircle, PauseCircle,
         FileText, Send, Users, ChevronDown, X, Search, Check } from 'lucide-react'
import { adminAPI } from '../../api/adminApi'
import { appConfirm } from '../../components/ui/AppDialog'   // 브라우저 기본 confirm 대신 앱 팝업

// ── 상수 ──────────────────────────────────────────────────────
const STATUS_META = {
  draft:      { label:'초안',   color:'#64748b', bg:'rgba(100,116,139,0.12)' },
  reviewing:  { label:'심사중', color:'#b45309', bg:'rgba(245,158,11,0.12)'  },
  active:     { label:'사용중', color:'#16a34a', bg:'rgba(34,197,94,0.12)'   },
  paused:     { label:'중지',   color:'#ef4444', bg:'rgba(239,68,68,0.12)'   },
}
const EVENT_LABELS = {
  signup_approved: '가입 승인',
  group_invite:    '그룹 초대',
  new_message:     '새 메시지',
  system:          '시스템 공지',
}

function s(v) { return { style: v } }

// ── 공통 컴포넌트 ──────────────────────────────────────────────
function StatusBadge({ status }) {
  const m = STATUS_META[status] || STATUS_META.draft
  return (
    <span style={{ fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:5, background:m.bg, color:m.color }}>
      {m.label}
    </span>
  )
}

function fmtDate(d) {
  if (!d) return ''
  const dt = new Date(d)
  const pad = v => String(v).padStart(2,'0')
  return `${pad(dt.getMonth()+1)}.${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`
}

// ── 템플릿 수정 모달 ──────────────────────────────────────────
function TemplateModal({ tpl, onClose, onSave }) {
  const [form, setForm] = useState({ ...tpl })
  const [saving, setSaving] = useState(false)

  async function submit() {
    setSaving(true)
    try { await onSave(tpl.id, form); onClose() }
    catch (e) { alert('저장 실패: ' + e.message) }
    finally { setSaving(false) }
  }

  return (
    <div style={{ position:'fixed', inset:0, zIndex:9999, background:'rgba(0,0,0,0.7)',
      display:'flex', alignItems:'center', justifyContent:'center' }}
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={{ width:520, background:'var(--ad-card)', borderRadius:12, border:'1px solid rgba(15,23,42,0.10)', overflow:'hidden' }}>
        <div style={{ padding:'14px 18px', borderBottom:'1px solid rgba(15,23,42,0.06)',
          display:'flex', alignItems:'center', justifyContent:'space-between' }}>
          <span style={{ fontSize:14, fontWeight:700, color:'var(--ad-text)' }}>템플릿 수정</span>
          <button onClick={onClose} style={{ background:'none', border:'none', color:'var(--ad-sub)', cursor:'pointer', fontSize:18 }}>✕</button>
        </div>
        <div style={{ padding:'16px 18px', display:'flex', flexDirection:'column', gap:12 }}>
          <div>
            <label style={{ fontSize:11, color:'var(--ad-muted)', display:'block', marginBottom:4 }}>템플릿명</label>
            <input value={form.name} onChange={e => setForm(p=>({...p,name:e.target.value}))}
              style={{ width:'100%', padding:'8px 10px', borderRadius:7, border:'1px solid rgba(15,23,42,0.12)',
                background:'rgba(15,23,42,0.05)', color:'var(--ad-text)', fontSize:13, fontFamily:'inherit', outline:'none', boxSizing:'border-box' }}/>
          </div>
          <div>
            <label style={{ fontSize:11, color:'var(--ad-muted)', display:'block', marginBottom:4 }}>
              메시지 본문 <span style={{ color:'var(--ad-sub)' }}>{'(#{변수명} 형식)'}</span>
            </label>
            <textarea value={form.content} onChange={e => setForm(p=>({...p,content:e.target.value}))}
              rows={8}
              style={{ width:'100%', padding:'8px 10px', borderRadius:7, border:'1px solid rgba(15,23,42,0.12)',
                background:'rgba(15,23,42,0.05)', color:'var(--ad-text)', fontSize:12, fontFamily:'inherit',
                outline:'none', resize:'vertical', lineHeight:1.7, boxSizing:'border-box' }}/>
          </div>
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10 }}>
            <div>
              <label style={{ fontSize:11, color:'var(--ad-muted)', display:'block', marginBottom:4 }}>
                이벤트 타입 <span style={{ color:'var(--ad-sub)', fontSize:10 }}>(읽기 전용)</span>
              </label>
              <input value={form.event_type || ''} readOnly
                style={{ width:'100%', padding:'8px 10px', borderRadius:7, border:'1px solid rgba(15,23,42,0.08)',
                  background:'rgba(15,23,42,0.03)', color:'var(--ad-sub)', fontSize:13, fontFamily:'inherit', outline:'none', boxSizing:'border-box', cursor:'not-allowed' }}/>
            </div>
            <div>
              <label style={{ fontSize:11, color:'var(--ad-muted)', display:'block', marginBottom:4 }}>상태</label>
              <select value={form.status} onChange={e => setForm(p=>({...p,status:e.target.value}))}
                style={{ width:'100%', padding:'8px 10px', borderRadius:7, border:'1px solid rgba(15,23,42,0.12)',
                  background:'var(--ad-card)', color:'var(--ad-text)', fontSize:13, fontFamily:'inherit', outline:'none', boxSizing:'border-box' }}>
                <option value="draft">초안</option>
                <option value="reviewing">심사중</option>
                <option value="active">사용중</option>
                <option value="paused">중지</option>
              </select>
            </div>
          </div>
        </div>
        <div style={{ padding:'12px 18px', borderTop:'1px solid rgba(15,23,42,0.06)',
          display:'flex', justifyContent:'flex-end', gap:8 }}>
          <button onClick={onClose}
            style={{ padding:'7px 16px', borderRadius:7, border:'1px solid rgba(15,23,42,0.10)',
              background:'none', color:'var(--ad-muted)', fontSize:12, cursor:'pointer', fontFamily:'inherit' }}>
            취소
          </button>
          <button onClick={submit} disabled={saving}
            style={{ padding:'7px 18px', borderRadius:7, border:'none',
              background:'#f59e0b', color:'#000', fontSize:12, fontWeight:700, cursor:'pointer', fontFamily:'inherit' }}>
            {saving ? '저장 중...' : '저장'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── 수동 발송 모달 ─────────────────────────────────────────────
function SendModal({ templates, onClose, onSent }) {
  const [step,       setStep]       = useState(1)   // 1:템플릿 2:대상 3:변수 4:확인
  const [selTpl,     setSelTpl]     = useState(null)
  const [targetMode, setTargetMode] = useState('all')  // all | select
  const [users,      setUsers]      = useState([])
  const [userQ,      setUserQ]      = useState('')
  const [selUsers,   setSelUsers]   = useState([])
  const [loadingU,   setLoadingU]   = useState(false)
  const [vars,       setVars]       = useState({})
  const [sending,    setSending]    = useState(false)
  const [result,     setResult]     = useState(null)

  const activeTpls = templates.filter(t => t.status === 'active')

  // 사용자 검색
  const searchUsers = useCallback(async (q) => {
    setLoadingU(true)
    try {
      const data = await adminAPI.users({ q, page: 1 })
      setUsers(data.users || [])
    } catch { setUsers([]) }
    finally { setLoadingU(false) }
  }, [])

  useEffect(() => {
    if (step === 2 && targetMode === 'select') searchUsers(userQ)
  }, [step, targetMode])

  const toggleUser = (id) => {
    setSelUsers(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  // 변수 목록 파싱 (템플릿 content에서 #{...} 추출)
  const varNames = selTpl
    ? [...new Set([...(selTpl.content.match(/#\{(\w+)\}/g) || [])]
        .map(v => v.slice(2, -1))
        .filter(v => !['sent_by','sent_at','action_url','action_label','link_label','link_url'].includes(v))
      )]
    : []

  const [sendMode,    setSendMode]    = useState('now')   // 'now' | 'schedule'
  // 기본 예약 시각 = 현재 시각 + 1시간 (1분 단위 절삭)
  // datetime-local은 로컬 시간 기준 → UTC 변환 없이 로컬 offset 적용
  const toLocalDatetimeStr = (date) => {
    const d = new Date(date)
    d.setSeconds(0, 0)
    const offset = d.getTimezoneOffset() * 60000
    return new Date(d.getTime() - offset).toISOString().slice(0, 16)
  }
  const defaultScheduleAt = () => toLocalDatetimeStr(Date.now() + 60 * 60 * 1000)
  const [scheduleAt,  setScheduleAt]  = useState(defaultScheduleAt)  // datetime-local value

  async function doSend() {
    if (!selTpl) return
    setSending(true)
    try {
      const targets  = targetMode === 'all' ? 'all' : selUsers
      const payload  = { ...vars }

      let result
      if (sendMode === 'schedule') {
        if (!scheduleAt) { alert('예약 시각을 입력해 주세요.'); setSending(false); return }
        result = await adminAPI.alimtalkSchedule(selTpl.id, targets, payload, scheduleAt)
        result = { ...result, message: `예약 발송이 등록되었습니다. (${new Date(scheduleAt).toLocaleString('ko-KR')})` }
      } else {
        result = await adminAPI.alimtalkSend(selTpl.id, targets, payload)
      }
      setResult(result)
      setStep(5)
      onSent?.()
    } catch (e) {
      alert('발송 실패: ' + e.message)
    } finally {
      setSending(false)
    }
  }

  const card = { background:'var(--ad-card)', border:'1px solid rgba(15,23,42,0.10)', borderRadius:10, padding:'14px 16px' }
  const btn = (active, color='#2563eb') => ({
    padding:'8px 18px', borderRadius:8, border:'none', cursor:'pointer',
    fontFamily:'inherit', fontSize:12, fontWeight:600,
    background: active ? color : 'rgba(15,23,42,0.05)',
    color: active ? '#fff' : 'var(--ad-muted)',
  })
  const input = {
    width:'100%', padding:'8px 10px', borderRadius:7, border:'1px solid rgba(15,23,42,0.12)',
    background:'rgba(15,23,42,0.05)', color:'var(--ad-text)', fontSize:12,
    fontFamily:'inherit', outline:'none', boxSizing:'border-box',
  }

  const STEPS = ['템플릿', '수신 대상', '내용 설정', '최종 확인']

  return (
    <div style={{ position:'fixed', inset:0, zIndex:9999, background:'rgba(0,0,0,0.75)',
      display:'flex', alignItems:'center', justifyContent:'center', padding:'20px' }}
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={{ width:600, maxHeight:'90vh', background:'var(--ad-card)', borderRadius:14,
        border:'1px solid rgba(15,23,42,0.12)', overflow:'hidden', display:'flex', flexDirection:'column' }}>

        {/* 헤더 */}
        <div style={{ padding:'14px 18px', borderBottom:'1px solid rgba(15,23,42,0.10)',
          display:'flex', alignItems:'center', justifyContent:'space-between' }}>
          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
            <Send size={14} style={{ color:'#b45309' }}/>
            <span style={{ fontSize:14, fontWeight:700, color:'var(--ad-text)' }}>알림톡 수동 발송</span>
          </div>
          <button onClick={onClose} style={{ background:'none', border:'none', color:'var(--ad-sub)', cursor:'pointer' }}>
            <X size={16}/>
          </button>
        </div>

        {/* 스텝 인디케이터 */}
        {step <= 4 && (
          <div style={{ display:'flex', padding:'12px 18px 0', gap:0, borderBottom:'1px solid rgba(15,23,42,0.06)' }}>
            {STEPS.map((s, i) => (
              <div key={i} style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center', gap:5, paddingBottom:10 }}>
                <div style={{
                  width:22, height:22, borderRadius:'50%', display:'flex', alignItems:'center', justifyContent:'center',
                  fontSize:10, fontWeight:700,
                  background: step > i+1 ? '#22c55e' : step === i+1 ? '#2563eb' : 'rgba(15,23,42,0.10)',
                  color: step >= i+1 ? '#fff' : 'var(--ad-sub)',
                }}>
                  {step > i+1 ? <Check size={10}/> : i+1}
                </div>
                <span style={{ fontSize:10, color: step === i+1 ? 'var(--ad-text)' : 'var(--ad-sub)', fontWeight: step===i+1?600:400 }}>{s}</span>
              </div>
            ))}
          </div>
        )}

        {/* 본문 */}
        <div style={{ flex:1, overflowY:'auto', padding:'16px 18px' }}>

          {/* STEP 1: 템플릿 선택 */}
          {step === 1 && (
            <div>
              <div style={{ fontSize:12, color:'var(--ad-muted)', marginBottom:12 }}>
                발송할 템플릿을 선택하세요. <span style={{ color:'var(--ad-sub)' }}>(사용중 상태만 발송 가능)</span>
              </div>
              {activeTpls.length === 0 ? (
                <div style={{ textAlign:'center', padding:'30px 0', color:'var(--ad-sub)', fontSize:12 }}>
                  활성화된 템플릿이 없습니다. 템플릿 상태를 '사용중'으로 변경하세요.
                </div>
              ) : (
                <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                  {activeTpls.map(tpl => (
                    <div key={tpl.id}
                      onClick={() => setSelTpl(tpl)}
                      style={{
                        ...card,
                        cursor:'pointer',
                        border: selTpl?.id === tpl.id
                          ? '1px solid rgba(37,99,235,0.6)' : '1px solid rgba(15,23,42,0.10)',
                        background: selTpl?.id === tpl.id ? 'rgba(37,99,235,0.08)' : 'var(--ad-card)',
                      }}>
                      <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:5 }}>
                        {selTpl?.id === tpl.id && (
                          <div style={{ width:16, height:16, borderRadius:'50%', background:'#2563eb',
                            display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>
                            <Check size={9} style={{ color:'#fff' }}/>
                          </div>
                        )}
                        <StatusBadge status={tpl.status}/>
                        <span style={{ fontSize:12, fontWeight:600, color:'var(--ad-text2)' }}>{tpl.name}</span>
                        <span style={{ fontSize:10, color:'var(--ad-sub)', marginLeft:'auto' }}>
                          {EVENT_LABELS[tpl.event_type] || tpl.event_type}
                        </span>
                      </div>
                      <div style={{ fontSize:11, color:'var(--ad-sub)', overflow:'hidden',
                        textOverflow:'ellipsis', whiteSpace:'nowrap', paddingLeft: selTpl?.id === tpl.id ? 24 : 0 }}>
                        {tpl.content.replace(/\n/g,' ').slice(0,80)}...
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* STEP 2: 수신 대상 */}
          {step === 2 && (
            <div>
              <div style={{ fontSize:12, color:'var(--ad-muted)', marginBottom:12 }}>수신 대상을 선택하세요.</div>
              <div style={{ display:'flex', gap:8, marginBottom:14 }}>
                {[
                  { key:'all',    label:'전체 회원', icon:<Users size={12}/> },
                  { key:'select', label:'개별 선택',  icon:<Search size={12}/> },
                ].map(m => (
                  <button key={m.key} onClick={() => setTargetMode(m.key)}
                    style={{
                      flex:1, padding:'10px 0', borderRadius:9, cursor:'pointer', fontFamily:'inherit',
                      display:'flex', alignItems:'center', justifyContent:'center', gap:6, fontSize:12, fontWeight:600,
                      border: targetMode===m.key ? '1px solid rgba(37,99,235,0.5)' : '1px solid rgba(15,23,42,0.10)',
                      background: targetMode===m.key ? 'rgba(37,99,235,0.12)' : 'rgba(15,23,42,0.04)',
                      color: targetMode===m.key ? '#3b82f6' : 'var(--ad-muted)',
                    }}>
                    {m.icon}{m.label}
                  </button>
                ))}
              </div>

              {targetMode === 'all' && (
                <div style={{ padding:'12px 14px', background:'rgba(245,158,11,0.08)',
                  border:'1px solid rgba(245,158,11,0.2)', borderRadius:8, fontSize:12, color:'#d97706' }}>
                  ⚠ 현재 활성화된 전체 회원에게 발송됩니다. 신중하게 진행하세요.
                </div>
              )}

              {targetMode === 'select' && (
                <div>
                  <div style={{ display:'flex', gap:8, marginBottom:10 }}>
                    <div style={{ flex:1, position:'relative' }}>
                      <Search size={13} style={{ position:'absolute', left:9, top:'50%', transform:'translateY(-50%)', color:'var(--ad-sub)' }}/>
                      <input
                        value={userQ} placeholder="이름 또는 이메일 검색..."
                        onChange={e => { setUserQ(e.target.value); searchUsers(e.target.value) }}
                        style={{ ...input, paddingLeft:30 }}
                      />
                    </div>
                    <button onClick={() => searchUsers(userQ)}
                      style={{ ...btn(true), padding:'8px 14px' }}>검색</button>
                  </div>
                  {selUsers.length > 0 && (
                    <div style={{ marginBottom:8, fontSize:11, color:'#3b82f6' }}>
                      {selUsers.length}명 선택됨
                      <button onClick={() => setSelUsers([])}
                        style={{ marginLeft:8, fontSize:10, color:'#ef4444', background:'none', border:'none', cursor:'pointer', fontFamily:'inherit' }}>
                        전체 해제
                      </button>
                    </div>
                  )}
                  <div style={{ maxHeight:260, overflowY:'auto', border:'1px solid rgba(15,23,42,0.10)', borderRadius:8 }}>
                    {loadingU ? (
                      <div style={{ textAlign:'center', padding:'20px 0', color:'var(--ad-sub)', fontSize:12 }}>검색 중...</div>
                    ) : users.length === 0 ? (
                      <div style={{ textAlign:'center', padding:'20px 0', color:'var(--ad-sub)', fontSize:12 }}>검색 결과 없음</div>
                    ) : users.map(u => (
                      <div key={u.id} onClick={() => toggleUser(u.id)}
                        style={{
                          display:'flex', alignItems:'center', gap:10, padding:'9px 12px',
                          borderBottom:'1px solid rgba(15,23,42,0.05)', cursor:'pointer',
                          background: selUsers.includes(u.id) ? 'rgba(37,99,235,0.1)' : 'transparent',
                        }}>
                        <div style={{
                          width:16, height:16, borderRadius:4, flexShrink:0, border:'1px solid rgba(255,255,255,0.2)',
                          background: selUsers.includes(u.id) ? '#2563eb' : 'transparent',
                          display:'flex', alignItems:'center', justifyContent:'center',
                        }}>
                          {selUsers.includes(u.id) && <Check size={9} style={{ color:'#fff' }}/>}
                        </div>
                        <div style={{ flex:1, minWidth:0 }}>
                          <div style={{ fontSize:12, fontWeight:600, color:'var(--ad-text2)' }}>{u.username}</div>
                          <div style={{ fontSize:10.5, color:'var(--ad-sub)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                            {u.email} · {u.tenant_name}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 3: 변수 설정 */}
          {step === 3 && (
            <div>
              <div style={{ fontSize:12, color:'var(--ad-muted)', marginBottom:12 }}>
                템플릿 변수를 입력하세요. 비워두면 기본값이 사용됩니다.
              </div>
              {/* 미리보기 */}
              <div style={{ ...card, marginBottom:14 }}>
                <div style={{ fontSize:10, color:'var(--ad-sub)', marginBottom:8 }}>발송 미리보기</div>
                <div style={{ borderRadius:10, overflow:'hidden', border:'1px solid rgba(15,23,42,0.10)' }}>
                  <div style={{ background:'#2563eb', padding:'7px 10px', display:'flex', alignItems:'center', gap:6 }}>
                    <div style={{ width:16, height:16, borderRadius:4, background:'rgba(255,255,255,0.2)',
                      display:'flex', alignItems:'center', justifyContent:'center', fontSize:8, fontWeight:700, color:'#fff' }}>aT</div>
                    <span style={{ fontSize:11, fontWeight:700, color:'#fff' }}>assetTalk</span>
                  </div>
                  <div style={{ padding:'10px 12px', background:'rgba(15,23,42,0.04)' }}>
                    <div style={{ fontSize:11.5, color:'#64748b', lineHeight:1.7, whiteSpace:'pre-line' }}>
                      {(selTpl?.content || '').replace(/#\{(\w+)\}/g, (_, k) => vars[k] || `[${k}]`)}
                    </div>
                    {(vars.link_label || vars.link_url) && (
                      <div style={{ marginTop:8, padding:'6px 10px', borderRadius:6,
                        background:'#2563eb', color:'#fff', fontSize:11, fontWeight:700, textAlign:'center' }}>
                        {vars.link_label || '링크 버튼'}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* 필수 변수 입력 */}
              <div style={{ display:'flex', flexDirection:'column', gap:10 }}>

                {varNames.map(vn => (
                  <div key={vn}>
                    <label style={{ fontSize:11, color:'var(--ad-muted)', display:'block', marginBottom:4 }}>
                      {'{'}{vn}{'}'}
                    </label>
                    {vn === 'content' ? (
                      <textarea
                        value={vars[vn] || ''} placeholder={`${vn} 값 입력 (Enter로 줄바꿈)`}
                        rows={5}
                        onChange={e => setVars(v => ({ ...v, [vn]: e.target.value }))}
                        style={{ ...input, resize:'vertical', lineHeight:1.7, minHeight:80 }}/>
                    ) : (
                      <input value={vars[vn] || ''} placeholder={`${vn} 값 입력`}
                        onChange={e => setVars(v => ({ ...v, [vn]: e.target.value }))}
                        style={input}/>
                    )}
                  </div>
                ))}

              </div>
            </div>
          )}

          {/* STEP 4: 발송 방식 선택 + 최종 확인 */}
          {step === 4 && (
            <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
              <div style={{ fontSize:12, color:'var(--ad-muted)' }}>발송 방식을 선택하고 최종 확인하세요.</div>

              {/* 발송 방식 선택 */}
              <div>
                <div style={{ fontSize:11, color:'var(--ad-muted)', marginBottom:6 }}>발송 방식</div>
                <div style={{ display:'flex', gap:8 }}>
                  {[
                    { key:'now',      label:'즉시 발송', icon:'⚡' },
                    { key:'schedule', label:'예약 발송', icon:'🗓' },
                  ].map(m => (
                    <button key={m.key} onClick={() => {
                      setSendMode(m.key)
                      if (m.key === 'schedule' && !scheduleAt) setScheduleAt(defaultScheduleAt())
                    }}
                      style={{
                        flex:1, padding:'9px 0', borderRadius:8, cursor:'pointer',
                        fontFamily:'inherit', fontSize:12, fontWeight:600,
                        border: sendMode===m.key ? '1px solid rgba(37,99,235,0.5)' : '1px solid rgba(15,23,42,0.10)',
                        background: sendMode===m.key ? 'rgba(37,99,235,0.12)' : 'rgba(15,23,42,0.04)',
                        color: sendMode===m.key ? '#3b82f6' : 'var(--ad-muted)',
                      }}>
                      {m.icon} {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 예약 시각 입력 */}
              {sendMode === 'schedule' && (
                <div>
                  <div style={{ fontSize:11, color:'var(--ad-muted)', marginBottom:6 }}>예약 발송 시각</div>
                  <input
                    type="datetime-local"
                    value={scheduleAt}
                    min={toLocalDatetimeStr(Date.now() + 60000)}
                    onChange={e => setScheduleAt(e.target.value)}
                    style={{
                      width:'100%', padding:'8px 10px', borderRadius:7,
                      border:'1px solid rgba(15,23,42,0.12)',
                      background:'rgba(15,23,42,0.05)', color:'var(--ad-text)',
                      fontSize:12, fontFamily:'inherit', outline:'none', boxSizing:'border-box',
                      colorScheme:'dark',
                    }}
                  />
                  <div style={{ fontSize:10.5, color:'var(--ad-sub)', marginTop:4 }}>
                    설정한 시각에 자동으로 발송됩니다. 발송 전까지 취소 가능합니다.
                  </div>
                </div>
              )}

              {/* 발송 요약 */}
              <div style={{ background:'rgba(15,23,42,0.03)', border:'1px solid rgba(15,23,42,0.08)', borderRadius:8, padding:'10px 12px' }}>
                {[
                  { label:'템플릿',    value: selTpl?.name },
                  { label:'이벤트',    value: EVENT_LABELS[selTpl?.event_type] || selTpl?.event_type },
                  { label:'수신 대상', value: targetMode === 'all' ? '전체 회원' : `${selUsers.length}명 선택` },
    
                  ...(sendMode === 'schedule' && scheduleAt ? [{ label:'발송 예정', value: new Date(scheduleAt).toLocaleString('ko-KR') }] : []),
                ].map(r => (
                  <div key={r.label} style={{ display:'flex', gap:12, fontSize:12, padding:'4px 0', borderBottom:'1px solid rgba(15,23,42,0.05)' }}>
                    <span style={{ color:'var(--ad-sub)', width:70, flexShrink:0 }}>{r.label}</span>
                    <span style={{ color:'var(--ad-text2)', fontWeight:600 }}>{r.value}</span>
                  </div>
                ))}
              </div>

              <div style={{ padding:'10px 12px', borderRadius:8, fontSize:11.5,
                background: sendMode==='schedule' ? 'rgba(37,99,235,0.08)' : 'rgba(239,68,68,0.08)',
                border: sendMode==='schedule' ? '1px solid rgba(37,99,235,0.2)' : '1px solid rgba(239,68,68,0.2)',
                color: sendMode==='schedule' ? '#3b82f6' : '#fca5a5' }}>
                {sendMode === 'schedule'
                  ? '예약 발송은 발송 전까지 예약 목록에서 취소할 수 있습니다.'
                  : '즉시 발송 후 취소할 수 없습니다. 신중하게 확인하세요.'
                }
              </div>
            </div>
          )}

          {/* STEP 5: 완료 */}
          {step === 5 && result && (
            <div style={{ textAlign:'center', padding:'30px 0' }}>
              <div style={{ width:56, height:56, borderRadius:'50%',
                background: sendMode==='schedule' ? 'rgba(37,99,235,0.12)' : 'rgba(34,197,94,0.12)',
                display:'flex', alignItems:'center', justifyContent:'center', margin:'0 auto 16px' }}>
                {sendMode === 'schedule'
                  ? <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#3b82f6" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                  : <CheckCircle size={28} style={{ color:'#16a34a' }}/>
                }
              </div>
              <div style={{ fontSize:15, fontWeight:700, color:'var(--ad-text)', marginBottom:6 }}>
                {sendMode === 'schedule' ? '예약 완료!' : '발송 시작!'}
              </div>
              <div style={{ fontSize:12, color:'var(--ad-muted)' }}>
                {result.message || `${result.total}명에게 발송을 시작했습니다.`}
              </div>
            </div>
          )}
        </div>

        {/* 하단 버튼 */}
        {step <= 4 && (
          <div style={{ padding:'12px 18px', borderTop:'1px solid rgba(15,23,42,0.06)',
            display:'flex', justifyContent:'space-between', alignItems:'center' }}>
            <button onClick={() => step > 1 ? setStep(s => s-1) : onClose()}
              style={{ ...btn(false), padding:'8px 16px' }}>
              {step === 1 ? '취소' : '이전'}
            </button>
            <button
              onClick={() => step < 4 ? setStep(s => s+1) : doSend()}
              disabled={
                (step===1 && !selTpl) ||
                (step===2 && targetMode==='select' && selUsers.length===0) ||
                sending
              }
              style={{
                ...btn(true),
                display:'flex', alignItems:'center', gap:5,
                opacity: (step===1 && !selTpl) || (step===2 && targetMode==='select' && selUsers.length===0) ? 0.4 : 1,
              }}>
              {step < 4
                ? <>다음 <ChevronDown size={12} style={{ transform:'rotate(-90deg)' }}/></>
                : sending ? '발송 중...' : <><Send size={12}/>발송</>
              }
            </button>
          </div>
        )}
        {step === 5 && (
          <div style={{ padding:'12px 18px', borderTop:'1px solid rgba(15,23,42,0.06)', textAlign:'right' }}>
            <button onClick={onClose} style={{ ...btn(true), padding:'8px 20px' }}>닫기</button>
          </div>
        )}
      </div>
    </div>
  )
}

// ── 메인 ──────────────────────────────────────────────────────

// ── 알림봇 프로필 관리 패널 ──────────────────────────────────────
function BotProfilePanel() {
  const [profile, setProfile]   = useState(null)  // 현재 봇 프로필
  const [form,    setForm]      = useState({ username: '', avatar_base64: '' })
  const [loading, setLoading]   = useState(true)
  const [saving,  setSaving]    = useState(false)
  const [saved,   setSaved]     = useState(false)
  const [error,   setError]     = useState('')
  const fileRef = useRef(null)

  useEffect(() => { loadProfile() }, [])

  async function loadProfile() {
    setLoading(true)
    try {
      const data = await adminAPI.alimtalkBotProfile()
      if (data.exists) {
        setProfile(data.profile)
        setForm({ username: data.profile.username || '', avatar_base64: data.profile.avatar_base64 || '' })
      }
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }

  function handleImageChange(e) {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 500 * 1024) { setError('이미지는 500KB 이하만 가능합니다'); return }
    const reader = new FileReader()
    reader.onload = (ev) => setForm(f => ({ ...f, avatar_base64: ev.target.result }))
    reader.readAsDataURL(file)
  }

  async function save() {
    if (!form.username.trim()) { setError('이름을 입력해 주세요'); return }
    setSaving(true); setError('')
    try {
      const res = await adminAPI.alimtalkBotProfileSave({
        username:      form.username.trim(),
        avatar_base64: form.avatar_base64 || null,
      })
      setProfile(res.profile)
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
    } catch (e) { setError(e.message) }
    finally { setSaving(false) }
  }

  const inp = {
    width:'100%', padding:'9px 11px', borderRadius:8,
    border:'1px solid rgba(15,23,42,0.12)',
    background:'rgba(15,23,42,0.05)', color:'var(--ad-text)',
    fontSize:13, fontFamily:'inherit', outline:'none', boxSizing:'border-box',
  }

  if (loading) return (
    <div style={{ textAlign:'center', padding:'40px 0', color:'var(--ad-sub)', fontSize:12 }}>
      로딩 중...
    </div>
  )

  return (
    <div style={{ maxWidth:480 }}>
      {error && (
        <div style={{ padding:'8px 12px', marginBottom:14, borderRadius:7,
          background:'rgba(239,68,68,0.1)', border:'1px solid rgba(239,68,68,0.2)',
          color:'#ef4444', fontSize:12 }}>{error}</div>
      )}

      <div style={{ display:'flex', alignItems:'flex-start', gap:24 }}>
        {/* 아바타 미리보기 + 업로드 */}
        <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:10, flexShrink:0 }}>
          <div style={{
            width:80, height:80, borderRadius:'50%', overflow:'hidden',
            background:'#2563eb', display:'flex', alignItems:'center', justifyContent:'center',
            border:'2px solid rgba(15,23,42,0.14)', flexShrink:0, position:'relative',
          }}>
            {form.avatar_base64 ? (
              <img src={form.avatar_base64} alt="봇 아바타"
                style={{ width:'100%', height:'100%', objectFit:'cover' }}/>
            ) : (
              <svg width="34" height="34" viewBox="0 0 24 24" fill="none"
                stroke="white" strokeWidth="1.8" strokeLinecap="round">
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
                <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
              </svg>
            )}
          </div>
          <button onClick={() => fileRef.current?.click()}
            style={{ padding:'5px 12px', borderRadius:6, fontSize:11, cursor:'pointer',
              border:'1px solid rgba(15,23,42,0.14)', background:'rgba(15,23,42,0.06)',
              color:'#64748b', fontFamily:'inherit' }}>
            이미지 변경
          </button>
          {form.avatar_base64 && (
            <button onClick={() => setForm(f => ({ ...f, avatar_base64: '' }))}
              style={{ padding:'3px 10px', borderRadius:6, fontSize:10.5, cursor:'pointer',
                border:'1px solid rgba(239,68,68,0.2)', background:'rgba(239,68,68,0.08)',
                color:'#dc2626', fontFamily:'inherit' }}>
              기본 이미지
            </button>
          )}
          <input ref={fileRef} type="file" accept="image/*"
            style={{ display:'none' }} onChange={handleImageChange}/>
        </div>

        {/* 이름 + 정보 */}
        <div style={{ flex:1, display:'flex', flexDirection:'column', gap:12 }}>
          <div>
            <label style={{ fontSize:11, color:'var(--ad-muted)', display:'block', marginBottom:5 }}>
              봇 이름 <span style={{ color:'var(--ad-sub)', fontSize:10 }}>(채팅방에 표시되는 이름)</span>
            </label>
            <input value={form.username}
              onChange={e => setForm(f => ({ ...f, username: e.target.value }))}
              placeholder="에셋톡 알림"
              style={inp}/>
          </div>
          <div style={{ padding:'10px 12px', background:'rgba(15,23,42,0.03)',
            border:'1px solid rgba(15,23,42,0.08)', borderRadius:8, fontSize:11.5 }}>
            {[
              { label:'이메일', value: profile?.email || '생성 전' },
              { label:'상태',   value: profile ? '활성' : '미생성 (서버 재시작 필요)' },
              { label:'생성일', value: profile?.created_at
                  ? new Date(profile.created_at).toLocaleDateString('ko-KR') : '-' },
            ].map(r => (
              <div key={r.label} style={{ display:'flex', gap:10, padding:'3px 0',
                borderBottom:'1px solid rgba(15,23,42,0.05)' }}>
                <span style={{ color:'var(--ad-sub)', width:50, flexShrink:0 }}>{r.label}</span>
                <span style={{ color:'#64748b' }}>{r.value}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 안내 */}
      <div style={{ marginTop:16, padding:'10px 12px', borderRadius:8, fontSize:11.5,
        background:'rgba(59,130,246,0.07)', border:'1px solid rgba(59,130,246,0.15)',
        color:'var(--ad-muted)', lineHeight:1.7 }}>
        이 봇 계정이 가입 승인·반려·시스템 공지 알림을 채팅 메시지로 전달합니다.<br/>
        이미지는 PNG·JPG, 500KB 이하, 권장 크기 100×100px
      </div>

      {/* 저장 버튼 */}
      <div style={{ marginTop:16, display:'flex', justifyContent:'flex-end' }}>
        <button onClick={save} disabled={saving}
          style={{ display:'flex', alignItems:'center', gap:6, padding:'9px 22px',
            borderRadius:8, border: saved ? '1px solid rgba(34,197,94,0.3)' : 'none',
            background: saved ? 'rgba(34,197,94,0.12)' : '#2563eb',
            color: saved ? '#22c55e' : '#fff',
            fontSize:12, fontWeight:700, cursor:saving?'not-allowed':'pointer',
            fontFamily:'inherit', opacity: saving ? 0.7 : 1 }}>
          {saving ? '저장 중...' : saved ? '저장됨 ✓' : '저장'}
        </button>
      </div>
    </div>
  )
}

export default function AdminAlimtalk() {
  const [templates,  setTemplates]  = useState([])
  const [logs,       setLogs]       = useState([])
  const [schedules,  setSchedules]  = useState([])
  const [stats,      setStats]      = useState(null)
  const [loading,    setLoading]    = useState(true)
  const [editTpl,    setEditTpl]    = useState(null)
  const [showSend,   setShowSend]   = useState(false)
  const [mainTab,    setMainTab]    = useState('templates')   // templates | schedules | logs
  const [error,      setError]      = useState('')
  const [cancelling, setCancelling] = useState(null)

  useEffect(() => { load() }, [])

  async function load() {
    setLoading(true)
    try {
      const [tpls, logData, schedData] = await Promise.all([
        adminAPI.alimtalkTemplates(),
        adminAPI.alimtalkLogs(50),
        adminAPI.alimtalkSchedules().catch(() => []),
      ])
      setTemplates(tpls)
      setLogs(logData.logs || [])
      setStats(logData.stats || null)
      setSchedules(Array.isArray(schedData) ? schedData : [])
    } catch (e) { setError(e.message) }
    finally { setLoading(false) }
  }

  async function cancelSchedule(id) {
    if (!await appConfirm('예약을 취소하시겠습니까?')) return
    setCancelling(id)
    try {
      await adminAPI.alimtalkScheduleCancel(id)
      setSchedules(prev => prev.map(s => s.id === id ? { ...s, status:'cancelled' } : s))
    } catch (e) { alert('취소 실패: ' + e.message) }
    finally { setCancelling(null) }
  }

  async function handleSave(id, data) {
    const updated = await adminAPI.updateAlimtalkTpl(id, data)
    setTemplates(prev => prev.map(t => t.id === id ? updated : t))
  }

  async function toggleStatus(tpl) {
    const next = tpl.status === 'active' ? 'paused' : (tpl.status === 'paused' ? 'active' : tpl.status)
    if (next === tpl.status) return
    try {
      const updated = await adminAPI.alimtalkTplStatus(tpl.id, next)
      setTemplates(prev => prev.map(t => t.id === tpl.id ? updated : t))
    } catch (e) { alert('상태 변경 실패: ' + e.message) }
  }

  return (
    <div style={{ padding:'20px 24px', maxWidth:900 }}>
      {/* 헤더 */}
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:20 }}>
        <div>
          <h2 style={{ fontSize:16, fontWeight:700, color:'var(--ad-text)', margin:0 }}>에셋톡 알림 관리</h2>
          <p style={{ fontSize:12, color:'var(--ad-sub)', marginTop:4 }}>
            시스템 공지 알림 템플릿 설정 및 발송 이력 조회 (assetTalk 인앱 전용)
          </p>
        </div>
        <div style={{ display:'flex', gap:8 }}>
          <button onClick={load} disabled={loading}
            style={{ display:'flex', alignItems:'center', gap:5, padding:'7px 14px', borderRadius:8,
              border:'1px solid rgba(15,23,42,0.10)', background:'rgba(15,23,42,0.05)',
              color:'var(--ad-muted)', fontSize:12, cursor:'pointer', fontFamily:'inherit' }}>
            <RefreshCw size={13}/> 새로고침
          </button>
          <button onClick={() => setShowSend(true)}
            style={{ display:'flex', alignItems:'center', gap:5, padding:'7px 16px', borderRadius:8,
              border:'1px solid rgba(245,158,11,0.35)', background:'rgba(245,158,11,0.12)',
              color:'#b45309', fontSize:12, fontWeight:600, cursor:'pointer', fontFamily:'inherit' }}>
            <Send size={13}/> 알림톡 발송
          </button>
        </div>
      </div>

      {/* 메인 탭 */}
      <div style={{ display:'flex', gap:0, borderBottom:'1px solid rgba(15,23,42,0.10)', marginBottom:16 }}>
        {[
          { key:'templates', label:'템플릿' },
          { key:'schedules', label:'예약 발송', badge: schedules.filter(s=>s.status==='pending').length },
          { key:'logs',      label:'발송 이력' },
          { key:'bot',       label:'알림봇 설정' },
        ].map(t => (
          <button key={t.key} onClick={() => setMainTab(t.key)}
            style={{
              padding:'8px 16px', border:'none', cursor:'pointer', fontFamily:'inherit',
              fontSize:12, fontWeight: mainTab===t.key ? 700 : 400, background:'transparent',
              color: mainTab===t.key ? 'var(--ad-text)' : 'var(--ad-sub)', position:'relative',
              borderBottom: mainTab===t.key ? '2px solid #2563eb' : '2px solid transparent',
              marginBottom:-1,
            }}>
            {t.label}
            {t.badge > 0 && (
              <span style={{ marginLeft:5, fontSize:9, fontWeight:700, background:'#f59e0b',
                color:'#000', padding:'1px 5px', borderRadius:8 }}>{t.badge}</span>
            )}
          </button>
        ))}
      </div>

      {error && (
        <div style={{ padding:'8px 12px', marginBottom:12, borderRadius:7,
          background:'rgba(239,68,68,0.1)', border:'1px solid rgba(239,68,68,0.2)',
          color:'#ef4444', fontSize:12 }}>{error}</div>
      )}

      {/* ─── 템플릿 탭 ─── */}
      {mainTab === 'templates' && (<>

      {/* 이달 통계 */}
      {stats && (
        <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:10, marginBottom:16 }}>
          {[
            { label:'이달 발송', value: `${stats.total || 0}건` },
            { label:'성공',      value: `${stats.success_count || 0}건`, color:'#16a34a' },
            { label:'이달 비용', value: '무료 (자체 발송)' },
          ].map(s => (
            <div key={s.label} style={{ background:'var(--ad-card)', border:'1px solid rgba(15,23,42,0.10)',
              borderRadius:8, padding:'12px 14px' }}>
              <div style={{ fontSize:10, color:'var(--ad-sub)', marginBottom:4 }}>{s.label}</div>
              <div style={{ fontSize:18, fontWeight:700, color: s.color||'var(--ad-text2)' }}>{s.value}</div>
            </div>
          ))}
        </div>
      )}

      {/* 템플릿 목록 */}
      <div style={{ background:'var(--ad-card)', border:'1px solid rgba(15,23,42,0.10)',
        borderRadius:10, padding:'16px 18px', marginBottom:14 }}>
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:14 }}>
          <h3 style={{ fontSize:13, fontWeight:700, color:'var(--ad-text2)', margin:0 }}>
            <FileText size={13} style={{ verticalAlign:'middle', marginRight:5 }}/>발송 템플릿
          </h3>
          <span style={{ fontSize:10, color:'var(--ad-sub)' }}>
            사용중 상태 템플릿만 수동 발송 가능
          </span>
        </div>
        {loading ? (
          <div style={{ textAlign:'center', padding:'20px 0', color:'var(--ad-sub)', fontSize:12 }}>로딩 중...</div>
        ) : templates.map(tpl => (
          <div key={tpl.id} style={{ display:'flex', alignItems:'flex-start', gap:10,
            padding:'10px 12px', borderRadius:8, background:'rgba(15,23,42,0.03)',
            border:'1px solid rgba(15,23,42,0.05)', marginBottom:8 }}>
            <div style={{ width:6, height:6, borderRadius:'50%', marginTop:5, flexShrink:0,
              background: STATUS_META[tpl.status]?.color || '#64748b' }}/>
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:3 }}>
                <StatusBadge status={tpl.status}/>
                <span style={{ fontSize:12.5, fontWeight:600, color:'var(--ad-text2)' }}>{tpl.name}</span>
                <span style={{ fontSize:10, color:'var(--ad-sub)' }}>
                  {EVENT_LABELS[tpl.event_type] || tpl.event_type}
                </span>
              </div>
              <div style={{ fontSize:11, color:'var(--ad-sub)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                {tpl.content.replace(/\n/g, ' ').slice(0, 80)}...
              </div>
            </div>
            <div style={{ display:'flex', gap:5, flexShrink:0 }}>
              <button onClick={() => setEditTpl(tpl)}
                style={{ display:'flex', alignItems:'center', gap:4, padding:'4px 10px', borderRadius:6,
                  border:'1px solid rgba(245,158,11,0.25)', background:'rgba(245,158,11,0.1)',
                  color:'#b45309', fontSize:11, cursor:'pointer', fontFamily:'inherit' }}>
                <Edit2 size={10}/> 수정
              </button>
              {(tpl.status === 'active' || tpl.status === 'paused') && (
                <button onClick={() => toggleStatus(tpl)}
                  style={{ display:'flex', alignItems:'center', gap:4, padding:'4px 10px', borderRadius:6,
                    border: tpl.status==='active' ? '1px solid rgba(239,68,68,0.2)' : '1px solid rgba(34,197,94,0.2)',
                    background: tpl.status==='active' ? 'rgba(239,68,68,0.1)' : 'rgba(34,197,94,0.1)',
                    color: tpl.status==='active' ? '#ef4444' : '#22c55e',
                    fontSize:11, cursor:'pointer', fontFamily:'inherit' }}>
                  {tpl.status === 'active' ? <><PauseCircle size={10}/> 중지</> : <><CheckCircle size={10}/> 활성화</>}
                </button>
              )}
              {tpl.status === 'active' && (
                <button onClick={() => setShowSend(true)}
                  style={{ display:'flex', alignItems:'center', gap:4, padding:'4px 10px', borderRadius:6,
                    border:'1px solid rgba(37,99,235,0.25)', background:'rgba(37,99,235,0.1)',
                    color:'#3b82f6', fontSize:11, cursor:'pointer', fontFamily:'inherit' }}>
                  <Send size={10}/> 발송
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      </>)}

      {/* ─── 예약 발송 탭 ─── */}
      {mainTab === 'schedules' && (
        <div style={{ background:'var(--ad-card)', border:'1px solid rgba(15,23,42,0.10)', borderRadius:10, padding:'16px 18px' }}>
          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:14 }}>
            <h3 style={{ fontSize:13, fontWeight:700, color:'var(--ad-text2)', margin:0, display:'flex', alignItems:'center', gap:5 }}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
              예약 발송 목록
            </h3>
            <span style={{ fontSize:10, color:'var(--ad-sub)' }}>
              대기 중: {schedules.filter(s=>s.status==='pending').length}건
            </span>
          </div>

          {/* 예약 목록 헤더 */}
          <div style={{ display:'grid', gridTemplateColumns:'120px 1fr 1fr 60px 70px',
            gap:8, padding:'0 0 8px', borderBottom:'1px solid rgba(15,23,42,0.10)',
            fontSize:10, fontWeight:600, color:'var(--ad-sub)' }}>
            <span>예약 시각</span><span>템플릿</span><span>수신 대상</span><span>상태</span><span>관리</span>
          </div>

          {loading ? (
            <div style={{ textAlign:'center', padding:'20px 0', color:'var(--ad-sub)', fontSize:12 }}>로딩 중...</div>
          ) : schedules.length === 0 ? (
            <div style={{ textAlign:'center', padding:'30px 0', color:'#6b7280', fontSize:12 }}>예약된 발송이 없습니다</div>
          ) : schedules.map(s => {
            const statusMap = {
              pending:   { label:'대기',  color:'#b45309', bg:'rgba(245,158,11,0.12)' },
              sent:      { label:'완료',  color:'#16a34a', bg:'rgba(34,197,94,0.12)'  },
              cancelled: { label:'취소됨','color':'#64748b', bg:'rgba(100,116,139,0.12)' },
              failed:    { label:'실패',  color:'#ef4444', bg:'rgba(239,68,68,0.12)'  },
            }
            const sm = statusMap[s.status] || statusMap.pending
            const targLabel = s.targets === '"all"' || s.targets === 'all'
              ? '전체 회원'
              : Array.isArray(s.targets) ? `${s.targets.length}명` : '전체 회원'
            return (
              <div key={s.id} style={{ display:'grid', gridTemplateColumns:'120px 1fr 1fr 60px 70px',
                gap:8, padding:'9px 0', borderBottom:'1px solid rgba(15,23,42,0.05)',
                fontSize:11.5, alignItems:'center' }}>
                <span style={{ color: s.status==='pending' ? '#f59e0b' : 'var(--ad-sub)', fontWeight: s.status==='pending' ? 600 : 400 }}>
                  {fmtDate(s.scheduled_at)}
                </span>
                <span style={{ color:'#64748b', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                  {s.template_name}
                </span>
                <span style={{ color:'var(--ad-muted)' }}>{targLabel}</span>
                <span style={{ fontSize:10, fontWeight:700, padding:'2px 6px', borderRadius:4,
                  background:sm.bg, color:sm.color, textAlign:'center' }}>
                  {sm.label}
                  {s.status === 'sent' && s.sent_count > 0 && (
                    <span style={{ marginLeft:3, fontWeight:400 }}>({s.sent_count})</span>
                  )}
                </span>
                <span>
                  {s.status === 'pending' && (
                    <button onClick={() => cancelSchedule(s.id)} disabled={cancelling === s.id}
                      style={{ padding:'3px 8px', borderRadius:5, fontSize:10, cursor:'pointer',
                        border:'1px solid rgba(239,68,68,0.25)', background:'rgba(239,68,68,0.08)',
                        color:'#ef4444', fontFamily:'inherit',
                        opacity: cancelling===s.id ? 0.5 : 1 }}>
                      {cancelling === s.id ? '...' : '취소'}
                    </button>
                  )}
                </span>
              </div>
            )
          })}
        </div>
      )}

      {/* ─── 발송 이력 탭 ─── */}
      {mainTab === 'logs' && (
        <div style={{ background:'var(--ad-card)', border:'1px solid rgba(15,23,42,0.10)', borderRadius:10, padding:'16px 18px' }}>
        <h3 style={{ fontSize:13, fontWeight:700, color:'var(--ad-text2)', margin:'0 0 14px' }}>
          <Send size={13} style={{ verticalAlign:'middle', marginRight:5 }}/>최근 발송 이력
        </h3>
        <div style={{ display:'grid', gridTemplateColumns:'90px 1fr 1fr 60px 60px',
          gap:8, padding:'0 0 8px', borderBottom:'1px solid rgba(15,23,42,0.08)',
          fontSize:10, fontWeight:600, color:'var(--ad-sub)' }}>
          <span>발송 시각</span><span>수신자</span><span>템플릿</span><span>채널</span><span>결과</span>
        </div>
        {loading ? (
          <div style={{ textAlign:'center', padding:'20px 0', color:'var(--ad-sub)', fontSize:12 }}>로딩 중...</div>
        ) : logs.length === 0 ? (
          <div style={{ textAlign:'center', padding:'30px 0', color:'#6b7280', fontSize:12 }}>발송 이력 없음</div>
        ) : logs.map(log => (
          <div key={log.id} style={{ display:'grid', gridTemplateColumns:'90px 1fr 1fr 60px 60px',
            gap:8, padding:'8px 0', borderBottom:'1px solid rgba(15,23,42,0.04)',
            fontSize:11.5, alignItems:'center' }}>
            <span style={{ color:'var(--ad-sub)' }}>{fmtDate(log.sent_at)}</span>
            <span style={{ color:'#64748b', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
              {log.username || log.email || '알 수 없음'}
            </span>
            <span style={{ color:'var(--ad-muted)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
              {log.template_name || log.event_type}
            </span>
            <span style={{ fontSize:10, padding:'1px 5px', borderRadius:4, textAlign:'center',
              background: log.channel==='inapp' ? 'rgba(37,99,235,0.15)' : 'rgba(245,158,11,0.15)',
              color:       log.channel==='inapp' ? '#3b82f6' : '#d97706' }}>
              {log.channel === 'inapp' ? '인앱' : '외부'}
            </span>
            <span style={{ color: log.status==='success' ? '#22c55e' : '#ef4444', fontWeight:600 }}>
              {log.status === 'success' ? '성공' : '실패'}
            </span>
          </div>
        ))}
        </div>
      )}

      {/* ─── 알림봇 설정 탭 ─── */}
      {mainTab === 'bot' && (
        <div style={{ background:'var(--ad-card)', border:'1px solid rgba(15,23,42,0.10)',
          borderRadius:10, padding:'20px 22px' }}>
          <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:18 }}>
            <h3 style={{ fontSize:13, fontWeight:700, color:'var(--ad-text2)', margin:0 }}>
              알림봇 프로필 관리
            </h3>
            <span style={{ fontSize:10, color:'var(--ad-sub)' }}>채팅 메시지 발송 봇 계정 설정</span>
          </div>
          <BotProfilePanel />
        </div>
      )}

      {editTpl && <TemplateModal tpl={editTpl} onClose={() => setEditTpl(null)} onSave={handleSave}/> }
      {showSend && (
        <SendModal
          templates={templates}
          onClose={() => setShowSend(false)}
          onSent={load}
        />
      )}
    </div>
  )
}
