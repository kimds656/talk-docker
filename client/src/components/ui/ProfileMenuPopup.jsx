// 경로: client/src/components/ui/ProfileMenuPopup.jsx
// 기능: 사이드바 프로필 아바타 클릭 시 팝업 메뉴
// - 데스크톱: 앵커 옆 팝업 (위치 자동 보정)
// - 모바일:  하단 바텀시트
// 항목: 사용자 카드 / 환경설정 / 로그아웃 / 종료
// 작성일: 2026-04-27

import React, { useEffect, useRef, useState } from 'react'
import {
  Settings, LogOut, XCircle, ShieldCheck, MessageSquare,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import useStore from '../../store/useStore'
import MobileSheet from './MobileSheet'
import { tenantAdminAPI } from '../../api/tenantAdminApi'

// [NEW 2026-11-24] 고객사 톡 담당자 여부 — 메뉴 열 때마다 호출하지 않도록 1분 캐시
let _taCache = { userId: null, at: 0, value: false }
function useIsTenantAdmin(open, user) {
  const [isTa, setIsTa] = useState(_taCache.userId === user?.id ? _taCache.value : false)
  useEffect(() => {
    if (!open || !user?.id) return
    const mt = user.memberType ?? user.member_type
    if (mt !== undefined && Number(mt) !== 1) { setIsTa(false); return }   // ERP 회원사만 대상
    if (_taCache.userId === user.id && Date.now() - _taCache.at < 60000) { setIsTa(_taCache.value); return }
    let alive = true
    tenantAdminAPI.me()
      .then(r => { _taCache = { userId: user.id, at: Date.now(), value: !!r?.isTenantAdmin }; if (alive) setIsTa(_taCache.value) })
      .catch(() => {})
    return () => { alive = false }
  }, [open, user?.id])
  return isTa
}

// ── 메뉴 아이템 ──
function MenuItem({ icon: Icon, label, sub, onClick, danger, highlight, big }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: big ? 12 : 10,
        padding: big ? '14px 18px' : '10px 14px',
        border: 'none',
        borderBottom: '0.5px solid #f5f5f5',
        background: highlight ? '#fff8e6' : 'transparent',
        cursor: 'pointer',
        width: '100%',
        textAlign: 'left',
        fontFamily: 'inherit',
        transition: 'background 0.12s',
        minHeight: big ? 48 : undefined,
      }}
      onMouseEnter={e => {
        if (!highlight) e.currentTarget.style.background = '#fafbfd'
      }}
      onMouseLeave={e => {
        if (!highlight) e.currentTarget.style.background = 'transparent'
      }}>
      <Icon size={big ? 16 : 14} color={danger ? '#a32d2d' : '#1a2a3a'} />
      <span style={{
        fontSize: big ? 14 : 12,
        color: danger ? '#a32d2d' : '#1a2a3a',
        flex: 1,
      }}>
        {label}
      </span>
      {sub && (
        <span style={{ fontSize: big ? 12 : 10, color: '#ba7517' }}>{sub}</span>
      )}
    </button>
  )
}

