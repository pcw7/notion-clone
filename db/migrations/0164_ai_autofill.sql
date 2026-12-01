-- AI 자동 채우기 — 기능 `autofill` · 실행 기록의 속성 · 셈 칸 (62번 트랙 AF-1 · F-10-05 · F-10-12)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 AF-0] ④ ⑥ · [보강 AI-1] ⑦(ai_usage 의 기능 목록) · §3.10 DDL(automation_run)
--       10-ai-features.md F-10-05 · 08-templates-automation.md F-08-15(실행 로그는 automation_run 과 같은 표 — kind='ai_autofill')
--
-- ① ai_usage.feature 에 `autofill` — 행 하나를 채우는 응답 하나(AF-0 ④ · 셈의 원장은 여전히 이 표다). 목록은 닫힌 채 넓힌다
--    (ck_ai_usage_feature 를 같은 이름으로 갈아 끼운다).
-- ② automation_run 에 자동 채우기의 칸(AF-0 ⑥) — `property_id`(어느 속성 · 속성이 물리로 지워지면 기록도 · 0078 의 automation 과 같은 축) ·
--    `rows_total` · `rows_filled` · `rows_skipped` · `rows_failed`. run_kind 'ai_autofill' 은 0078 부터 CHECK 에 있었다(쓰는 코드가 없었다).
--    · ck_automation_run_autofill — 'ai_autofill' 이면 속성 · 전체가 있고 automation 은 없다(수동 실행 · AF-2 의 자동 트리거가 automation 을
--      가리키게 되면 이 CHECK 을 그 조각이 넓힌다) · 다른 kind 면 다섯 칸이 모두 비었다(다른 실행에 셈 칸이 새지 않는다)
--    · ck_automation_run_counts — 셈은 0 이상 · 채움 + 건너뜀 + 실패 ≤ 전체(아직 손대지 않은 행이 남는다 — 한도 · 멈춤)
-- ③ 색인 — 그 속성의 최근 실행(부분 색인 · 속성 메뉴의 마지막 실행 · AF-2 의 기록 화면).
--
-- 기존 행: 0078 이후의 실행은 모두 'automation' 이라 새 칸이 비어 있고 CHECK 이 그대로 통과한다. 'ai_autofill' 행이 이미 있으면 멈춘다.

DO $$
DECLARE
  bad bigint;
BEGIN
  SELECT count(*) INTO bad FROM automation_run WHERE run_kind = 'ai_autofill';
  IF bad > 0 THEN
    RAISE EXCEPTION 'ai_autofill 실행 기록이 이미 %개 있다 — 속성을 알 수 없으므로 지우고 다시 실행한다', bad;
  END IF;
END $$;

-- ① 기능 목록
ALTER TABLE ai_usage DROP CONSTRAINT ck_ai_usage_feature;
ALTER TABLE ai_usage ADD CONSTRAINT ck_ai_usage_feature CHECK (feature IN ('ask', 'edit', 'translate', 'block', 'chat', 'autofill'));

-- ② 실행 기록의 칸
ALTER TABLE automation_run
  ADD COLUMN property_id  text NULL REFERENCES property(id) ON DELETE CASCADE,
  ADD COLUMN rows_total   int NULL,
  ADD COLUMN rows_filled  int NULL,
  ADD COLUMN rows_skipped int NULL,
  ADD COLUMN rows_failed  int NULL;

ALTER TABLE automation_run ADD CONSTRAINT ck_automation_run_autofill CHECK (
  CASE WHEN run_kind = 'ai_autofill'
    THEN property_id IS NOT NULL AND automation_id IS NULL
         AND rows_total IS NOT NULL AND rows_filled IS NOT NULL AND rows_skipped IS NOT NULL AND rows_failed IS NOT NULL
    ELSE property_id IS NULL AND rows_total IS NULL AND rows_filled IS NULL AND rows_skipped IS NULL AND rows_failed IS NULL
  END
);

ALTER TABLE automation_run ADD CONSTRAINT ck_automation_run_counts CHECK (
  rows_total IS NULL
  OR (rows_total >= 0 AND rows_filled >= 0 AND rows_skipped >= 0 AND rows_failed >= 0
      AND rows_filled + rows_skipped + rows_failed <= rows_total)
);

-- ③ 그 속성의 최근 실행
CREATE INDEX ix_automation_run_property ON automation_run (property_id, started_at DESC) WHERE property_id IS NOT NULL;

COMMENT ON COLUMN automation_run.property_id IS
  'AI 자동 채우기(run_kind = ai_autofill)가 채운 속성(AF-0 ⑥). 다른 실행은 NULL — ck_automation_run_autofill.';
COMMENT ON COLUMN automation_run.rows_total IS
  'AI 자동 채우기 한 번이 맡은 행 수. 채움 · 건너뜀(못 고침 · 잠김 · 내용 없음 · 이미 채움) · 실패의 합이 이것보다 작으면 남은 행이 있다(한도 · 멈춤).';
