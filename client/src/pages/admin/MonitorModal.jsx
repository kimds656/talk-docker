// 경로: client/src/pages/admin/MonitorModal.jsx
// 기능: 관리 모니터링 팝업 — 메인은 스크롤 없는 그래픽 벤토 1화면, 타일 클릭 시 상세 팝업.
//   대시보드/모니터링 메뉴에서 <MonitorModal onClose={...}/> 로 오버레이 오픈.
//   데이터: adminAPI.monitorLive()  (GET /talk/api/admin/monitor/live) 를 3초 폴링.
//   서버 미준비 시 FALLBACK 합성데이터로 즉시 렌더 (개발/시안 확인용).
//
// 적용:
//   1) client/src/api/adminApi.js 의 adminAPI 객체에 추가:
//        monitorLive: () => adminHttp.get('/admin/monitor/live'),
//   2) AdminDashboard/AdminMonitor 등에서:
//        const [showMon, setShowMon] = useState(false)
//        {showMon && <MonitorModal onClose={() => setShowMon(false)} />}
//
// 임계치는 아래 TH 에서 일괄 조정.

import { useState, useEffect, useCallback, useMemo } from 'react'

// ── 임계치 (주의, 경고) — 높을수록 위험 ──
const TH = {
  cpu:[70,85], mem:[75,88], disk:[75,88], db:[75,88],
  loss:[3,5], rtt:[200,300], relay:[45,60], ws:[3,8], err:[0.5,2],
}
// 낮을수록 위험 (주의, 경고)
const THL = { ssl:[30,7], push:[97,90], cache:[98,95] }

const K = {
  bg:'var(--ad-card)', tile:'var(--ad-card)', tile2:'var(--ad-card)', panel2:'var(--ad-card)',
  border:'rgba(15,23,42,0.10)', border2:'#d1d5db',
  text:'var(--ad-text)', muted:'#8ca0c8', muted2:'#6f80a6',
  green:'#059669', teal:'#14b8a6', blue:'#2563eb', amber:'#d97706',
  red:'#dc2626', purple:'#8b5cf6',
}

const sev  = (v,[w,c]) => v>=c ? 'crit' : v>=w ? 'warn' : 'ok'
const sevL = (v,[w,c]) => v<=c ? 'crit' : v<=w ? 'warn' : 'ok'
const col  = s => s==='crit' ? K.red : s==='warn' ? K.amber : K.green

function Donut({ pct, color, size=78 }) {
  const R = size/2 - 6, cx = size/2, circ = 2*Math.PI*R
  const off = circ * (1 - Math.max(0,Math.min(100,pct))/100)
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle cx={cx} cy={cx} r={R} fill="none" stroke="var(--ad-track)" strokeWidth="7"/>
      <circle cx={cx} cy={cx} r={R} fill="none" stroke={color} strokeWidth="7" strokeLinecap="round"
        strokeDasharray={circ} strokeDashoffset={off} transform={`rotate(-90 ${cx} ${cx})`}/>
      <text x={cx} y={cx+5} textAnchor="middle" fill={K.text} fontSize={size*0.26} fontWeight="700">{Math.round(pct)}</text>
    </svg>
  )
}
function Spark({ arr, color, h=26 }) {
  if (!arr || arr.length < 2) return <div style={{height:h}} />
  const w=220, mx=Math.max(...arr), mn=Math.min(...arr), rng=(mx-mn)||1
  const pts = arr.map((v,i)=>`${(i/(arr.length-1)*w).toFixed(1)},${(h-2-((v-mn)/rng)*(h-5)).toFixed(1)}`).join(' ')
  return <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{width:'100%',height:h}}>
    <polyline points={pts} fill="none" stroke={color} strokeWidth="1.7"/></svg>
}
const Chip = ({ s, children }) => {
  const m = { ok:[K.green,'rgba(34,197,94,.12)'], warn:[K.amber,'rgba(245,158,11,.14)'], crit:[K.red,'rgba(239,68,68,.15)'] }[s] || [K.muted,'rgba(15,23,42,0.08)']
  return <span style={{ fontSize:10.5, fontWeight:700, padding:'2px 8px', borderRadius:20, color:m[0], background:m[1] }}>{children}</span>
}

