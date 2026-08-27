-- ============================================================
-- assetTalk 테스트 전용 데이터
-- ※ 실 DB와 완전 분리 — 가상 테넌트/가상 사용자
-- ※ 테스트 완료 후 삭제: 파일 하단 DELETE 문 사용
-- 테넌트: 레드자산운용 / 블루자산운용 / 그린자산운용
-- 사용자: 각 10명, 가상 이름 (비밀번호: qwe123!@#)
-- ============================================================

BEGIN;

-- ============================================================
-- 1. 테스트 테넌트
-- ============================================================
INSERT INTO public.tenants
  (id, tenant_id, tenant_name, tenant_type, is_active, is_external_visible)
VALUES
  ('8be4cede-3517-4dec-b5ae-0eac48b86d55', 'TEST-REDAM',   '레드자산운용(주)',  1, true, true),
  ('297cecc9-4734-49a5-aa2f-9606b8f856ca', 'TEST-BLUEAM',  '블루자산운용(주)',  1, true, true),
  ('121424f5-29d4-485a-a6da-f25cc51b506c', 'TEST-GREENAM', '그린자산운용(주)', 1, true, true)
ON CONFLICT (tenant_id) DO NOTHING;

-- ============================================================
-- 2. 테스트 사용자 (가상 이름)
-- ============================================================
-- ── 레드자산운용(주) (TEST-REDAM) ──────────────────────
INSERT INTO public.users
  (tenant_id, username, email, password,
   is_active, is_approved, is_primary, is_external_visible)
VALUES
  ('8be4cede-3517-4dec-b5ae-0eac48b86d55','강하늘','kang.haneul@test-redam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,true,true),
  ('8be4cede-3517-4dec-b5ae-0eac48b86d55','노을빛','noh.eulbit@test-redam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('8be4cede-3517-4dec-b5ae-0eac48b86d55','도시우','do.siwoo@test-redam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('8be4cede-3517-4dec-b5ae-0eac48b86d55','라온제','ra.onje@test-redam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('8be4cede-3517-4dec-b5ae-0eac48b86d55','마주한','ma.juhan@test-redam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('8be4cede-3517-4dec-b5ae-0eac48b86d55','바다온','ba.daon@test-redam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('8be4cede-3517-4dec-b5ae-0eac48b86d55','사랑채','sa.rangchae@test-redam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('8be4cede-3517-4dec-b5ae-0eac48b86d55','아름솔','ah.reumsol@test-redam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('8be4cede-3517-4dec-b5ae-0eac48b86d55','자유림','ja.yulim@test-redam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('8be4cede-3517-4dec-b5ae-0eac48b86d55','차윤서','cha.yunseo@test-redam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true)
ON CONFLICT (email) DO NOTHING;

-- ── 블루자산운용(주) (TEST-BLUEAM) ──────────────────────
INSERT INTO public.users
  (tenant_id, username, email, password,
   is_active, is_approved, is_primary, is_external_visible)
VALUES
  ('297cecc9-4734-49a5-aa2f-9606b8f856ca','하은결','ha.eungyeol@test-blueam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,true,true),
  ('297cecc9-4734-49a5-aa2f-9606b8f856ca','가온길','ga.ongil@test-blueam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('297cecc9-4734-49a5-aa2f-9606b8f856ca','나래울','na.raewul@test-blueam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('297cecc9-4734-49a5-aa2f-9606b8f856ca','다솜이','da.somi@test-blueam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('297cecc9-4734-49a5-aa2f-9606b8f856ca','루리온','ru.rion@test-blueam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('297cecc9-4734-49a5-aa2f-9606b8f856ca','미르채','mi.reuchae@test-blueam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('297cecc9-4734-49a5-aa2f-9606b8f856ca','벼리솔','byeo.risol@test-blueam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('297cecc9-4734-49a5-aa2f-9606b8f856ca','서하온','seo.haon@test-blueam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('297cecc9-4734-49a5-aa2f-9606b8f856ca','오름빛','oh.reumbit@test-blueam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('297cecc9-4734-49a5-aa2f-9606b8f856ca','주하린','ju.harin@test-blueam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true)
ON CONFLICT (email) DO NOTHING;

-- ── 그린자산운용(주) (TEST-GREENAM) ──────────────────────
INSERT INTO public.users
  (tenant_id, username, email, password,
   is_active, is_approved, is_primary, is_external_visible)
VALUES
  ('121424f5-29d4-485a-a6da-f25cc51b506c','초아름','cho.areum@test-greenam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,true,true),
  ('121424f5-29d4-485a-a6da-f25cc51b506c','카온솔','ka.onsol@test-greenam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('121424f5-29d4-485a-a6da-f25cc51b506c','타오름','ta.oreum@test-greenam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),

   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('121424f5-29d4-485a-a6da-f25cc51b506c','하랑온','ha.rangon@test-greenam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('121424f5-29d4-485a-a6da-f25cc51b506c','구름채','gu.reumchae@test-greenam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('121424f5-29d4-485a-a6da-f25cc51b506c','누리온','nu.rion@test-greenam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('121424f5-29d4-485a-a6da-f25cc51b506c','두리솔','du.risol@test-greenam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('121424f5-29d4-485a-a6da-f25cc51b506c','무지개','mu.jigae@test-greenam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true),
  ('121424f5-29d4-485a-a6da-f25cc51b506c','부리온','bu.rion@test-greenam.co.kr',
   '$2b$10$c6r5X0kMvWMg2WKS4xPWde8.VQ2XwBJqmCT.zxYOuFG2Q70wS8qqi',true,true,false,true)
ON CONFLICT (email) DO NOTHING;

COMMIT;

-- ============================================================
-- 검증
-- ============================================================
SELECT
  t.tenant_name   AS 테넌트,
  t.tenant_id     AS 코드,
  COUNT(u.id)     AS 사용자수,
  SUM(CASE WHEN u.is_primary THEN 1 ELSE 0 END) AS 관리자수
FROM public.tenants t
LEFT JOIN public.users u ON u.tenant_id = t.id
WHERE t.tenant_id LIKE 'TEST-%'
GROUP BY t.tenant_name, t.tenant_id
ORDER BY t.tenant_name;

-- ============================================================
-- ※ 테스트 완료 후 정리 (CASCADE → users 자동 삭제)
-- ============================================================
-- DELETE FROM public.tenants WHERE tenant_id LIKE 'TEST-%';