-- AI 로 기존 데이터베이스에 속성 · 뷰 추가(추가만) — `ai_build_run` 에 종류 · 대상 (76번 트랙 BA-3 · F-10-15)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 BA-3] (BA-1 의 ai_build_run 을 그대로 쓴다 — 새 표 · 새 기능(ai_usage.feature) 없음)
--
-- ① kind — `create`(BA-1 · 새 데이터베이스) | `extend`(BA-3 · 있는 데이터베이스에 더하기). 기존 줄은 모두 create.
-- ② target_id — extend 가 더할 데이터베이스 블록. 블록이 영구 삭제되면 그 제안도 같이 지운다(ON DELETE CASCADE — 대상이 없는 extend 는 뜻이 없다).
--    · ck_ai_build_run_kind          — 종류 둘
--    · ck_ai_build_run_target        — `kind = 'extend'` ⇔ `target_id IS NOT NULL`
--    · ck_ai_build_run_extend_result — extend 를 적용하면 database_id = target_id (create 는 제약 없음 · 기존 ck_ai_build_run_database 는 그대로)
-- ③ 색인 — 대상 블록이 지워질 때 따라 지울 줄을 찾는다(부분 · extend 만).

ALTER TABLE ai_build_run
  ADD COLUMN kind      text NOT NULL DEFAULT 'create'
    CONSTRAINT ck_ai_build_run_kind CHECK (kind IN ('create', 'extend')),
  ADD COLUMN target_id uuid NULL REFERENCES block(id) ON DELETE CASCADE;

ALTER TABLE ai_build_run
  ADD CONSTRAINT ck_ai_build_run_target CHECK ((kind = 'extend') = (target_id IS NOT NULL)),
  ADD CONSTRAINT ck_ai_build_run_extend_result CHECK (kind = 'create' OR database_id IS NULL OR database_id = target_id);

CREATE INDEX ix_ai_build_run_target ON ai_build_run (target_id) WHERE target_id IS NOT NULL;

COMMENT ON COLUMN ai_build_run.kind IS
  'create = AI 로 새 데이터베이스 만들기(BA-1) · extend = 있는 데이터베이스에 속성 · 뷰 더하기(BA-3 · 추가만). spec 의 꼴이 다르다 — lib/ai/build-spec.ts.';
COMMENT ON COLUMN ai_build_run.target_id IS
  'extend 가 더할 데이터베이스 블록(create 는 NULL). 블록이 영구 삭제되면 이 줄도 지운다 — ck_ai_build_run_target.';