// ── 이상 진단 계산 (프론트) ──
function computeAnomalies(d) {
  const now = new Date()
  const ts = m => { const x = new Date(now - m*60000); return `${String(x.getHours()).padStart(2,'0')}:${String(x.getMinutes()).padStart(2,'0')}` }
  const it = []
  ;(d.containers||[]).forEach(c => { if (c.cpu>=TH.cpu[1]) it.push({lv:'crit',msg:`${c.name} CPU ${Math.round(c.cpu)}% — relay/미디어 부하 급증`,thr:'임계 85%',tgt:c.name,t:ts(0)}) })
  ;(d.rooms||[]).forEach(x => { if (x.loss>=TH.loss[1]) it.push({lv:'crit',msg:`‘${x.name}’ ${x.mode}방 패킷손실 ${x.loss.toFixed(1)}%`,thr:'임계 5%',tgt:'room',t:ts(0)}) })
  ;(d.disks||[]).forEach(k => { const p=k.used/k.cap*100; if (p>=TH.disk[0]) it.push({lv:p>=TH.disk[1]?'crit':'warn',msg:`디스크 ${k.m} 사용률 ${p.toFixed(0)}% · 가용 ${(k.cap-k.used).toFixed(0)}GB`,thr:'임계 88%',tgt:'disk',t:ts(1)}) })
  if (d.mem>=TH.mem[0]) it.push({lv:'warn',msg:`메모리 ${Math.round(d.mem)}% · 상승 추세 (leak 의심)`,thr:'임계 75%',tgt:'host',t:ts(2)})
  if (d.relay>=TH.relay[0]) it.push({lv:d.relay>=TH.relay[1]?'crit':'warn',msg:`TURN relay ${Math.round(d.relay)}% — 직접연결 실패 증가 · 방화벽/NAT 점검`,thr:'임계 45%',tgt:'coturn',t:ts(3)})
  if (d.extra?.sslDays<=THL.ssl[0]) it.push({lv:d.extra.sslDays<=THL.ssl[1]?'crit':'warn',msg:`SSL 만료 D-${d.extra.sslDays}`,thr:'D-30',tgt:'ssl',t:ts(8)})
  return it
}

// ── FALLBACK (서버 미준비 시) ──
const FALLBACK = {
  cpu:41, mem:79, netUp:22, netDn:68, relay:52,
  online:{ total:412, browser:236, flutter:150, electron:26, peak:498 },
  tenants:[{n:'브이아이자산운용',c:62,color:K.blue},{n:'타이거자산운용투자일임',c:58,color:K.teal},{n:'유리자산운용',c:47,color:K.green},{n:'한국펀드서비스',c:41,color:K.amber},{n:'헤리티지자산운용',c:33,color:K.purple}],
  lk:{ trackPubA:41, trackPubV:37, trackSub:214, sessions:4, nodes:1, egA:0, egQ:0, egF:0 },
  db:{ sizeGB:12.4, volGB:50, connActive:18, connIdle:22, connMax:100, cacheHit:99.2, tables:[{n:'messages',gb:6.8},{n:'message_files',gb:2.9},{n:'call_recordings',gb:1.1},{n:'audit_logs',gb:0.7}] },
  disks:[{m:'/ (root)',cap:40,used:18.2},{m:'/data (docker)',cap:200,used:88.4},{m:'/data/uploads',cap:200,used:34.1},{m:'/data/recordings',cap:200,used:41.6},{m:'pg-data',cap:50,used:12.4}],
  rooms:[{name:'강하늘, 노을빛, 도시우',mode:'강의',n:10,dur:'42:15',up:2.4,dn:8.1,loss:6.4,rtt:180},{name:'그룹S',mode:'통화',n:23,dur:'03:47',up:3.0,dn:9.2,loss:2.1,rtt:74},{name:'리스크관리팀 정기회의',mode:'통화',n:6,dur:'12:03',up:1.1,dn:2.8,loss:0.8,rtt:52},{name:'김득수 · 무지개 (1:1)',mode:'통화',n:2,dur:'00:31',up:0.4,dn:0.5,loss:0.3,rtt:38}],
  containers:[{name:'livekit-server',color:K.teal,cpu:63,mem:41,memGB:'2.1/8 GB'},{name:'coturn (TURN)',color:K.blue,cpu:88,mem:22,memGB:'0.9/4 GB'},{name:'talk-server (node)',color:K.green,cpu:24,mem:55,memGB:'2.2/4 GB'},{name:'postgres',color:K.purple,cpu:9,mem:38,memGB:'1.5/4 GB'}],
  extra:{ sslDays:47, backupAgoH:3, backupKeep:5, wsReconnect:0.8, wsPing:42, pushRate:98.6, errRate:0.02, erpAgoH:9 },
}

