-- 비었을 때 속성 숨기기 (HE-1 · F-16-03)
--
-- 정본: docs/research/00-canonical-data-model.md §3.6 `layout_module` · [보강] 행의 레이아웃 · [보강 HE-1]
--
-- 속성 묶음의 속성에 셋째 상태 "비었을 때 숨기기" 가 생긴다. 항상 보이기(행 없음) · 항상 숨기기(visible=false)는 그대로다. 셋째는 그룹 아래의
-- property 행이 visible=true · hide_when_empty=true · 순서 없음이다. 고정 · 본문 모듈 · 패널은 늘 보인다(CHECK 가 막는다).
--
-- ① 0065 의 자리 CHECK 는 "그룹 아래 보이는 행" 을 막았다 — 그 모양이 hide_when_empty 일 때만 선다.
-- 기존 행은 모두 false 라 두 CHECK 를 지난다.

ALTER TABLE layout_module ADD COLUMN hide_when_empty boolean NOT NULL DEFAULT false;

ALTER TABLE layout_module DROP CONSTRAINT ck_layout_module_place;
ALTER TABLE layout_module
  ADD CONSTRAINT ck_layout_module_place CHECK (
    kind <> 'property'
    OR (area = 'heading' AND parent_module_id IS NOT NULL)
    OR (area <> 'heading' AND parent_module_id IS NULL AND visible AND order_idx IS NOT NULL)
    OR (area <> 'heading' AND parent_module_id IS NOT NULL AND order_idx IS NULL AND (NOT visible OR hide_when_empty))
  );

ALTER TABLE layout_module
  ADD CONSTRAINT ck_layout_module_hide_empty CHECK (
    NOT hide_when_empty
    OR (kind = 'property' AND visible AND parent_module_id IS NOT NULL AND order_idx IS NULL)
  );

COMMENT ON COLUMN layout_module.hide_when_empty IS
  '비었을 때 숨기기(HE-1) — 속성 묶음의 property 행만. 비었는지는 행 페이지를 열 때 서버가 정한다(필터의 is_empty 와 같은 판정).';