export default function ProfileMenuPopup({
  open,
  anchor,
  onClose,
  onOpenProfile,
  onOpenSettings,
  onOpenSelfChat,
  onLogout,
  onExit,
}) {
  const popupRef = useRef(null)
  const user = useStore(s => s.user)
  const navigate = useNavigate()
  const isTenantAdmin = useIsTenantAdmin(open, user)

  // 외부 클릭 / Esc — 데스크톱 팝업 전용
  useEffect(() => {
    if (!open) return
    function handler(e) {
      if (popupRef.current && !popupRef.current.contains(e.target)) {
        onClose?.()
      }
    }
    function escHandler(e) {
      if (e.key === 'Escape') onClose?.()
    }
    setTimeout(() => {
      document.addEventListener('mousedown', handler)
      document.addEventListener('keydown', escHandler)
    }, 0)
    return () => {
      document.removeEventListener('mousedown', handler)
      document.removeEventListener('keydown', escHandler)
    }
  }, [open, onClose])

  if (!open || !user) return null

  const isMobile = typeof window !== 'undefined' && window.innerWidth <= 767

  const userName = user.username || user.name || user.email || ''
  const tenantName = user.tenantName || user.tenant_name || ''
  const initial = (userName || '?').charAt(0).toUpperCase()

  const isCapacitor = typeof window !== 'undefined' &&
    window.Capacitor &&
    window.Capacitor.isNativePlatform &&
    window.Capacitor.isNativePlatform()

  // ── 본문 JSX (데스크톱·모바일 공유) ──
  const big = isMobile
  const userCard = (
    <div style={{
      padding: big ? '16px 18px' : '12px 14px',
      background: '#fafbfd',
      borderBottom: '0.5px solid #f0f0f0',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: big ? 12 : 9 }}>
        {user.avatar_base64 ? (
          <img
            src={user.avatar_base64.startsWith('data:')
              ? user.avatar_base64
              : `data:image/png;base64,${user.avatar_base64}`}
            alt=""
            style={{
              width: big ? 50 : 38,
              height: big ? 50 : 38,
              borderRadius: big ? 12 : 10,
              objectFit: 'cover',
            }}
          />
        ) : (
          <div style={{
            width: big ? 50 : 38,
            height: big ? 50 : 38,
            borderRadius: big ? 12 : 10,
            background: 'linear-gradient(135deg, #3d6ecc, #1a4a8a)',
            color: '#fff',
            fontSize: big ? 18 : 14,
            fontWeight: 500,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            {initial}
          </div>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{
            fontSize: big ? 15 : 12,
            fontWeight: big ? 600 : 500,
            color: '#1a2a3a',
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          }}>
            {userName}
          </div>
          <div style={{
            fontSize: big ? 12 : 10,
            color: '#5a7a9a',
            marginTop: 2,
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          }}>
            {tenantName}
          </div>
        </div>
      </div>
    </div>
  )

  const menuList = (
    <>
      {/* [NEW 2026-11-24] 고객사 톡 담당자 전용 — 웹은 새 탭(채팅 유지), 앱은 같은 화면 */}
      {isTenantAdmin && (
        <MenuItem
          big={big}
          icon={ShieldCheck}
          label="관리자 화면"
          sub="톡 담당자"
          onClick={() => {
            onClose?.()
            if (isCapacitor) navigate('/tenant-admin')
            else window.open('/talk/tenant-admin', '_blank', 'noopener')
          }}
        />
      )}
      {onOpenSelfChat && (
        <MenuItem
          big={big}
          icon={MessageSquare}
          label="나와의 채팅"
          onClick={() => { onClose?.(); onOpenSelfChat() }}
        />
      )}
      <MenuItem
        big={big}
        icon={Settings}
        label="환경설정"
        onClick={() => { onClose?.(); onOpenSettings?.() }}
      />
      <MenuItem
        big={big}
        icon={LogOut}
        label="로그아웃"
        danger
        onClick={() => {
          try { onLogout?.() } catch (e) { console.error('logout failed', e) }
        }}
      />
      {isCapacitor && (
        <MenuItem
          big={big}
          icon={XCircle}
          label="앱 종료"
          danger
          onClick={() => {
            try { onExit?.() } catch (e) { console.error('exit failed', e) }
          }}
        />
      )}
    </>
  )

  // ── 모바일 — 바텀시트 ──
  if (isMobile) {
    return (
      <MobileSheet open={open} onClose={onClose} maxWidth={420}>
        <div ref={popupRef}>
          {userCard}
          {menuList}
        </div>
      </MobileSheet>
    )
  }

  // ── 데스크톱 — 앵커 팝업 ──
  // 위치 계산
  // 높이는 항목 수로 추정(사용자 카드 ≈ 64 + 항목당 ≈ 38) — 항목이 늘어도 잘리지 않게 한다.
  const itemCount = 2 + (onOpenSelfChat ? 1 : 0) + (isTenantAdmin ? 1 : 0) + (isCapacitor ? 1 : 0)
  const POPUP_H = 64 + itemCount * 38 + 8
  const POPUP_W = 220
  const margin = 12

  let x = anchor?.x ?? 60
  let y = anchor?.y ?? 60
  let useBottom = false
  let bottom = null

  if (typeof window !== 'undefined' && anchor) {
    const winH = window.innerHeight
    const winW = window.innerWidth

    if (x + POPUP_W + margin > winW) {
      x = Math.max(margin, winW - POPUP_W - margin)
    }
    if (y + POPUP_H + margin > winH) {
      useBottom = true
      bottom = winH - (anchor.bottom || (y + 38))
      if (winH - bottom - POPUP_H < margin) {
        bottom = Math.max(margin, winH - POPUP_H - margin)
      }
    }
  }

  const positionStyle = useBottom
    ? { left: x, bottom: bottom }
    : { left: x, top: y }

  return (
    <>
    {/* 투명 backdrop — 외부 클릭 시 닫기 보장 */}
    <div
      style={{ position:'fixed', inset:0, zIndex:9998 }}
      onClick={() => onClose?.()}
    />
    <div
      ref={popupRef}
      style={{
        position: 'fixed',
        ...positionStyle,
        width: 220,
        background: '#fff',
        borderRadius: 10,
        border: '0.5px solid #d0daea',
        boxShadow: '0 6px 20px rgba(0,0,0,0.12)',
        zIndex: 9999,
        overflow: 'hidden',
      }}>
      {userCard}
      {menuList}
    </div>
    </>
  )
}