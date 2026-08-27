#!/bin/bash
# =========================================================
# assetTalk 채팅 UI 버그픽스 적용 스크립트
# 실행: bash apply_fix.sh [프로젝트_루트_경로]
# 예시: bash apply_fix.sh /app/client
# =========================================================

ROOT="${1:-.}"
CSS="$ROOT/src/index.css"
MSG="$ROOT/src/components/chat/MessageList.jsx"

echo "=== 적용 경로 ==="
echo "CSS : $CSS"
echo "JSX : $MSG"
echo ""

# 파일 존재 확인
if [ ! -f "$CSS" ]; then echo "❌ 파일 없음: $CSS"; exit 1; fi
if [ ! -f "$MSG" ]; then echo "❌ 파일 없음: $MSG"; exit 1; fi

# 백업
cp "$CSS" "$CSS.bak_$(date +%Y%m%d%H%M%S)"
cp "$MSG" "$MSG.bak_$(date +%Y%m%d%H%M%S)"
echo "✅ 백업 완료"

# ─────────────────────────────────────────────
# [FIX 1] index.css — 구분선(sidebar-divider) 대비 강화
# ─────────────────────────────────────────────
python3 - "$CSS" << 'PYEOF'
import sys, re

path = sys.argv[1]
content = open(path).read()

rules = [
    # (원본, 교체)
    ('--sidebar-divider:  rgba(255,255,255,0.08);\n  --sidebar-badge-bg: #141B2D;',
     '--sidebar-divider:  rgba(255,255,255,0.18);\n  --sidebar-badge-bg: #141B2D;'),
    ('--sidebar-divider:  rgba(255,255,255,0.10);\n  --sidebar-badge-bg: #E01E5A;',
     '--sidebar-divider:  rgba(255,255,255,0.20);\n  --sidebar-badge-bg: #E01E5A;'),
    ('--sidebar-divider:  rgba(255,255,255,0.09);\n  --sidebar-badge-bg: #1e004d;',
     '--sidebar-divider:  rgba(255,255,255,0.19);\n  --sidebar-badge-bg: #1e004d;'),
    ('--sidebar-divider:  rgba(255,255,255,0.09);\n  --sidebar-badge-bg: #0d2140;',
     '--sidebar-divider:  rgba(255,255,255,0.19);\n  --sidebar-badge-bg: #0d2140;'),
    ('--sidebar-divider:  rgba(255,255,255,0.07);\n  --sidebar-badge-bg: #111827;',
     '--sidebar-divider:  rgba(255,255,255,0.18);\n  --sidebar-badge-bg: #111827;'),
    ('--sidebar-divider:  rgba(255,255,255,0.06);\n  --sidebar-badge-bg: #0E1016;',
     '--sidebar-divider:  rgba(255,255,255,0.16);\n  --sidebar-badge-bg: #0E1016;'),
    ('--sidebar-divider:  rgba(255,255,255,0.07);\n  --sidebar-badge-bg: #130F24;',
     '--sidebar-divider:  rgba(255,255,255,0.18);\n  --sidebar-badge-bg: #130F24;'),
    ('--sidebar-divider:  rgba(255,255,255,0.10);\n  --sidebar-badge-bg: #3d3d6b;',
     '--sidebar-divider:  rgba(255,255,255,0.20);\n  --sidebar-badge-bg: #3d3d6b;'),
    ('--sidebar-divider:  rgba(15,23,42,0.10);\n  --sidebar-badge-bg: #e2e8f0;',
     '--sidebar-divider:  rgba(15,23,42,0.22);\n  --sidebar-badge-bg: #e2e8f0;'),
    ('--sidebar-divider:  rgba(255,255,255,0.08);\n  --sidebar-badge-bg: #2455A4;',
     '--sidebar-divider:  rgba(255,255,255,0.18);\n  --sidebar-badge-bg: #2455A4;'),
]

count = 0
for old, new in rules:
    if old in content:
        content = content.replace(old, new)
        count += 1

# [FIX 2] at-fbub — color 하드코딩 제거
old = ".at-fbub { padding:9px 12px;background:var(--bg-surface);border:.5px solid var(--border);border-radius:4px 14px 14px 14px;display:flex;align-items:center;gap:8px;cursor:pointer;text-decoration:none;color:#1a2433 !important;transition:border-color .1s; }"
new = ".at-fbub { padding:9px 12px;background:var(--bg-surface);border:.5px solid var(--border);border-radius:4px 14px 14px 14px;display:flex;align-items:center;gap:8px;cursor:pointer;text-decoration:none;color:var(--text-1);transition:border-color .1s; }"
if old in content:
    content = content.replace(old, new)
    count += 1

# [FIX 3] at-fic — 흰색 배경+액센트 색 → 슬레이트 배경+흰 글자
old = ".at-fic { width:28px;height:28px;border-radius:5px;background:var(--accent-light);display:flex;align-items:center;justify-content:center;font-size:8px;font-weight:700;color:var(--accent);flex-shrink:0; }"
new = ".at-fic { width:28px;height:28px;border-radius:5px;background:#546E7A;display:flex;align-items:center;justify-content:center;font-size:8px;font-weight:700;color:#fff;flex-shrink:0; }"
if old in content:
    content = content.replace(old, new)
    count += 1

open(path, 'w').write(content)
print(f"✅ index.css: {count}개 항목 수정 완료")
PYEOF

# ─────────────────────────────────────────────
# [FIX 4] MessageList.jsx — 파일 버블 색상
# ─────────────────────────────────────────────
python3 - "$MSG" << 'PYEOF'
import sys

path = sys.argv[1]
content = open(path).read()
count = 0

# 내 말풍선 배경 → 항상 흰색
old = "background: 'var(--bubble-me)',"
new = "background: 'var(--bg-surface)',"
if old in content:
    content = content.replace(old, new, 1)
    count += 1

# 미인식 확장자 fallback 색상
old = "const iconColor = extColors[ext] || '#37474F'"
new = "const iconColor = extColors[ext] || '#546E7A'"
if old in content:
    content = content.replace(old, new)
    count += 1

# 파일명 색상
old = "    color: '#1a2433',\n                  }}>\n                    {msg.fileName}"
new = "    color: 'var(--text-1)',\n                  }}>\n                    {msg.fileName}"
if old in content:
    content = content.replace(old, new)
    count += 1

# 파일크기 색상
old = "    color: '#1a2433',\n                  }}>\n                    {fmtSize(msg.fileSize || 0)}"
new = "    color: 'var(--text-2)',\n                  }}>\n                    {fmtSize(msg.fileSize || 0)}"
if old in content:
    content = content.replace(old, new)
    count += 1

open(path, 'w').write(content)
print(f"✅ MessageList.jsx: {count}개 항목 수정 완료")
PYEOF

echo ""
echo "=== 적용 완료 ==="
echo "이제 빌드를 실행하세요:"
echo "  cd $ROOT && npm run build"