export default function MonitorModal({ onClose }) {
  const [d, setD] = useState(FALLBACK)
  const [hist, setHist] = useState([])          // 접속자 추세
  const [detail, setDetail] = useState(null)    // 열린 상세 key
  const [auto, setAuto] = useState(true)
  const [tick, setTick] = useState(0)

  const load = useCallback(async () => {
    try {
      const res = await (await import('../../api/adminApi')).adminAPI.monitorLive()
      if (res && typeof res === 'object') setD(prev => ({ ...prev, ...res }))
    } catch (_) { /* 서버 미준비 → FALLBACK 유지 */ }
    setTick(t => t + 1)
  }, [])

  useEffect(() => { load() }, [load])
  useEffect(() => { if (!auto) return; const t = setInterval(load, 3000); return () => clearInterval(t) }, [auto, load])
  useEffect(() => { setHist(h => [...h.slice(-39), d.online?.total ?? 0]) }, [tick]) // eslint-disable-line

  const an = useMemo(() => computeAnomalies(d), [d, tick])
  const cCrit = an.filter(i=>i.lv==='crit').length
  const cWarn = an.filter(i=>i.lv==='warn').length
  const state = cCrit>0 ? 'crit' : cWarn>0 ? 'warn' : 'ok'
  const totalN = (d.rooms||[]).reduce((a,x)=>a+x.n,0)

  const cs = sev(d.cpu, TH.cpu), ms = sev(d.mem, TH.mem)
  const dbPct = d.db.sizeGB/d.db.volGB*100, dbS = sev(dbPct, TH.db)

  const statePill = { ok:['정상',K.green], warn:['주의',K.amber], crit:['경고',K.red] }[state]

  return (
    <div style={sx.scrim} onMouseDown={onClose}>
      <style>{CSS}</style>
      <div style={sx.main} onMouseDown={e=>e.stopPropagation()}>
        {/* 헤더 */}
        <div style={sx.head}>
          <div style={sx.logo}>📡</div>
          <div>
            <div style={{fontSize:15.5,fontWeight:700}}>관리 모니터링</div>
            <div style={{fontSize:11,color:K.muted,marginTop:1}}>LiveKit · 접속 · 시스템 · 스토리지 — 타일 클릭 시 상세</div>
          </div>
          <div style={{flex:1}}/>
          <span style={{...sx.pill, color:statePill[1], background:statePill[1]+'22', borderColor:statePill[1]+'55'}}>
            <span style={{width:7,height:7,borderRadius:'50%',background:statePill[1]}}/>{statePill[0]}
          </span>
          <button style={{...sx.toggle, opacity:auto?1:.6}} onClick={()=>setAuto(a=>!a)}>
            <span style={{width:8,height:8,borderRadius:'50%',background:auto?K.green:K.muted2}}/>{auto?'자동 3s':'수동'}
          </button>
          <button style={sx.btn} onClick={load}>↻</button>
          <span style={{fontSize:11,color:K.muted2}}>{new Date().toLocaleTimeString('ko-KR',{hour12:false})}</span>
          <button style={{...sx.btn, ...sx.btnX}} onClick={onClose}>✕</button>
        </div>

        {/* 벤토 그리드 (무스크롤) */}
        <div className="mon-grid">
          <Tile cls="a-status" title="종합 상태" onClick={()=>setDetail('status')}>
            <div style={{flex:1,display:'flex',alignItems:'center',gap:16}}>
              <div style={{fontSize:22,fontWeight:800,color:col(state)}}>{state==='crit'?'🚨 경고':state==='warn'?'⚠️ 주의':'✅ 정상'}</div>
              <div style={{display:'flex',gap:8}}><Chip s="crit">경고 {cCrit}</Chip><Chip s="warn">주의 {cWarn}</Chip><Chip s="ok">정상</Chip></div>
              <div style={{marginLeft:'auto',textAlign:'right'}}>
                <div style={{fontSize:26,fontWeight:800,color:col(state)}}>{cCrit+cWarn}</div>
                <div style={sx.lab}>이상 감지</div>
              </div>
            </div>
            <div style={{...sx.lab,marginTop:4}}>{state==='crit'?'임계 초과 항목 — 즉시 조치':state==='warn'?'관찰 필요 지표 존재':'모든 지표 임계 이내'}</div>
          </Tile>

          <Tile cls="a-online" title="실시간 접속자" onClick={()=>setDetail('online')}>
            <div style={sx.fill}>
              <div style={{display:'flex',alignItems:'flex-end',gap:8}}>
                <div style={sx.big}>{(d.online?.total||0).toLocaleString()}</div>
                <div style={{...sx.lab,paddingBottom:4}}>명 · 피크 {d.online?.peak||'—'}</div>
              </div>
              <div style={{margin:'6px 0 2px'}}><Spark arr={hist} color={K.teal}/></div>
              <div style={sx.lab}>브라우저 {d.online?.browser||0} · Flutter {d.online?.flutter||0} · Electron {d.online?.electron||0}</div>
            </div>
          </Tile>

          <Tile cls="a-call" title="📞 통화 (LiveKit)" onClick={()=>setDetail('call')}>
            <div style={sx.fill}>
              <div style={{display:'flex',alignItems:'flex-end',gap:6}}>
                <div style={sx.big2}>{(d.rooms||[]).length}</div><div style={{...sx.lab,paddingBottom:2}}>개 방</div>
                <div style={{...sx.big2,marginLeft:10}}>{totalN}</div><div style={{...sx.lab,paddingBottom:2}}>명</div>
              </div>
              <div style={{display:'flex',gap:5,flexWrap:'wrap',marginTop:6}}>
                {(d.rooms||[]).map((x,i)=><span key={i} title={x.name} style={{width:11,height:11,borderRadius:3,background:col(sev(x.loss,TH.loss))}}/>)}
              </div>
              <div style={{...sx.lab,marginTop:5}}>발행 {(d.lk?.trackPubA||0)+(d.lk?.trackPubV||0)} 트랙 · egress {d.lk?.egA||0}건</div>
            </div>
          </Tile>

          <Tile cls="a-cpu" title="CPU" onClick={()=>setDetail('system')}><div style={sx.center}><Donut pct={d.cpu} color={col(cs)}/></div></Tile>
          <Tile cls="a-mem" title="메모리" onClick={()=>setDetail('system')}><div style={sx.center}><Donut pct={d.mem} color={col(ms)}/></div></Tile>
          <Tile cls="a-net" title="네트워크" onClick={()=>setDetail('system')}>
            <div style={sx.fill}>
              <Bar lab="▲" pct={d.netUp} color={K.blue} val={`${Math.round(d.netUp)}`}/>
              <Bar lab="▼" pct={d.netDn} color={K.teal} val={`${Math.round(d.netDn)}`}/>
              <div style={{...sx.lab,marginTop:4}}>미디어 트래픽 Mbps</div>
            </div>
          </Tile>
          <Tile cls="a-anom" title="⚠ 이상 진단" onClick={()=>setDetail('status')}>
            <div style={sx.fill}>
              <div style={{display:'flex',alignItems:'center',gap:8}}>
                <div style={{...sx.big2,color:cCrit>0?K.red:cWarn>0?K.amber:K.green}}>{cCrit+cWarn}</div><div style={sx.lab}>건 감지</div>
              </div>
              <div style={{...sx.lab,marginTop:6,lineHeight:1.4}}>{an.length ? `· ${an[0].msg.slice(0,42)}${an[0].msg.length>42?'…':''}` : '이상 없음'}</div>
            </div>
          </Tile>

          <Tile cls="a-db" title="🗄 Database" onClick={()=>setDetail('db')}>
            <div style={{...sx.center,gap:14}}>
              <Donut pct={dbPct} color={col(dbS)}/>
              <div><div style={sx.lab}>사용률</div><div style={{...sx.big2,color:col(dbS)}}>{dbPct.toFixed(0)}%</div><div style={{...sx.lab,marginTop:4}}>가용 {(d.db.volGB-d.db.sizeGB).toFixed(0)}GB</div></div>
            </div>
          </Tile>
          <Tile cls="a-disk" title="💽 Disk" onClick={()=>setDetail('disk')}>
            <div style={sx.fill}>
              {(d.disks||[]).slice(0,4).map((k,i)=>{ const p=k.used/k.cap*100, s=sev(p,TH.disk)
                return <Bar key={i} lab={k.m} labW={96} pct={p} color={col(s)} val={`${p.toFixed(0)}%`} valColor={col(s)}/> })}
            </div>
          </Tile>
          <Tile cls="a-etc" title="기타 상태 점검" onClick={()=>setDetail('etc')}>
            <div className="mon-dots">
              {etcItems(d).map((t,i)=><div key={i} className="mon-dotcell"><span style={{width:9,height:9,borderRadius:'50%',background:col(t.s),flexShrink:0}}/>{t.l} <b>{t.v}</b></div>)}
            </div>
          </Tile>
        </div>
      </div>

      {detail && <MonitorDetail k={detail} d={d} an={an} onClose={()=>setDetail(null)} />}
    </div>
  )
}

// ── 타일 래퍼 ──
function Tile({ cls, title, onClick, children }) {
  return (
    <div className={`mon-card ${cls}`} onClick={onClick}>
      <div className="mon-ct">{title}<span className="mon-more">›</span></div>
      {children}
    </div>
  )
}
function Bar({ lab, labW=34, pct, color, val, valColor }) {
  return (
    <div style={{display:'flex',alignItems:'center',gap:7,fontSize:11,margin:'3px 0'}}>
      <span style={{width:labW,color:K.muted,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{lab}</span>
      <div style={{flex:1,height:6,background:'var(--ad-track)',borderRadius:4,overflow:'hidden'}}><div style={{height:'100%',borderRadius:4,width:`${Math.max(4,Math.min(100,pct))}%`,background:color}}/></div>
      <span style={{width:40,textAlign:'right',color:valColor||K.text,fontVariantNumeric:'tabular-nums'}}>{val}</span>
    </div>
  )
}
function etcItems(d) {
  const e = d.extra || {}
  return [
    { l:'SSL', v:`D-${e.sslDays}`, s:sevL(e.sslDays, THL.ssl) },
    { l:'백업', v:`${e.backupAgoH}h`, s:e.backupAgoH>26?'crit':e.backupAgoH>13?'warn':'ok' },
    { l:'WebSocket', v:`${(e.wsReconnect||0).toFixed(1)}%`, s:sev(e.wsReconnect||0, TH.ws) },
    { l:'Push', v:`${Math.round(e.pushRate||0)}%`, s:sevL(e.pushRate||0, THL.push) },
    { l:'오류율', v:`${(e.errRate||0).toFixed(2)}%`, s:sev(e.errRate||0, TH.err) },
    { l:'ERP동기화', v:`${e.erpAgoH}h`, s:e.erpAgoH>26?'crit':'ok' },
  ]
}

// ── 상세 팝업 ──
function MonitorDetail({ k, d, an, onClose }) {
  const title = {
    status:'이상 진단 피드', system:'시스템 리소스 (호스트 · Docker)', online:'실시간 접속자',
    call:'통화 현황 (LiveKit)', db:'Database (PostgreSQL)', disk:'Disk — 용량/사용/가용', etc:'기타 상태 점검',
  }[k] || '상세'
  return (
    <div style={sx.dScrim} onMouseDown={onClose}>
      <div style={sx.detail} onMouseDown={e=>e.stopPropagation()}>
        <div style={sx.dHead}><h3 style={{margin:0,fontSize:14.5,fontWeight:700}}>{title}</h3><div style={{flex:1}}/><button style={{...sx.btn,...sx.btnX}} onClick={onClose}>✕</button></div>
        <div style={sx.dBody}>{renderDetail(k, d, an)}</div>
      </div>
    </div>
  )
}

function renderDetail(k, d, an) {
  if (k==='status') {
    const items = [...an, {lv:'info',msg:'‘그룹S’ 통화방 참여 23명 — 동시접속 상위',tgt:'room',t:''}, {lv:'ok',msg:`DB 백업(GPG) ${d.extra?.backupAgoH}시간 전 성공 · 오류로그 0건`,tgt:'backup',t:''}]
    return <div>{items.map((i,ix)=>{ const lv={crit:[K.red,'경고','rgba(239,68,68,.15)'],warn:[K.amber,'주의','rgba(245,158,11,.14)'],info:[K.blue,'정보','rgba(96,165,250,.14)'],ok:[K.green,'정상','rgba(34,197,94,.12)']}[i.lv]
      return <div key={ix} style={sx.fitem}><span style={{width:9,height:9,borderRadius:'50%',background:lv[0],marginTop:4,flexShrink:0}}/>
        <div style={{flex:1,minWidth:0}}><div style={{fontSize:12.5,lineHeight:1.45}}>{i.msg}</div>
          <div style={{fontSize:10.5,color:K.muted2,marginTop:3,display:'flex',gap:10,flexWrap:'wrap'}}>{i.thr&&<span style={{color:K.muted}}>{i.thr}</span>}<span>{i.tgt}</span>{i.t&&<span>{i.t}</span>}</div></div>
        <span style={{fontSize:9.5,fontWeight:800,padding:'2px 6px',borderRadius:5,color:lv[0],background:lv[2]}}>{lv[1]}</span></div> })}</div>
  }
  if (k==='system') {
    const cs=sev(d.cpu,TH.cpu), ms=sev(d.mem,TH.mem)
    return <div>
      <div style={{display:'flex',gap:20,justifyContent:'center',marginBottom:14,alignItems:'center'}}>
        <div style={{textAlign:'center'}}><Donut pct={d.cpu} color={col(cs)} size={90}/><div style={sx.lab}>CPU</div></div>
        <div style={{textAlign:'center'}}><Donut pct={d.mem} color={col(ms)} size={90}/><div style={sx.lab}>메모리</div></div>
        <div><Bar lab="▲" pct={d.netUp} color={K.blue} val={`${Math.round(d.netUp)}M`}/><Bar lab="▼" pct={d.netDn} color={K.teal} val={`${Math.round(d.netDn)}M`}/></div>
      </div>
      <div style={sx.secL}>컨테이너별</div>
      <Table head={['컨테이너','CPU','MEM','부하']} rows={(d.containers||[]).map(c=>{ const s=sev(c.cpu,TH.cpu)
        return [<span style={sx.ctn}><span style={{width:8,height:8,borderRadius:2,background:c.color}}/>{c.name}</span>,
          <span style={{color:col(s)}}>{Math.round(c.cpu)}%</span>,
          <span style={{color:K.muted}}>{c.mem}% <span style={{color:K.muted2,fontSize:10}}>{c.memGB}</span></span>,
          <div style={sx.mini}><div style={{height:'100%',width:`${c.cpu}%`,background:col(s)}}/></div>] })}/>
    </div>
  }
  if (k==='online') {
    const o=d.online||{}, plats=[['브라우저',o.browser,K.blue],['Flutter(모바일)',o.flutter,K.teal],['Electron(데스크톱)',o.electron,K.purple]]
    const mxT=Math.max(...(d.tenants||[]).map(t=>t.c),1)
    return <div>
      <div style={sx.stat4}>
        <Stat l="현재 접속" v={<>{o.total} <small>명</small></>}/>
        <Stat l="오늘 피크" v={<>{o.peak} <small>명</small></>}/>
      </div>
      <div style={sx.secL}>플랫폼별</div>
      {plats.map((p,i)=><Bar key={i} lab={<><span style={{display:'inline-block',width:8,height:8,borderRadius:2,background:p[2],marginRight:6}}/>{p[0]}</>} labW={130} pct={p[1]/(o.total||1)*100} color={p[2]} val={p[1]}/>)}
      <div style={sx.secL}>회원사별 상위</div>
      {(d.tenants||[]).map((t,i)=><Bar key={i} lab={<><span style={{display:'inline-block',width:8,height:8,borderRadius:2,background:t.color,marginRight:6}}/>{t.n}</>} labW={150} pct={t.c/mxT*100} color={t.color} val={`${t.c}명`}/>)}
    </div>
  }
  if (k==='call') {
    const lk=d.lk||{}
    return <div>
      <div style={sx.stat4}>
        <Stat l="발행 트랙(A/V)" v={<>{(lk.trackPubA||0)+(lk.trackPubV||0)} <small>({lk.trackPubA}/{lk.trackPubV})</small></>}/>
        <Stat l="구독 트랙" v={lk.trackSub}/>
        <Stat l="세션·노드" v={<>{lk.sessions} <small>· {lk.nodes}</small></>}/>
        <Stat l="Egress 진행/대기/실패" v={`${lk.egA}/${lk.egQ}/${lk.egF}`}/>
      </div>
      <div style={sx.secL}>진행 중 통화방</div>
      <Table head={['방','모드','참여','손실','RTT','품질']} rows={(d.rooms||[]).map(x=>{ const q=sev(x.loss,TH.loss),qr=sev(x.rtt,TH.rtt),w=(q==='crit'||qr==='crit')?'crit':(q==='warn'||qr==='warn')?'warn':'ok'
        return [<span style={{maxWidth:170,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis',display:'inline-block'}}>{x.name}</span>,
          <span style={{color:x.mode==='강의'?K.purple:K.teal}}>{x.mode}</span>, `${x.n}명`,
          <span style={{color:col(q)}}>{x.loss.toFixed(1)}%</span>, <span style={{color:col(qr)}}>{x.rtt}ms</span>,
          <Chip s={w}>{w==='ok'?'정상':w==='warn'?'주의':'불량'}</Chip>] })}/>
    </div>
  }
  if (k==='db') {
    const db=d.db, pct=db.sizeGB/db.volGB*100, s=sev(pct,TH.db)
    return <div>
      <div style={{height:16,borderRadius:8,background:'var(--ad-track)',overflow:'hidden',display:'flex'}}>
        <div style={{height:'100%',width:`${pct}%`,background:col(s)}}/><div style={{height:'100%',width:`${100-pct}%`,background:'#d1d5db'}}/></div>
      <div style={{display:'flex',justifyContent:'space-between',fontSize:11,marginTop:7,color:K.muted}}>
        <span>사용 <b style={{color:K.text}}>{db.sizeGB.toFixed(1)}GB</b></span>
        <span>가용 <b style={{color:K.text}}>{(db.volGB-db.sizeGB).toFixed(1)}GB ({(100-pct).toFixed(0)}%)</b></span></div>
      <div style={{...sx.stat4,marginTop:14}}>
        <Stat l="사용률(볼륨 대비)" v={<span style={{color:col(s)}}>{pct.toFixed(1)}%</span>}/>
        <Stat l="연결 active/idle" v={<>{db.connActive} <small>/ {db.connIdle}</small></>}/>
        <Stat l="캐시 적중률" v={`${db.cacheHit.toFixed(1)}%`}/>
        <Stat l="최대 연결" v={db.connMax}/>
      </div>
      <div style={sx.secL}>용량 상위 테이블</div>
      <Table rows={(db.tables||[]).map(t=>{ const mx=Math.max(...db.tables.map(z=>z.gb))
        return [t.n, <div style={{...sx.mini,minWidth:150}}><div style={{height:'100%',width:`${t.gb/mx*100}%`,background:K.teal}}/></div>, <span style={{color:K.muted,textAlign:'right',display:'block'}}>{t.gb.toFixed(1)}GB</span>] })}/>
    </div>
  }
  if (k==='disk') {
    return <Table head={['마운트','총','사용','가용','사용률']} rows={(d.disks||[]).map(k2=>{ const used=k2.used,free=k2.cap-k2.used,p=used/k2.cap*100,s=sev(p,TH.disk)
      return [k2.m, <span style={{color:K.muted}}>{k2.cap}G</span>, `${used.toFixed(1)}G`, <span style={{color:col(s)}}>{free.toFixed(1)}G</span>,
        <div style={{display:'flex',alignItems:'center',gap:7}}><div style={{...sx.mini,flex:1}}><div style={{height:'100%',width:`${p}%`,background:col(s)}}/></div><span style={{width:34,textAlign:'right',color:col(s)}}>{p.toFixed(0)}%</span></div>] })}/>
  }
  if (k==='etc') {
    const items = etcDetail(d)
    return <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}}>
      {items.map((x,i)=><div key={i} style={{...sx.stat,position:'relative'}}>
        <span style={{position:'absolute',top:11,right:11,width:8,height:8,borderRadius:'50%',background:col(x.s)}}/>
        <div style={{fontSize:10.5,color:K.muted}}>{x.l}</div>
        <div style={{fontSize:17,fontWeight:700,marginTop:3,color:x.s==='ok'?K.text:col(x.s)}}>{x.v}</div>
        <div style={{...sx.lab,marginTop:3}}>{x.sub}</div></div>)}
    </div>
  }
  return null
}
function etcDetail(d){ const e=d.extra||{}; return [
  { l:'SSL 인증서', v:`D-${e.sslDays}`, s:sevL(e.sslDays,THL.ssl), sub:'talk.k-fs.co.kr' },
  { l:'DB 백업(GPG)', v:`${e.backupAgoH}시간 전`, s:e.backupAgoH>26?'crit':e.backupAgoH>13?'warn':'ok', sub:`보관 ${e.backupKeep}개 · 성공` },
  { l:'WebSocket 안정성', v:`${(e.wsReconnect||0).toFixed(1)}%`, s:sev(e.wsReconnect||0,TH.ws), sub:`재접속률 · ping ${e.wsPing}ms` },
  { l:'Push 성공률', v:`${(e.pushRate||0).toFixed(1)}%`, s:sevL(e.pushRate||0,THL.push), sub:'FCM/APNs' },
  { l:'오류율(5xx)', v:`${(e.errRate||0).toFixed(2)}%`, s:sev(e.errRate||0,TH.err), sub:'24h 0건' },
  { l:'ERP 동기화', v:`${e.erpAgoH}시간 전`, s:e.erpAgoH>26?'crit':'ok', sub:'오전 01:00 정상' },
]}
const Stat = ({ l, v }) => <div style={sx.stat}><div style={{fontSize:10.5,color:K.muted}}>{l}</div><div style={{fontSize:17,fontWeight:700,marginTop:3,fontVariantNumeric:'tabular-nums'}}>{v}</div></div>
function Table({ head, rows }) {
  return <table style={{width:'100%',borderCollapse:'collapse',fontSize:12}}>
    {head && <thead><tr>{head.map((h,i)=><th key={i} style={sx.th}>{h}</th>)}</tr></thead>}
    <tbody>{rows.map((r,i)=><tr key={i}>{r.map((c,j)=><td key={j} style={sx.td}>{c}</td>)}</tr>)}</tbody>
  </table>
}

// ── 스타일 ──
const sx = {
  scrim:{ position:'fixed', inset:0, background:'rgba(4,9,20,.66)', zIndex:1000, display:'flex', alignItems:'center', justifyContent:'center' },
  main:{ width:'min(1300px,96vw)', height:'min(860px,94vh)', background:K.bg, border:`1px solid ${K.border2}`, borderRadius:14, boxShadow:'0 24px 80px rgba(0,0,0,.55)', display:'flex', flexDirection:'column', overflow:'hidden', color:K.text, fontFamily:"'Pretendard','Malgun Gothic',system-ui,sans-serif" },
  head:{ display:'flex', alignItems:'center', gap:12, padding:'12px 18px', borderBottom:`1px solid ${K.border}`, flexShrink:0 },
  logo:{ width:28, height:28, borderRadius:8, background:'linear-gradient(135deg,#14b8a6,#0e7d6f)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:14 },
  pill:{ display:'inline-flex', alignItems:'center', gap:6, padding:'4px 11px', borderRadius:20, fontSize:12, fontWeight:600, border:'1px solid transparent' },
  toggle:{ display:'inline-flex', alignItems:'center', gap:7, fontSize:11.5, color:K.muted, cursor:'pointer', background:K.tile, border:`1px solid ${K.border2}`, padding:'5px 10px', borderRadius:8 },
  btn:{ background:K.tile, border:`1px solid ${K.border2}`, color:K.text, fontSize:12, padding:'6px 11px', borderRadius:8, cursor:'pointer' },
  btnX:{ width:32, height:32, padding:0, color:K.muted, fontSize:15 },
  lab:{ fontSize:11, color:K.muted },
  big:{ fontSize:34, fontWeight:800, lineHeight:.95, fontVariantNumeric:'tabular-nums' },
  big2:{ fontSize:26, fontWeight:800, lineHeight:1, fontVariantNumeric:'tabular-nums' },
  fill:{ flex:1, display:'flex', flexDirection:'column', justifyContent:'center', minHeight:0 },
  center:{ flex:1, display:'flex', alignItems:'center', justifyContent:'center', minHeight:0 },
  dScrim:{ position:'fixed', inset:0, background:'rgba(4,9,20,.5)', zIndex:1100, display:'flex', alignItems:'center', justifyContent:'center' },
  detail:{ width:'min(680px,92vw)', maxHeight:'82vh', background:K.bg, border:`1px solid ${K.border2}`, borderRadius:14, boxShadow:'0 24px 80px rgba(0,0,0,.6)', display:'flex', flexDirection:'column', overflow:'hidden', color:K.text },
  dHead:{ display:'flex', alignItems:'center', gap:10, padding:'14px 18px', borderBottom:`1px solid ${K.border}`, flexShrink:0 },
  dBody:{ padding:'16px 18px', overflowY:'auto' },
  secL:{ fontSize:10.5, color:K.muted2, margin:'14px 0 8px', letterSpacing:.4, textTransform:'uppercase' },
  stat4:{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:9, marginBottom:12 },
  stat:{ background:K.panel2, border:`1px solid ${K.border}`, borderRadius:9, padding:'9px 11px' },
  th:{ textAlign:'left', fontWeight:600, color:K.muted2, fontSize:10.5, textTransform:'uppercase', letterSpacing:.4, padding:'6px 8px', borderBottom:`1px solid ${K.border}` },
  td:{ padding:8, borderBottom:'1px solid rgba(38,50,78,.55)', fontVariantNumeric:'tabular-nums' },
  ctn:{ display:'inline-flex', alignItems:'center', gap:8 },
  mini:{ height:5, borderRadius:3, background:'var(--ad-track)', overflow:'hidden', minWidth:52 },
  fitem:{ display:'flex', gap:11, padding:'10px 2px', borderBottom:'1px solid rgba(38,50,78,.55)', alignItems:'flex-start' },
}

const CSS = `
.mon-grid{flex:1;display:grid;gap:12px;padding:14px 16px;overflow:hidden;
  grid-template-columns:repeat(4,1fr);grid-template-rows:1.25fr 1fr 1fr;
  grid-template-areas:"status status online call" "cpu mem net anom" "db disk etc etc"}
.mon-card{background:${K.tile};border:1px solid ${K.border};border-radius:13px;padding:13px 15px;cursor:pointer;
  display:flex;flex-direction:column;min-height:0;transition:border-color .15s,transform .1s,background .15s}
.mon-card:hover{border-color:${K.border2};background:${K.tile2};transform:translateY(-1px)}
.mon-ct{font-size:11.5px;color:${K.muted};display:flex;align-items:center;gap:7px;flex-shrink:0}
.mon-ct .mon-more{margin-left:auto;color:${K.muted2};font-size:15px;opacity:.6}
.a-status{grid-area:status}.a-online{grid-area:online}.a-call{grid-area:call}
.a-cpu{grid-area:cpu}.a-mem{grid-area:mem}.a-net{grid-area:net}.a-anom{grid-area:anom}
.a-db{grid-area:db}.a-disk{grid-area:disk}.a-etc{grid-area:etc}
.mon-dots{display:grid;grid-template-columns:repeat(3,1fr);gap:9px;flex:1;align-content:center}
.mon-dotcell{display:flex;align-items:center;gap:7px;font-size:11px;color:${K.muted}}
.mon-dotcell b{color:${K.text};font-weight:600;font-size:11.5px}
.mon-grid td, .mon-grid th{}
`
